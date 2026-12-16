/**
 * Offline-first helpers for Rodcroft:
 * - durable pending write queue (survives reloads)
 * - per-key client edit timestamps for last-write-wins
 * - fast online/offline checks
 */

import { connectionIsSlow, readOnline } from "@/components/fortress/offline"

const EDIT_TIMES_KEY = "grove-client-edit-times-v1"
const PENDING_QUEUE_KEY = "grove-offline-pending-v1"

function readJson(key, fallback) {
  if (typeof window === "undefined") return fallback
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? parsed : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Quota — keep running from memory.
  }
}

/** True when the device reports offline (airplane mode / no signal). */
export function isDeviceOffline() {
  return !readOnline()
}

/** Short AbortSignal for online fetches; null offline so callers can skip. */
export function syncFetchSignal(ms = 8_000) {
  if (isDeviceOffline()) return null
  const budget = connectionIsSlow() ? Math.min(ms, 12_000) : ms
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(budget)
  }
  return undefined
}

export function stampClientEdit(key, iso = new Date().toISOString()) {
  if (!key || typeof window === "undefined") return iso
  const times = readJson(EDIT_TIMES_KEY, {})
  times[key] = iso
  writeJson(EDIT_TIMES_KEY, times)
  return iso
}

export function getClientEditTime(key) {
  if (!key) return 0
  const times = readJson(EDIT_TIMES_KEY, {})
  return Date.parse(times[key] || "") || 0
}

export function clearClientEdit(key) {
  if (!key || typeof window === "undefined") return
  const times = readJson(EDIT_TIMES_KEY, {})
  if (!(key in times)) return
  delete times[key]
  writeJson(EDIT_TIMES_KEY, times)
}

export function listPendingClientEdits() {
  const times = readJson(EDIT_TIMES_KEY, {})
  return Object.entries(times)
    .map(([key, iso]) => ({ key, at: Date.parse(iso) || 0, iso }))
    .filter((row) => row.at > 0)
}

/** Queue a key for later Postgres / shared-storage publish. */
export function enqueueOfflineWrite(key, value, options = {}) {
  if (!key || typeof window === "undefined") return
  const queue = readJson(PENDING_QUEUE_KEY, {})
  const entry = {
    value: value == null ? "" : String(value),
    options: { replace: options.replace !== false },
    editedAt: new Date().toISOString(),
  }
  queue[key] = entry
  writeJson(PENDING_QUEUE_KEY, queue)
  stampClientEdit(key, entry.editedAt)
  void import("@/lib/groveIndexedDb")
    .then(({ idbPutPendingEntry }) => idbPutPendingEntry(key, entry))
    .catch(() => {})
  // Always refresh Pending badge — low-internet failures also leave work queued.
  emitOfflineSyncEvent({ state: "queued", key })
}

export function readOfflineQueue() {
  return readJson(PENDING_QUEUE_KEY, {})
}

export function dequeueOfflineWrite(key) {
  if (!key || typeof window === "undefined") return
  const queue = readJson(PENDING_QUEUE_KEY, {})
  if (!(key in queue)) return
  delete queue[key]
  writeJson(PENDING_QUEUE_KEY, queue)
  void import("@/lib/groveIndexedDb")
    .then(({ idbDeletePendingEntry }) => idbDeletePendingEntry(key))
    .catch(() => {})
  emitOfflineSyncEvent({ state: "dequeued", key })
}

export function clearOfflineQueue() {
  writeJson(PENDING_QUEUE_KEY, {})
  void import("@/lib/groveIndexedDb")
    .then(({ idbClearPendingQueue }) => idbClearPendingQueue())
    .catch(() => {})
  emitOfflineSyncEvent({ state: "cleared" })
}

export function hasOfflineQueue() {
  return Object.keys(readOfflineQueue()).length > 0
}

/** Number of grove keys waiting to leave the phone. */
export function getOfflinePendingCount() {
  return Object.keys(readOfflineQueue()).length
}

/** Friendly labels for pending keys (header badge tooltip / detail). */
export function describePendingSyncEntries() {
  const queue = readOfflineQueue()
  const labels = {
    "grove-primary-project-data": "Valuation entries",
    "grove-actual-cost-analysis": "Rate build-up",
    "grove-daily-production-costing": "Daily production costing",
    "grove-rate-build-up-memory": "Rate build-up memory",
    "grove-cumulative-valuation": "Cumulative valuations",
    "grove-site-report-notes": "Site report notes",
    "grove-projects-registry": "Project files",
    "grove-material-schedules": "Material schedules",
    "grove-boq": "BOQ",
  }
  return Object.keys(queue).map((key) => labels[key] || key.replace(/^grove-/, "").replace(/-/g, " "))
}

/**
 * Merge IndexedDB pending queue into localStorage if localStorage was wiped.
 * Call once at bootstrap so offline edits survive storage clears.
 */
export async function hydrateOfflineQueueFromIndexedDb() {
  if (typeof window === "undefined") return 0
  try {
    const { idbLoadPendingQueue } = await import("@/lib/groveIndexedDb")
    const idbQueue = await idbLoadPendingQueue()
    const local = readJson(PENDING_QUEUE_KEY, {})
    let added = 0
    for (const [key, entry] of Object.entries(idbQueue)) {
      if (!entry) continue
      const localEntry = local[key]
      const idbAt = Date.parse(entry.editedAt || "") || 0
      const localAt = Date.parse(localEntry?.editedAt || "") || 0
      if (!localEntry || idbAt > localAt) {
        local[key] = entry
        added += 1
      }
    }
    if (added > 0) {
      writeJson(PENDING_QUEUE_KEY, local)
      emitOfflineSyncEvent({ state: "hydrated", added })
    }
    return added
  } catch {
    return 0
  }
}

function withDeadline(promise, ms, fallback) {
  return Promise.race([
    promise,
    new Promise((resolve) => {
      window.setTimeout(() => resolve(fallback), ms)
    }),
  ])
}

/**
 * Manual Refresh / Sync for standalone PWA (no browser refresh chrome).
 * Flushes phone-only edits, then pulls live Postgres — never hangs the UI.
 */
export async function manualRefreshSync() {
  if (typeof window === "undefined") {
    return { flushed: 0, pulled: false }
  }

  const { emitSyncStatus } = await import("@/lib/syncStatus")
  emitSyncStatus({
    state: "syncing",
    source: "Manual",
    message: "Refreshing — syncing phone edits and pulling live data…",
    // Keep the open page usable; only the header Sync control shows progress.
    silent: true,
  })
  emitOfflineSyncEvent({ state: "manual-sync-start" })

  const deadlineMs = connectionIsSlow() ? 14_000 : 10_000
  const pendingBefore = getOfflinePendingCount()
  let flushed = 0
  let pulled = false

  try {
    if (!isDeviceOffline()) {
      const { runSharedPersistenceSync } = await import("@/lib/sharedPersistence")
      // One batch cycle (shared-storage) instead of slow per-key /api/projects uploads.
      const ok = await withDeadline(runSharedPersistenceSync("poll"), deadlineMs, false)
      pulled = Boolean(ok)
      const pendingAfter = getOfflinePendingCount()
      flushed = Math.max(0, pendingBefore - pendingAfter)

      const stillPending = pendingAfter
      emitSyncStatus({
        state: stillPending > 0 ? "offline" : "synced",
        source: "Manual",
        message:
          stillPending > 0
            ? `Uploaded ${flushed}. ${stillPending} still pending on a slow connection — keep working; Sync again when stronger.`
            : flushed > 0
              ? `Synced ${flushed} pending edit${flushed === 1 ? "" : "s"} and refreshed live data.`
              : "Refreshed from live database.",
        lastSync: new Date().toISOString(),
        silent: true,
      })
    } else {
      emitSyncStatus({
        state: "offline",
        source: "Local",
        message: "Offline — showing saved data on this phone. Sync when you reconnect.",
        silent: true,
      })
    }
  } catch (error) {
    emitSyncStatus({
      state: "offline",
      source: "Manual",
      message: error instanceof Error ? error.message : "Sync failed. Your phone copy is safe.",
      silent: true,
    })
  }

  emitOfflineSyncEvent({ state: "manual-sync-done", flushed })
  // Persistence already notifies when remote data actually changed.
  return { flushed, pulled: pulled && !isDeviceOffline() }
}

/**
 * Last-write-wins: local wins when its edit time is strictly newer than remote.
 * Equal timestamps prefer remote (server already has that revision).
 */
export function localWinsLastWrite(localEditedAtMs, remoteUpdatedAtMs) {
  if (!localEditedAtMs) return false
  if (!remoteUpdatedAtMs) return true
  return localEditedAtMs > remoteUpdatedAtMs
}

/**
 * Publish every queued offline write to Postgres (last queued value per key wins).
 * Safe to call when back online after airplane mode. Counts only keys that left the queue.
 */
export async function flushOfflineQueueToLive() {
  if (typeof window === "undefined") return { flushed: 0 }
  if (isDeviceOffline()) return { flushed: 0, skipped: true }

  const queue = readOfflineQueue()
  const keys = Object.keys(queue)
  if (keys.length === 0) return { flushed: 0 }

  const { saveGroveKey } = await import("@/lib/saveToPostgres")
  let flushed = 0
  const concurrency = connectionIsSlow() ? 2 : 3
  let index = 0

  async function worker() {
    while (index < keys.length) {
      if (isDeviceOffline()) return
      const key = keys[index]
      index += 1
      const entry = queue[key]
      if (!entry) continue
      try {
        await saveGroveKey(key, entry.value, {
          ...(entry.options || { replace: true }),
          awaitFlush: true,
        })
        // Only count real uploads — key must have left the pending queue.
        if (!(key in readOfflineQueue())) flushed += 1
      } catch {
        // Leave the key queued for the next reconnect.
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, () => worker()))
  emitOfflineSyncEvent({ state: "flushed", flushed })
  return { flushed }
}

let reconnectActive = false
let reconnectTimer = 0

/**
 * Upload queued offline edits as soon as the device is online.
 * Retries while the queue remains, because the browser "online" event often
 * fires before the network can actually reach Postgres.
 */
export function syncOfflineEditsWhenOnline() {
  if (typeof window === "undefined") return
  if (isDeviceOffline() || !hasOfflineQueue()) return
  if (reconnectActive) return
  reconnectActive = true

  const delays = [0, 2500, 6000, 15000, 30000]
  let attempt = 0

  const finish = () => {
    reconnectActive = false
    window.clearTimeout(reconnectTimer)
    emitOfflineSyncEvent({
      state: hasOfflineQueue() ? "queued" : "flushed",
      pending: getOfflinePendingCount(),
    })
  }

  const step = async () => {
    if (isDeviceOffline() || !hasOfflineQueue()) {
      finish()
      return
    }

    const { SHARED_STORAGE_KEYS } = await import("@/lib/sharedStorageMerge")
    const allowed = new Set(SHARED_STORAGE_KEYS)
    for (const key of Object.keys(readOfflineQueue())) {
      if (!allowed.has(key)) dequeueOfflineWrite(key)
    }
    if (!hasOfflineQueue()) {
      finish()
      return
    }

    const { emitSyncStatus } = await import("@/lib/syncStatus")
    emitSyncStatus({
      state: "syncing",
      source: "Postgres",
      message: "Back online — syncing offline entries…",
      silent: true,
    })

    try {
      const { runSharedPersistenceSync } = await import("@/lib/sharedPersistence")
      await runSharedPersistenceSync("poll")
    } catch {
      // Keep the queue and try again. The UI stays on the local copy.
    }

    if (isDeviceOffline() || !hasOfflineQueue()) {
      if (!isDeviceOffline() && !hasOfflineQueue()) {
        emitSyncStatus({
          state: "synced",
          source: "Postgres",
          message: "Offline entries are on the live database.",
          lastSync: new Date().toISOString(),
          silent: true,
        })
      }
      finish()
      return
    }

    attempt += 1
    if (attempt > 12) {
      finish()
      return
    }
    const delay = delays[Math.min(attempt, delays.length - 1)]
    reconnectTimer = window.setTimeout(() => {
      void step()
    }, delay)
  }

  void step()
}

export function emitOfflineSyncEvent(detail = {}) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent("grove-offline-sync", { detail }))
}

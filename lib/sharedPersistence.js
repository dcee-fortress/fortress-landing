import { ensureAllActiveProjectsDailyFiles } from "@/lib/dailyFileSync"
import {
  getGroveItem,
  hydrateGroveStoreFromSession,
  removeGroveItem,
  setGroveItem,
  subscribeGroveStore,
} from "@/lib/groveClientStore"
import { GROVE_STORAGE_KEYS } from "@/lib/grovePersistence"
import { invalidateGroveCaches } from "@/lib/invalidateGroveCaches"
import {
  DELETED_PROJECT_IDS_KEY,
  mergeSharedStorageMaps,
  mergeSharedStorageValue,
  parseStorageUpdatedAt,
  PROJECTS_REGISTRY_KEY,
  purgeDeletedProjectsFromStorage,
  reconcileLiveProjectsWithTombstones,
  slimProjectsRegistryValue,
  SNAPSHOT_STORAGE_KEYS,
  jsonValuesEqual,
  keepRicherRegistryValue,
  countRegistryProjects,
  stampStorageUpdatedAt,
  STORAGE_UPDATED_AT_KEY,
  stripDemoSharedValue,
} from "@/lib/sharedStorageMerge"
import {
  markSharedStorageLocalWrite,
  wasRecentlyWrittenLocally,
} from "@/lib/sharedStorageGuard"
import { shouldPublishSharedData } from "@/lib/liveDataConfig"
import {
  clearClientEdit,
  dequeueOfflineWrite,
  emitOfflineSyncEvent,
  enqueueOfflineWrite,
  getClientEditTime,
  hasOfflineQueue,
  isDeviceOffline,
  listPendingClientEdits,
  localWinsLastWrite,
  readOfflineQueue,
  stampClientEdit,
  syncFetchSignal,
} from "@/lib/offlineSync"
import { connectionIsSlow, readOnline } from "@/components/fortress/offline"
import { readResponseJson } from "@/lib/safeJson"
import { emitSyncStatus } from "@/lib/syncStatus"

const SNAPSHOT_PUBLISH_KEYS = new Set([
  GROVE_STORAGE_KEYS.projectData,
  GROVE_STORAGE_KEYS.materialSchedules,
  GROVE_STORAGE_KEYS.materialScheduleDrafts,
  GROVE_STORAGE_KEYS.pettyCash,
  GROVE_STORAGE_KEYS.foodCash,
  GROVE_STORAGE_KEYS.goodsReceived,
  GROVE_STORAGE_KEYS.materialOnSite,
  GROVE_STORAGE_KEYS.materialAnalysis,
  GROVE_STORAGE_KEYS.goodsAcquired,
  GROVE_STORAGE_KEYS.bulkMaterialRequest,
  GROVE_STORAGE_KEYS.materialReceipts,
  GROVE_STORAGE_KEYS.materialSiteStock,
  GROVE_STORAGE_KEYS.ppeReceived,
  GROVE_STORAGE_KEYS.ppeIssued,
  GROVE_STORAGE_KEYS.inductionRegisters,
  GROVE_STORAGE_KEYS.sheqSiteInspection,
  GROVE_STORAGE_KEYS.sheqIncident,
  GROVE_STORAGE_KEYS.sheqWeeklyReport,
  GROVE_STORAGE_KEYS.sheqHomeAlerts,
  GROVE_STORAGE_KEYS.fileTrash,
  GROVE_STORAGE_KEYS.boq,
  GROVE_STORAGE_KEYS.actualCostAnalysis,
  GROVE_STORAGE_KEYS.boqDescriptionMemory,
  GROVE_STORAGE_KEYS.materialFormulaMemory,
  GROVE_STORAGE_KEYS.plantCost,
  GROVE_STORAGE_KEYS.plantHours,
  GROVE_STORAGE_KEYS.equipmentHours,
  GROVE_STORAGE_KEYS.plantOperatorRegisters,
  GROVE_STORAGE_KEYS.siteStaffRegisters,
  GROVE_STORAGE_KEYS.laborRegisters,
  GROVE_STORAGE_KEYS.pricingFile,
  GROVE_STORAGE_KEYS.fuelAllocation,
  GROVE_STORAGE_KEYS.labourRates,
])
const syncKeys = Object.values(GROVE_STORAGE_KEYS).filter(
  (key) => key !== GROVE_STORAGE_KEYS.lastSession && key !== GROVE_STORAGE_KEYS.bootstrapDone
)
const syncKeySet = new Set(syncKeys)

function currentSyncIntervalMs() {
  if (typeof window === "undefined") return 120_000
  if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    return 120_000
  }
  // Live UI stays responsive: poll less often on weak links; writes still push (debounced).
  return connectionIsSlow() ? 300_000 : 120_000
}

function abortAfter(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms)
  }
  return undefined
}

function writeNetworkTimeoutMs() {
  return connectionIsSlow() ? 90_000 : 75_000
}
const writeDebounceMs = 1800
const USER_EDIT_GRACE_MS = 30000

const persistenceControl = {
  applySnapshot: null,
  pending: false,
  synchronize: null,
}

let sharedPersistenceReady = Promise.resolve()
let systemWriteDepth = 0
const lastUserEditAt = new Map()

export function getSharedPersistenceReady() {
  return sharedPersistenceReady
}

export function runSystemStorageWrite(fn) {
  systemWriteDepth += 1
  try {
    return fn()
  } finally {
    systemWriteDepth -= 1
  }
}

function isSystemStorageWrite() {
  return systemWriteDepth > 0
}

function hasPendingUserEdit(key) {
  // Queued offline edits stay on this device until the database accepts them.
  // A 30s grace was letting a later pull put the old server copy back on screen.
  if (key && readOfflineQueue()[key]) return true
  const editedAt = lastUserEditAt.get(key)
  if (!editedAt) return false
  return Date.now() - editedAt < USER_EDIT_GRACE_MS
}

function notifyRemoteChange() {
  invalidateGroveCaches()
  window.dispatchEvent(new Event("grove-shared-storage-change"))
}

/** Heavy calendar rebuild after sync — never block the open UI on this. */
function scheduleCalendarEnsure(notifyIfChanged = false) {
  if (typeof window === "undefined") return
  const run = () => {
    try {
      const changed = runSystemStorageWrite(() => ensureAllActiveProjectsDailyFiles())
      if (notifyIfChanged && changed) notifyRemoteChange()
    } catch {
      // Calendar ensure is best-effort; routes also ensure the open project.
    }
  }
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: 2500 })
  } else {
    window.setTimeout(run, 0)
  }
}

function yieldToUi() {
  return new Promise((resolve) => {
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(() => resolve(), { timeout: 250 })
      return
    }
    setTimeout(resolve, 0)
  })
}

async function fetchStorageRevision() {
  if (isDeviceOffline()) throw new Error("Offline")
  const response = await fetch("/api/shared-storage?check=1", {
    cache: "no-store",
    signal: syncFetchSignal(6_000) ?? abortAfter(6_000),
  })
  if (!response.ok) throw new Error("Shared storage is unavailable")
  const data = await readResponseJson(response, {})
  return typeof data.updatedAt === "string" ? data.updatedAt : ""
}

let sharedStorageInflight = null

async function fetchSharedStorage() {
  if (sharedStorageInflight) return sharedStorageInflight
  sharedStorageInflight = fetchSharedStorageOnce().finally(() => {
    sharedStorageInflight = null
  })
  return sharedStorageInflight
}

async function fetchSharedStorageOnce() {
  // Airplane mode / no signal — never wait on the network.
  if (isDeviceOffline()) {
    throw new Error("Offline")
  }

  const local =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  // Keep timeouts short so pages stay snappy on weak signal / near-offline.
  const timeout = local ? 6_000 : connectionIsSlow() ? 7_000 : 8_000
  let lastError = null
  const attempts = 1

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (isDeviceOffline()) throw lastError || new Error("Offline")
    try {
      const response = await fetch("/api/shared-storage", {
        cache: "no-store",
        signal: syncFetchSignal(timeout) ?? abortAfter(timeout),
      })
      if (!response.ok) throw new Error("Shared storage is unavailable")
      await yieldToUi()
      const data = await readResponseJson(response, {})
      if (data?.error && typeof data.error === "string" && !("grove-projects-registry" in data)) {
        throw new Error(data.error)
      }
      return data
    } catch (error) {
      lastError = error
    }
  }

  throw lastError || new Error("Shared storage is unavailable")
}

async function publishKey(key, value, options = {}) {
  if (isDeviceOffline()) throw new Error("Offline")
  const payload = key === PROJECTS_REGISTRY_KEY ? slimProjectsRegistryValue(value) : value
  if (key === PROJECTS_REGISTRY_KEY && countRegistryProjects(payload) === 0) {
    return payload
  }
  const response = await fetch("/api/shared-storage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      key,
      value: payload,
      replace: options.replace === true,
      allowEmptyBoq: options.allowEmptyBoq === true,
    }),
    signal: syncFetchSignal(writeNetworkTimeoutMs()) ?? abortAfter(writeNetworkTimeoutMs()),
  })
  if (!response.ok) throw new Error("Shared storage is unavailable")
  const data = await readResponseJson(response, {})
  return typeof data.value === "string" ? data.value : value
}

async function publishKeys(updates, replaceKeys = [], options = {}) {
  if (isDeviceOffline()) throw new Error("Offline")
  const response = await fetch("/api/shared-storage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      keys: updates,
      replaceKeys,
      allowEmptyBoq: options.allowEmptyBoq === true,
    }),
    signal: syncFetchSignal(writeNetworkTimeoutMs()) ?? abortAfter(writeNetworkTimeoutMs()),
  })
  if (!response.ok) throw new Error("Shared storage is unavailable")
  const data = await readResponseJson(response, {})
  if (data.keys && typeof data.keys === "object") return data.keys
  if (data.storage && typeof data.storage === "object") return data.storage
  if (typeof data.updatedAt === "string") {
    return { ...updates, [STORAGE_UPDATED_AT_KEY]: stampStorageUpdatedAt(data.updatedAt) }
  }
  return updates
}

async function replaceRemoteStorage(storage, options = {}) {
  if (isDeviceOffline()) throw new Error("Offline")
  const payload = { ...storage }
  if (typeof payload[PROJECTS_REGISTRY_KEY] === "string") {
    payload[PROJECTS_REGISTRY_KEY] = slimProjectsRegistryValue(payload[PROJECTS_REGISTRY_KEY])
  }
  if (countRegistryProjects(payload[PROJECTS_REGISTRY_KEY]) === 0 && options.forceEmpty !== true) {
    throw new Error("Refusing to replace live storage with an empty project list.")
  }
  const response = await fetch("/api/shared-storage", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      replace: true,
      storage: payload,
      forceEmpty: options.forceEmpty === true,
    }),
    signal: syncFetchSignal(writeNetworkTimeoutMs()) ?? abortAfter(writeNetworkTimeoutMs()),
  })
  if (!response.ok) throw new Error("Shared storage is unavailable")
  const data = await readResponseJson(response, {})
  return data.storage && typeof data.storage === "object" ? data.storage : storage
}

async function deleteKey(key) {
  if (isDeviceOffline()) throw new Error("Offline")
  const response = await fetch("/api/shared-storage", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
    signal: syncFetchSignal(writeNetworkTimeoutMs()) ?? abortAfter(writeNetworkTimeoutMs()),
  })
  if (!response.ok) throw new Error("Shared storage is unavailable")
}

let persistenceUsers = 0
let persistenceSession = null
let persistenceStopTimer = 0

export function startSharedPersistence() {
  if (typeof window === "undefined") return () => {}

  window.clearTimeout(persistenceStopTimer)
  persistenceUsers += 1
  if (!persistenceSession) {
    persistenceSession = createSharedPersistenceSession()
  }

  const session = persistenceSession
  const stop = () => {
    persistenceUsers = Math.max(0, persistenceUsers - 1)
    if (persistenceUsers === 0 && persistenceSession === session) {
      persistenceStopTimer = window.setTimeout(() => {
        if (persistenceUsers === 0 && persistenceSession === session) {
          session.stop()
          persistenceSession = null
        }
      }, 750)
    }
  }
  stop.ready = session.ready
  return stop
}

function createSharedPersistenceSession() {
  if (typeof window === "undefined") return () => {}

  let stopped = false
  let initialized = false
  let applyingRemote = false
  let writeTimer = 0
  let syncing = false
  let resolveReady = () => {}
  const ready = new Promise((resolve) => {
    resolveReady = resolve
  })
  const knownValues = new Map()

  const setLocalValue = (key, value, options = {}) => {
    applyingRemote = true
    try {
      try {
        setGroveItem(key, value)
      } catch {
        if (key === PROJECTS_REGISTRY_KEY) {
          setGroveItem(key, slimProjectsRegistryValue(value))
        } else {
          throw new Error("In-memory store write failed")
        }
      }
    } finally {
      applyingRemote = false
    }
    // Batch remote applies invalidate once at the end so sync does not freeze the UI.
    if (options.invalidate !== false) invalidateGroveCaches()
  }

  const pull = async (options = {}) => {
    const skipKeys = options.skipKeys ?? new Set()
    const ensureCalendar = options.ensureCalendar === true
    const remoteWins = options.remoteWins === true

    try {
      const shared = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
      let changed = false

      const remoteAt = parseStorageUpdatedAt(shared[STORAGE_UPDATED_AT_KEY])
      const isProtectedKey = (key) =>
        skipKeys.has(key) || hasPendingUserEdit(key) || wasRecentlyWrittenLocally(key)

      for (const key of syncKeys) {
        if (isProtectedKey(key)) continue

        const remoteValue = shared[key]
        const localValue = getGroveItem(key)
        const localEditAt = getClientEditTime(key)

        // Last-write-wins: keep newer offline edits on this device and push later.
        if (
          typeof localValue === "string" &&
          localWinsLastWrite(localEditAt, remoteAt)
        ) {
          knownValues.set(key, remoteValue ?? knownValues.get(key))
          lastUserEditAt.set(key, localEditAt || Date.now())
          markSharedStorageLocalWrite(key)
          continue
        }

        if (typeof remoteValue !== "string") {
          if (remoteWins && key === DELETED_PROJECT_IDS_KEY && !localValue) {
            setLocalValue(key, "[]")
            knownValues.set(key, "[]")
            lastUserEditAt.delete(key)
            clearClientEdit(key)
            changed = true
          }
          continue
        }

        const liveValue = stripDemoSharedValue(remoteValue)
        const keepTombstones = key === PROJECTS_REGISTRY_KEY || key === DELETED_PROJECT_IDS_KEY
        const shouldMerge =
          !remoteWins && (keepTombstones || SNAPSHOT_STORAGE_KEYS.has(key))
        const nextValue = shouldMerge
          ? mergeSharedStorageValue(key, localValue, liveValue)
          : liveValue
        if (!jsonValuesEqual(nextValue, localValue)) {
          setLocalValue(key, nextValue, { invalidate: false })
          changed = true
        }
        if (!jsonValuesEqual(nextValue, liveValue)) {
          knownValues.set(key, liveValue)
          lastUserEditAt.set(key, Date.now())
          markSharedStorageLocalWrite(key)
        } else {
          knownValues.set(key, typeof nextValue === "string" ? nextValue : liveValue)
          lastUserEditAt.delete(key)
          clearClientEdit(key)
        }
      }

      const snapshot = {}
      for (const key of syncKeys) {
        const value = getGroveItem(key)
        if (value !== null) snapshot[key] = value
      }
      const purged = remoteWins
        ? shared
        : purgeDeletedProjectsFromStorage(snapshot)
      for (const key of syncKeys) {
        if (isProtectedKey(key)) continue
        if (typeof purged[key] === "string" && !jsonValuesEqual(purged[key], snapshot[key])) {
          setLocalValue(key, purged[key], { invalidate: false })
          knownValues.set(key, purged[key])
          changed = true
        }
      }

      if (changed) {
        invalidateGroveCaches()
        notifyRemoteChange()
      }
      if (ensureCalendar) scheduleCalendarEnsure(true)
      return true
    } catch {
      // The local cache remains usable when the server is temporarily unavailable.
      return false
    }
  }

  const pushLocalChanges = async () => {
    const updates = {}
    const replaceKeys = []
    const deleting = []
    const offlineQueue = readOfflineQueue()

    for (const key of syncKeys) {
      if (key === DELETED_PROJECT_IDS_KEY) continue
      const queued = offlineQueue[key]
      const value =
        queued && typeof queued.value === "string" ? queued.value : getGroveItem(key)
      if (value === null) {
        if (!knownValues.has(key)) continue
        deleting.push(key)
        continue
      }

      const known = knownValues.get(key)
      const isQueuedOffline = Boolean(queued)
      if (jsonValuesEqual(known, value) && !isQueuedOffline) {
        knownValues.set(key, value)
        continue
      }
      if (!lastUserEditAt.has(key) && !isQueuedOffline && knownValues.has(key)) continue

      updates[key] =
        key === PROJECTS_REGISTRY_KEY ? slimProjectsRegistryValue(value) : value
      if (
        key === PROJECTS_REGISTRY_KEY &&
        countRegistryProjects(updates[key]) === 0 &&
        countRegistryProjects(known) > 0
      ) {
        delete updates[key]
        continue
      }
      if (
        SNAPSHOT_PUBLISH_KEYS.has(key) ||
        key === PROJECTS_REGISTRY_KEY ||
        key === DELETED_PROJECT_IDS_KEY
      ) {
        replaceKeys.push(key)
      }
    }

    const pushedKeys = new Set()
    let mergedFromServer = false

    for (const key of deleting) {
      knownValues.delete(key)
      try {
        await deleteKey(key)
        pushedKeys.add(key)
      } catch {
        knownValues.set(key, "deleted")
      }
    }

    if (Object.keys(updates).length > 0) {
      try {
        const published = await publishKeys(updates, replaceKeys, {
          allowEmptyBoq: offlineQueue["grove-boq"]?.options?.allowEmptyBoq === true,
        })
        const publishedAt =
          typeof published[STORAGE_UPDATED_AT_KEY] === "string"
            ? published[STORAGE_UPDATED_AT_KEY]
            : null
        if (publishedAt) {
          // Keep the local revision in step with Postgres so the next poll
          // does not download the whole store after a normal save.
          setLocalValue(STORAGE_UPDATED_AT_KEY, publishedAt, { invalidate: false })
          knownValues.set(STORAGE_UPDATED_AT_KEY, publishedAt)
        }
        for (const [key, value] of Object.entries(updates)) {
          const remote = typeof published[key] === "string" ? published[key] : value
          if (key === GROVE_STORAGE_KEYS.actualCostAnalysis) {
            const latest = readOfflineQueue()[key]
            if (typeof latest?.value === "string" && !jsonValuesEqual(latest.value, value)) {
              // A newer edit landed while this upload was in flight. Keep it queued.
              knownValues.set(key, remote)
              pushedKeys.add(key)
              persistenceControl.pending = "write"
              continue
            }
          }
          if (jsonValuesEqual(remote, value)) {
            knownValues.set(key, value)
          } else if (key === PROJECTS_REGISTRY_KEY) {
            const merged = keepRicherRegistryValue(value, remote)
            setLocalValue(key, merged)
            mergedFromServer = true
            knownValues.set(key, merged)
          } else if (key === GROVE_STORAGE_KEYS.actualCostAnalysis) {
            // The database accepted this upload and returned the sheet it kept.
            // Sending the same sheet again cannot change that answer, so settle on it.
            setLocalValue(key, remote)
            mergedFromServer = true
            knownValues.set(key, remote)
          } else if (SNAPSHOT_PUBLISH_KEYS.has(key) || SNAPSHOT_STORAGE_KEYS.has(key)) {
            const merged = mergeSharedStorageValue(key, value, remote)
            setLocalValue(key, merged)
            mergedFromServer = !jsonValuesEqual(merged, value)
            knownValues.set(key, merged)
          } else {
            setLocalValue(key, remote)
            mergedFromServer = true
            knownValues.set(key, remote)
          }
          lastUserEditAt.delete(key)
          clearClientEdit(key)
          dequeueOfflineWrite(key)
          pushedKeys.add(key)
        }
      } catch {
        // Keep the local values queued for the next sync attempt.
      }
    }

    if (mergedFromServer) notifyRemoteChange()
    return pushedKeys
  }

  const applyRemoteCache = (storage = {}) => {
    const localSnapshot = readLocalSnapshot()
    const remoteAt = parseStorageUpdatedAt(storage[STORAGE_UPDATED_AT_KEY])
    const incoming = {}
    for (const key of syncKeys) {
      if (typeof storage[key] === "string") incoming[key] = storage[key]
    }
    const merged = mergeSharedStorageMaps(localSnapshot, incoming)
    let changed = false

    for (const key of syncKeys) {
      if (hasPendingUserEdit(key) || wasRecentlyWrittenLocally(key)) continue
      if (localWinsLastWrite(getClientEditTime(key), remoteAt)) continue

      const currentValue = getGroveItem(key)
      const nextValue =
        key === PROJECTS_REGISTRY_KEY
          ? keepRicherRegistryValue(currentValue, merged[key])
          : merged[key]
      if (typeof nextValue !== "string") continue

      if (jsonValuesEqual(nextValue, currentValue)) {
        knownValues.set(key, nextValue)
        clearClientEdit(key)
        continue
      }

      setLocalValue(key, nextValue, { invalidate: false })
      knownValues.set(key, nextValue)
      clearClientEdit(key)
      changed = true
    }

    if (changed) {
      invalidateGroveCaches()
      notifyRemoteChange()
    }
    return changed
  }

  const readLocalSnapshot = () => {
    const snapshot = {}
    for (const key of syncKeys) {
      const value = getGroveItem(key)
      if (value !== null) snapshot[key] = value
    }
    return snapshot
  }

  const synchronize = async (reason = "poll") => {
    if (stopped) {
      resolveReady()
      return
    }
    if (syncing) {
      if (reason === "write") persistenceControl.pending = "write"
      else if (!persistenceControl.pending) persistenceControl.pending = "poll"
      return
    }
    syncing = true

    try {
      do {
        const cycle = persistenceControl.pending || reason
        persistenceControl.pending = false

        const pendingKeys = new Set()
        for (const key of syncKeys) {
          if (hasPendingUserEdit(key) || wasRecentlyWrittenLocally(key)) pendingKeys.add(key)
        }

        if (!initialized) {
          emitSyncStatus({
            state: "syncing",
            source: "Postgres",
            message: "Reading Postgres…",
            silent: true,
          })

          const localSnapshot = readLocalSnapshot()
          const localAt = parseStorageUpdatedAt(localSnapshot[STORAGE_UPDATED_AT_KEY])
          const hasLocalProjects = countRegistryProjects(localSnapshot) > 0
          const hasPending =
            hasOfflineQueue() || [...syncKeys].some((key) => hasPendingUserEdit(key))
          const nowIso = new Date().toISOString()
          const onLiveSite = shouldPublishSharedData()

          // Warm cache: upload pending edits, then skip the heavy full download
          // when the revision still matches so pages open from the device copy.
          if (hasLocalProjects && localAt) {
            if (hasPending) {
              try {
                await pushLocalChanges()
              } catch {
                // Keep the queue; the saved copy on this device still opens.
              }
            }
            const localAtAfterPush = parseStorageUpdatedAt(
              getGroveItem(STORAGE_UPDATED_AT_KEY)
            ) || localAt
            try {
              const remoteRevision = await fetchStorageRevision()
              const remoteAtCheck = Date.parse(remoteRevision) || 0
              if (remoteAtCheck && remoteAtCheck === localAtAfterPush) {
                initialized = true
                resolveReady()
                emitSyncStatus({
                  state: "synced",
                  source: "Postgres",
                  message: onLiveSite
                    ? "Live Postgres synced to local cache"
                    : "Local cache waiting. Click Sync Now or say “pull live”.",
                  lastSync: nowIso,
                  postgresAt: remoteAtCheck,
                  cacheAt: localAtAfterPush,
                  silent: true,
                })
                scheduleCalendarEnsure(false)
                continue
              }
            } catch {
              initialized = true
              resolveReady()
              emitSyncStatus({
                state: "offline",
                message: "Using in-memory cache",
                cacheAt: localAtAfterPush,
                silent: true,
              })
              continue
            }
          }

          let remoteSnapshot = null
          try {
            remoteSnapshot = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
            await yieldToUi()
          } catch {
            initialized = true
            resolveReady()
            emitSyncStatus({
              state: "offline",
              message: "Using in-memory cache",
              cacheAt: localAt,
              silent: true,
            })
            continue
          }

          const remoteAt = parseStorageUpdatedAt(remoteSnapshot[STORAGE_UPDATED_AT_KEY])

          if (onLiveSite) {
            if (countRegistryProjects(localSnapshot) > countRegistryProjects(remoteSnapshot)) {
              try {
                remoteSnapshot = reconcileLiveProjectsWithTombstones(
                  await replaceRemoteStorage(localSnapshot)
                )
              } catch {
                try {
                  const registry = localSnapshot[PROJECTS_REGISTRY_KEY]
                  if (typeof registry === "string") {
                    await publishKey(PROJECTS_REGISTRY_KEY, registry, { replace: true })
                    remoteSnapshot = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
                  }
                } catch {
                  emitSyncStatus({
                    state: "offline",
                    message: "Could not save live project to Postgres",
                    silent: true,
                  })
                }
              }
            }
            // Push phone-only edits in one batch before applying remote.
            if (hasPending) {
              try {
                await pushLocalChanges()
              } catch {
                // Keep queue; remote snapshot still applied below.
              }
            }
            persistenceControl.applySnapshot?.(remoteSnapshot)
            emitSyncStatus({
              state: "synced",
              source: "Postgres",
              message: "Postgres is the live database",
              lastSync: nowIso,
              postgresAt: parseStorageUpdatedAt(remoteSnapshot[STORAGE_UPDATED_AT_KEY]) || remoteAt,
              cacheAt: parseStorageUpdatedAt(remoteSnapshot[STORAGE_UPDATED_AT_KEY]) || remoteAt,
              silent: true,
            })
          } else {
            emitSyncStatus({
              state: "synced",
              source: "Postgres",
              message: "Local cache waiting. Click Sync Now or say “pull live”.",
              lastSync: nowIso,
              postgresAt: remoteAt,
              cacheAt: localAt,
              silent: true,
            })
          }

          initialized = true
          resolveReady()
          scheduleCalendarEnsure(true)
          continue
        }

        if (cycle === "write") {
          if (shouldPublishSharedData()) {
            try {
              await pushLocalChanges()
            } catch {
              // Retry on the next poll so other devices can still receive the save.
            }
          }
          continue
        }

        try {
          if (!shouldPublishSharedData()) {
            emitSyncStatus({
              state: "synced",
              source: "Postgres",
              message: "Local cache waiting. Click Sync Now or say “pull live”.",
              silent: true,
            })
            continue
          }

          const localSnapshot = readLocalSnapshot()
          const localAt = parseStorageUpdatedAt(localSnapshot[STORAGE_UPDATED_AT_KEY])
          const pendingEdits = [...syncKeys].some((key) => hasPendingUserEdit(key))
          const queuedOffline = hasOfflineQueue()
          // Push phone-only edits first, then use the small revision check.
          if (pendingEdits || queuedOffline) {
            try {
              await pushLocalChanges()
            } catch {
              // Keep local queue; still merge remote keys that we did not edit.
            }
          }
          const localAtAfterPush =
            parseStorageUpdatedAt(getGroveItem(STORAGE_UPDATED_AT_KEY)) || localAt
          if (localAtAfterPush) {
            try {
              const remoteRevision = await fetchStorageRevision()
              const remoteAtCheck = Date.parse(remoteRevision) || 0
              if (remoteAtCheck && remoteAtCheck === localAtAfterPush) {
                emitSyncStatus({
                  state: "synced",
                  source: "Postgres",
                  message: "Live Postgres synced to local cache",
                  lastSync: new Date().toISOString(),
                  postgresAt: remoteAtCheck,
                  cacheAt: localAtAfterPush,
                  silent: true,
                })
                continue
              }
            } catch {
              // A failed timestamp check must not start a full download on a weak connection.
              emitSyncStatus({
                state: "offline",
                message: "Using in-memory cache",
                cacheAt: localAtAfterPush,
                silent: true,
              })
              continue
            }
          }

          let remoteSnapshot = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
          await yieldToUi()
          const remoteAt = parseStorageUpdatedAt(remoteSnapshot[STORAGE_UPDATED_AT_KEY])
          if (countRegistryProjects(localSnapshot) > countRegistryProjects(remoteSnapshot)) {
            try {
              await replaceRemoteStorage(localSnapshot)
              remoteSnapshot = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
            } catch {
              try {
                const registry = localSnapshot[PROJECTS_REGISTRY_KEY]
                if (typeof registry === "string") {
                  await publishKey(PROJECTS_REGISTRY_KEY, registry, { replace: true })
                }
              } catch {
                // Keep retrying on the next poll so other devices can see the project.
              }
            }
          }

          // Per-key last-write-wins: other users' daily files / entries appear even if
          // this device still has pending edits on unrelated keys.
          applyRemoteCache(remoteSnapshot)
          scheduleCalendarEnsure(true)
          const remoteHasData = countRegistryProjects(remoteSnapshot) > 0

          if (remoteHasData) {
            emitSyncStatus({
              state: "synced",
              source: "Postgres",
              message: pendingEdits
                ? "Live data updated. Your offline edits stay until they finish syncing."
                : "Live Postgres synced to local cache",
              lastSync: new Date().toISOString(),
              postgresAt: remoteAt,
              cacheAt: remoteAt,
              // Background sync must never cover or freeze the open UI.
              silent: true,
            })
          } else {
            emitSyncStatus({
              state: "synced",
              source: "Postgres",
              message: "Waiting for live Postgres projects…",
              lastSync: new Date().toISOString(),
              postgresAt: remoteAt,
              cacheAt: localAt,
              silent: true,
            })
          }
        } catch {
          emitSyncStatus({
            state: "offline",
            message: "Using in-memory cache",
            cacheAt: parseStorageUpdatedAt(getGroveItem(STORAGE_UPDATED_AT_KEY)),
            silent: true,
          })
        }
        continue
      } while (persistenceControl.pending && !stopped)
    } finally {
      syncing = false
      resolveReady()
    }
  }

  const unsubscribeStore = subscribeGroveStore((key) => {
    if (!key || !syncKeySet.has(key) || applyingRemote || isSystemStorageWrite()) return
    lastUserEditAt.set(key, Date.now())
    markSharedStorageLocalWrite(key)
    stampClientEdit(key)
    // Bump global storage clock so reconnecting devices can last-write-wins.
    if (key !== STORAGE_UPDATED_AT_KEY) {
      applyingRemote = true
      try {
        setGroveItem(STORAGE_UPDATED_AT_KEY, stampStorageUpdatedAt())
      } finally {
        applyingRemote = false
      }
    }

    const localValue = getGroveItem(key)
    if (typeof localValue === "string") {
      // Always keep a durable offline queue entry so airplane-mode edits survive reload.
      const queued = readOfflineQueue()[key]
      enqueueOfflineWrite(key, localValue, {
        replace: true,
        allowEmptyBoq: queued?.options?.allowEmptyBoq === true,
      })
    }

    if (!shouldPublishSharedData() || isDeviceOffline()) {
      emitOfflineSyncEvent({ state: "queued", key })
      return
    }
    window.clearTimeout(writeTimer)
    writeTimer = window.setTimeout(() => {
      void synchronize("write")
    }, writeDebounceMs)
  })

  let lastFocusPollAt = 0
  const onVisible = () => {
    if (document.visibilityState !== "visible" || !shouldPublishSharedData()) return
    const now = Date.now()
    // Avoid a full Postgres pull every time the tab is focused — that freezes the UI.
    if (now - lastFocusPollAt < 45_000) return
    lastFocusPollAt = now
    void synchronize("poll")
  }
  document.addEventListener("visibilitychange", onVisible)
  window.addEventListener("focus", onVisible)

  sharedPersistenceReady = ready
  persistenceControl.applySnapshot = (storage = {}) => {
    let changed = false
    for (const key of syncKeys) {
      if (hasPendingUserEdit(key) || wasRecentlyWrittenLocally(key)) continue

      const value = storage[key]
      if (typeof value === "string") {
        const localValue = getGroveItem(key)
        // Snapshot stores (SHEQ incident, trash, etc.) merge so local delete
        // tombstones are not wiped by an older remote snapshot.
        const nextValue =
          SNAPSHOT_STORAGE_KEYS.has(key) && typeof localValue === "string"
            ? mergeSharedStorageValue(key, localValue, value)
            : value
        if (!jsonValuesEqual(nextValue, localValue)) {
          setLocalValue(key, nextValue, { invalidate: false })
          changed = true
        }
        knownValues.set(key, typeof nextValue === "string" ? nextValue : value)
        markSharedStorageLocalWrite(key)
        continue
      }

      // Missing remote keys must not wipe local data (new modules like PPE /
      // site-staff registers are often not on Postgres yet). Keep local values.
      if (hasPendingUserEdit(key) || wasRecentlyWrittenLocally(key)) continue
      if (getGroveItem(key) != null) continue

      applyingRemote = true
      try {
        removeGroveItem(key)
      } finally {
        applyingRemote = false
      }
      knownValues.delete(key)
      changed = true
    }
    if (changed) {
      invalidateGroveCaches()
      notifyRemoteChange()
    }
  }

  // Paint immediately from session/localStorage — never block the UI on the network.
  const hadCache = hydrateGroveStoreFromSession()
  const offlineQueuedKeys = new Set(Object.keys(readOfflineQueue()))
  // The queue is the last thing typed. Paint that, not an older saved copy.
  for (const key of offlineQueuedKeys) {
    const entry = readOfflineQueue()[key]
    if (typeof entry?.value === "string" && entry.value !== getGroveItem(key)) {
      setLocalValue(key, entry.value, { invalidate: false })
    }
  }

  // Restore durable offline edit stamps after reload so reconnect still pushes them.
  for (const row of listPendingClientEdits()) {
    if (row.at > 0) lastUserEditAt.set(row.key, row.at)
  }
  for (const key of offlineQueuedKeys) {
    const at = getClientEditTime(key) || Date.now()
    lastUserEditAt.set(key, at)
    markSharedStorageLocalWrite(key)
  }

  for (const key of syncKeys) {
    const value = getGroveItem(key)
    // Leave offline / dirty keys out of knownValues so reconnect treats them as dirty.
    if (
      typeof value === "string" &&
      !offlineQueuedKeys.has(key) &&
      !lastUserEditAt.has(key)
    ) {
      knownValues.set(key, value)
    }
  }

  invalidateGroveCaches()
  notifyRemoteChange()
  resolveReady()
  emitSyncStatus({
    state: isDeviceOffline() || !readOnline() ? "offline" : hadCache ? "synced" : "syncing",
    source: hadCache ? "Cache" : "Local",
    message: isDeviceOffline()
      ? "Offline mode — using data saved on this device"
      : hadCache
        ? "Opened from local cache. Syncing live data in background…"
        : "Opening Rodcroft…",
    silent: true,
  })
  emitOfflineSyncEvent({ state: isDeviceOffline() ? "offline" : "ready", hadCache })

  let intervalId = 0
  const resetPollInterval = () => {
    window.clearInterval(intervalId)
    intervalId = window.setInterval(() => {
      if (shouldPublishSharedData() && !isDeviceOffline()) void synchronize("poll")
    }, currentSyncIntervalMs())
  }

  const onOnline = () => {
    emitSyncStatus({
      state: "syncing",
      source: "Postgres",
      message: "Back online — syncing your offline edits…",
      silent: true,
    })
    emitOfflineSyncEvent({ state: "online" })
    // Single poll cycle batches pending keys via /api/shared-storage (faster than per-key flush).
    void synchronize("poll")
      .catch(() => {
        emitSyncStatus({
          state: "offline",
          source: "Local",
          message: "Still catching up — your edits are safe on this device.",
          silent: true,
        })
      })
      .finally(() => {
        emitOfflineSyncEvent({ state: "synced" })
        resetPollInterval()
      })
  }
  const onOffline = () => {
    emitSyncStatus({
      state: "offline",
      source: "Local",
      message: "Offline mode — edits stay on this device until you reconnect",
    })
    emitOfflineSyncEvent({ state: "offline" })
  }
  window.addEventListener("online", onOnline)
  window.addEventListener("offline", onOffline)

  const connection = typeof navigator !== "undefined" ? navigator.connection : null
  const onConnectionChange = () => resetPollInterval()
  if (connection && typeof connection.addEventListener === "function") {
    connection.addEventListener("change", onConnectionChange)
  }

  // Defer the first Postgres poll so page open / soft nav are not competing for bandwidth.
  // Paint already came from session/local cache above.
  if (!isDeviceOffline()) {
    const startFirstPoll = () => {
      if (stopped) return
      void synchronize("poll")
    }
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(startFirstPoll, { timeout: 900 })
    } else {
      window.setTimeout(startFirstPoll, 250)
    }
  } else {
    initialized = true
  }
  resetPollInterval()

  const stop = () => {
    stopped = true
    resolveReady()
    window.clearInterval(intervalId)
    window.clearTimeout(writeTimer)
    document.removeEventListener("visibilitychange", onVisible)
    window.removeEventListener("focus", onVisible)
    window.removeEventListener("online", onOnline)
    window.removeEventListener("offline", onOffline)
    if (connection && typeof connection.removeEventListener === "function") {
      connection.removeEventListener("change", onConnectionChange)
    }
    unsubscribeStore()
    if (persistenceControl.synchronize === synchronize) {
      persistenceControl.synchronize = null
    }
  }

  persistenceControl.synchronize = synchronize
  return { stop, ready, synchronize }
}

/** Fast manual/background sync: one batch push + revision-aware pull. */
export async function runSharedPersistenceSync(reason = "poll") {
  if (typeof window === "undefined") return false
  if (typeof persistenceControl.synchronize === "function") {
    await persistenceControl.synchronize(reason)
    return true
  }
  startSharedPersistence()
  if (typeof persistenceControl.synchronize === "function") {
    await persistenceControl.synchronize(reason)
    return true
  }
  return false
}

export async function pullFromLivePostgres(options = {}) {
  if (typeof window === "undefined") return null

  if (options.force !== true) {
    const localAt = parseStorageUpdatedAt(getGroveItem(STORAGE_UPDATED_AT_KEY))
    if (localAt && countRegistryProjects(getGroveItem(PROJECTS_REGISTRY_KEY)) > 0) {
      try {
        const remoteRevision = await fetchStorageRevision()
        const remoteAt = Date.parse(remoteRevision) || 0
        if (remoteAt && remoteAt === localAt) return null
      } catch {
        return null
      }
    }
  }

  const remote = reconcileLiveProjectsWithTombstones(await fetchSharedStorage())
  if (persistenceControl.applySnapshot) {
    persistenceControl.applySnapshot(remote)
  } else {
    for (const key of syncKeys) {
      const value = remote[key]
      if (typeof value === "string") setGroveItem(key, value)
      else removeGroveItem(key)
    }
    invalidateGroveCaches()
    window.dispatchEvent(new Event("grove-shared-storage-change"))
  }
  emitSyncStatus({
    state: "synced",
    source: "Postgres",
    message: "Pulled live Postgres",
    lastSync: new Date().toISOString(),
  })
  return remote
}

export async function replaceLiveSharedStorage(storage, options = {}) {
  const remote = await replaceRemoteStorage(storage, options)
  if (persistenceControl.applySnapshot) {
    persistenceControl.applySnapshot(remote)
  }
  return remote
}

export async function publishSharedKeys(options = {}) {
  const replace = options.replace === true
  const onlyKeys = Array.isArray(options.keys) ? new Set(options.keys) : null
  const orderedKeys = [
    PROJECTS_REGISTRY_KEY,
    ...(options.includeTombstones === true ? [DELETED_PROJECT_IDS_KEY] : []),
    ...syncKeys.filter((key) => key !== PROJECTS_REGISTRY_KEY && key !== DELETED_PROJECT_IDS_KEY),
  ].filter((key) => !onlyKeys || onlyKeys.has(key))

  const updates = {}
  const replaceKeys = []
  for (const key of orderedKeys) {
    const value = getGroveItem(key)
    if (value === null) continue
    updates[key] =
      key === PROJECTS_REGISTRY_KEY ? slimProjectsRegistryValue(value) : value
    if (replace) replaceKeys.push(key)
  }

  if (Object.keys(updates).length === 0) return

  try {
    await publishKeys(updates, replaceKeys)
    for (const key of Object.keys(updates)) {
      markSharedStorageLocalWrite(key)
    }
  } catch {
    // Fall back to one-by-one so a single bad key cannot block the registry.
    for (const [key, value] of Object.entries(updates)) {
      try {
        await publishKey(key, value, { replace })
        markSharedStorageLocalWrite(key)
      } catch {
        // Keep going.
      }
    }
  }
}

/** Fast path for create / end / delete — only the project list (+ tombstones). */
export async function publishProjectListKeys(options = {}) {
  return publishSharedKeys({
    replace: true,
    includeTombstones: options.includeTombstones === true,
    keys: [PROJECTS_REGISTRY_KEY, DELETED_PROJECT_IDS_KEY],
  })
}

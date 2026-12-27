import { getGroveItem, setGroveItem } from "@/lib/groveClientStore"
import { connectionIsSlow } from "@/components/fortress/offline"
import { shouldPublishSharedData } from "@/lib/liveDataConfig"
import {
  dequeueOfflineWrite,
  enqueueOfflineWrite,
  isDeviceOffline,
  stampClientEdit,
  syncFetchSignal,
} from "@/lib/offlineSync"
import { markSharedStorageLocalWrite } from "@/lib/sharedStorageGuard"
import { emitSyncStatus } from "@/lib/syncStatus"
import {
  SHARED_STORAGE_KEYS,
  SNAPSHOT_STORAGE_KEYS,
  keepRicherRegistryValue,
  countRegistryProjects,
  slimProjectsRegistryValue,
  stampStorageUpdatedAt,
  STORAGE_UPDATED_AT_KEY,
  PROJECTS_REGISTRY_KEY,
  mergeSharedStorageValue,
} from "@/lib/sharedStorageMerge"

const groveKeySet = new Set(SHARED_STORAGE_KEYS)

/** Latest pending payload per key — collapses rapid autosaves into one network write. */
const pendingByKey = new Map()
const inflightByKey = new Map()

function writeTimeoutMs() {
  return connectionIsSlow() ? 90_000 : 75_000
}

async function publishKeyToPostgres(key, value, options = {}) {
  const payloadValue =
    key === PROJECTS_REGISTRY_KEY ? slimProjectsRegistryValue(value) : value

  if (isDeviceOffline()) {
    enqueueOfflineWrite(key, payloadValue, options)
    emitSyncStatus({
      state: "offline",
      source: "Local",
      message: "Saved on this device. Will sync when you are back online.",
      silent: true,
    })
    return null
  }

  let response
  try {
    response = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key,
        value: payloadValue,
        replace: options.replace !== false,
        allowEmptyBoq: options.allowEmptyBoq === true,
      }),
      signal: syncFetchSignal(writeTimeoutMs()),
    })
  } catch (error) {
    enqueueOfflineWrite(key, payloadValue, options)
    emitSyncStatus({
      state: "offline",
      source: "Postgres",
      message:
        error?.name === "TimeoutError" || error?.name === "AbortError"
          ? "Slow connection — saved on this device and queued for sync."
          : error instanceof Error
            ? error.message
            : "Postgres save failed. Kept locally until sync succeeds.",
      silent: true,
    })
    return null
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    enqueueOfflineWrite(key, payloadValue, options)
    emitSyncStatus({
      state: "offline",
      source: "Postgres",
      message:
        data.error ||
        "Postgres save failed. Your change is kept locally until sync succeeds.",
      silent: true,
    })
    return null
  }

  const saved = typeof data.value === "string" ? data.value : payloadValue
  const registerKeys = new Set([
    "grove-plant-operator-registers",
    "grove-site-staff-registers",
    "grove-labor-registers",
    "grove-induction-registers",
  ])
  const nextValue =
    key === PROJECTS_REGISTRY_KEY
      ? keepRicherRegistryValue(value, saved)
      : registerKeys.has(key)
        ? // Keep the client payload as source of truth so server merge cannot resurrect deletes.
          mergeSharedStorageValue(key, saved, value)
        : key === "grove-actual-cost-analysis"
          ? // The saved rate build-up sheet decides which rows remain.
            value
        : SNAPSHOT_STORAGE_KEYS.has(key)
          ? mergeSharedStorageValue(key, value, saved)
          : saved

  if (
    key === PROJECTS_REGISTRY_KEY &&
    countRegistryProjects(nextValue) < countRegistryProjects(value)
  ) {
    enqueueOfflineWrite(key, payloadValue, options)
    emitSyncStatus({
      state: "offline",
      source: "Postgres",
      message: "Postgres did not keep the project. Try save again.",
      silent: true,
    })
    return null
  }

  // Only drop the offline queue entry after the server accepted the write.
  dequeueOfflineWrite(key)
  return { nextValue, payloadValue, updatedAt: data.updatedAt }
}

async function flushKey(key) {
  while (pendingByKey.has(key)) {
    const { value, options } = pendingByKey.get(key)
    pendingByKey.delete(key)

    try {
      const result = await publishKeyToPostgres(key, value, options)
      if (!result) continue

      const localNow = getGroveItem(key)
      if (
        localNow !== null &&
        localNow !== value &&
        localNow !== result.payloadValue
      ) {
        // A newer local edit landed — loop will publish the pending one.
        continue
      }

      if (typeof result.nextValue === "string") {
        setGroveItem(key, result.nextValue)
        markSharedStorageLocalWrite(key)
      }
      if (typeof result.updatedAt === "string") {
        setGroveItem(STORAGE_UPDATED_AT_KEY, stampStorageUpdatedAt(result.updatedAt))
      }
      emitSyncStatus({
        state: "synced",
        source: "Postgres",
        message: "Saved to Postgres",
        lastSync: new Date().toISOString(),
        silent: true,
      })
    } catch (error) {
      enqueueOfflineWrite(key, value, options)
      emitSyncStatus({
        state: "offline",
        source: "Postgres",
        message: error instanceof Error ? error.message : "Postgres save failed.",
        silent: true,
      })
    }
  }
}

export async function saveGroveKey(key, value, options = {}) {
  if (typeof window === "undefined") return value

  // Browser cache updates first so UI actions stick immediately — works in airplane mode.
  setGroveItem(key, value)
  markSharedStorageLocalWrite(key)
  stampClientEdit(key)

  if (!groveKeySet.has(key) || !shouldPublishSharedData()) {
    // Local-only keys stay on this device. They are not queued as live uploads.
    return value
  }

  enqueueOfflineWrite(key, value, options)

  if (isDeviceOffline()) {
    emitSyncStatus({
      state: "offline",
      source: "Local",
      message: "Saved on this device. Will sync when you are back online.",
      silent: true,
    })
    return value
  }

  // Single network path for normal edits: sharedPersistence batches via /api/shared-storage.
  // Direct /api/projects publish only when a flush needs confirmation (manual Sync / reconnect).
  if (options.awaitFlush !== true) {
    emitSyncStatus({
      state: "synced",
      source: "Local",
      message: "Saved on this device — syncing in the background.",
      silent: true,
    })
    return value
  }

  emitSyncStatus({
    state: "syncing",
    source: "Postgres",
    message: "Saving to Postgres…",
    silent: true,
  })

  pendingByKey.set(key, { value, options })
  if (inflightByKey.has(key)) {
    await inflightByKey.get(key)
    return value
  }

  const run = flushKey(key).finally(() => {
    inflightByKey.delete(key)
    if (pendingByKey.has(key)) {
      const next = flushKey(key).finally(() => inflightByKey.delete(key))
      inflightByKey.set(key, next)
    }
  })
  inflightByKey.set(key, run)
  await run

  return value
}

export function writeGroveJson(key, object, options = {}) {
  return saveGroveKey(key, JSON.stringify(object), options)
}

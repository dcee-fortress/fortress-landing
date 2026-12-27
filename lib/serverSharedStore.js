import { mkdir, readFile, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import bundledSharedStorage from "@/data/grove-shared-storage.json"
import { postgresAvailable, query } from "@/lib/postgres"
import { readGithubSharedStore, writeGithubSharedStore } from "@/lib/githubSharedStore"
import {
  parseRegistryJson,
} from "@/lib/projectCalendarEnsure"
import {
  applyDeletedProjectIds,
  collectDeletedProjectIds,
  DELETED_PROJECT_IDS_KEY,
  emptySharedStorage,
  mergeDeletedProjectIdLists,
  mergeSharedStorageMaps,
  mergeSharedStorageValue,
  pickRichestSharedStorage,
  PROJECTS_REGISTRY_KEY,
  purgeDeletedProjectsFromStorage,
  reconcileLiveProjectsWithTombstones,
  RETIRED_PROJECT_IDS,
  SHARED_STORAGE_KEYS,
  scoreSharedStorage,
  parseStorageUpdatedAt,
  slimProjectsRegistryValue,
  stampStorageUpdatedAt,
  STORAGE_UPDATED_AT_KEY,
  stripDemoSharedStorage,
  countRegistryProjects,
  keepRicherRegistryValue,
} from "@/lib/sharedStorageMerge"
import {
  LIVE_SHARED_STORAGE_URL,
  LIVE_SYNC_TIMEOUT_MS,
  liveSyncHeaders,
  shouldSyncLiveData,
} from "@/lib/liveDataConfig"
import { parseJsonText, readResponseJson } from "@/lib/safeJson"

const ACTUAL_COST_ANALYSIS_KEY = "grove-actual-cost-analysis"

function actualCostAnalysisHasRows(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false
    return Object.values(parsed).some((rows) => Array.isArray(rows) && rows.length > 0)
  } catch {
    return false
  }
}

function rateBuildUpFillScore(raw) {
  if (typeof raw !== "string" || !raw.trim()) return 0
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return 0
    let score = 0
    for (const rows of Object.values(parsed)) {
      if (!Array.isArray(rows)) continue
      for (const row of rows) {
        if (!row || typeof row !== "object") continue
        for (const key of [
          "plantName",
          "fuelAllocated",
          "fuelPrice",
          "plantHire",
          "laborCost",
          "materialDescription",
          "materialQty",
          "unitPrice",
          "materialCost",
          "production",
          "overheads",
          "profit",
        ]) {
          if (String(row[key] ?? "").trim()) score += 1
        }
      }
    }
    return score
  } catch {
    return 0
  }
}

function keepRateBuildUpSheet(existingValue, incomingValue) {
  // An empty or unfilled upload must not wipe a rate build-up that already has costs.
  if (!actualCostAnalysisHasRows(incomingValue) && actualCostAnalysisHasRows(existingValue)) {
    return existingValue
  }
  if (rateBuildUpFillScore(incomingValue) === 0 && rateBuildUpFillScore(existingValue) > 0) {
    return existingValue
  }
  try {
    const existing = JSON.parse(existingValue || "{}")
    const incoming = JSON.parse(incomingValue || "{}")
    if (!existing || typeof existing !== "object" || !incoming || typeof incoming !== "object") {
      return incomingValue
    }
    const next = { ...incoming }
    for (const projectId of Object.keys(existing)) {
      const previous = Array.isArray(existing[projectId]) ? existing[projectId] : []
      const current = Array.isArray(incoming[projectId]) ? incoming[projectId] : []
      if (previous.length === 0 || current.length === 0) continue
      next[projectId] = restoreDuplicateBillRows(previous, current)
    }
    return JSON.stringify(next)
  } catch {
    return incomingValue
  }
}

function boqFileCount(raw) {
  if (typeof raw !== "string" || !raw.trim()) return 0
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object") return 0
    if (Array.isArray(parsed)) return parsed.length
    if (Array.isArray(parsed.boqs)) return parsed.boqs.length
    return Object.values(parsed).reduce((sum, project) => {
      if (Array.isArray(project)) return sum + project.length
      if (Array.isArray(project?.boqs)) return sum + project.boqs.length
      if (Array.isArray(project?.items) && project.items.length) return sum + 1
      return sum
    }, 0)
  } catch {
    return 0
  }
}

function boqHasTemplateSnapshot(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false
    return Object.values(parsed).some(
      (project) => Array.isArray(project?.lastTemplate?.items) && project.lastTemplate.items.length > 0
    )
  } catch {
    return false
  }
}

function boqItemIdentity(item) {
  const id = String(item?.id ?? item?.boqItemId ?? "").trim()
  if (id) return id
  return `${String(item?.itemNo ?? "").trim()}::${String(item?.itemName ?? "").trim().toLowerCase()}`
}

function rowBillKey(item) {
  return String(item?.itemNo ?? item?.billNo ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/\.+$/g, "")
    .toLowerCase()
}

function isSheetChildRow(item) {
  return Boolean(item?.isPlantSubRow || item?.isGrandTotal || item?.parentId)
}

function restoreDuplicateBillRows(existingItems, incomingItems) {
  const existing = Array.isArray(existingItems) ? existingItems : []
  const incoming = Array.isArray(incomingItems) ? incomingItems : []
  if (existing.length === 0 || incoming.length === 0) return incoming
  const incomingIds = new Set(incoming.map(boqItemIdentity))
  const billCount = new Map()
  for (const item of existing) {
    if (isSheetChildRow(item)) continue
    const bill = rowBillKey(item)
    if (!bill) continue
    billCount.set(bill, (billCount.get(bill) || 0) + 1)
  }
  const missing = existing.filter((item) => {
    if (isSheetChildRow(item)) return false
    const bill = rowBillKey(item)
    return bill && (billCount.get(bill) || 0) > 1 && !incomingIds.has(boqItemIdentity(item))
  })
  if (missing.length === 0) return incoming
  const next = [...incoming]
  for (const item of missing) {
    const existingIndex = existing.findIndex((row) => boqItemIdentity(row) === boqItemIdentity(item))
    const previous = existing[existingIndex - 1]
    const previousAt = previous
      ? next.findIndex((row) => boqItemIdentity(row) === boqItemIdentity(previous))
      : -1
    const group = [item, ...existing.filter((row) => row?.parentId && row.parentId === item.id)]
    if (previousAt >= 0) next.splice(previousAt + 1, 0, ...group)
    else next.push(...group)
  }
  return next
}

function keepSavedBoq(existingValue, incomingValue, options = {}) {
  if (options.allowEmptyBoq === true) return incomingValue
  if (boqFileCount(existingValue) > 0 && boqFileCount(incomingValue) === 0) {
    return existingValue
  }
  try {
    const existing = JSON.parse(existingValue || "{}")
    const incoming = JSON.parse(incomingValue || "{}")
    if (!existing || typeof existing !== "object" || !incoming || typeof incoming !== "object") {
      return incomingValue
    }
    const next = { ...incoming }
    for (const projectId of new Set([...Object.keys(existing), ...Object.keys(incoming)])) {
      const previous = existing[projectId]
      const current = incoming[projectId]
      if (!previous || !current) continue
      const previousBoqs = Array.isArray(previous?.boqs) ? previous.boqs : []
      const incomingBoqs = Array.isArray(current?.boqs) ? current.boqs : []
      const boqs = incomingBoqs.map((file) => {
        const prior = previousBoqs.find(
          (item) => String(item?.id ?? item?.fileName ?? "") === String(file?.id ?? file?.fileName ?? "")
        )
        return {
          ...file,
          items: restoreDuplicateBillRows(prior?.items, file?.items),
        }
      })
      const lastTemplateItems = restoreDuplicateBillRows(
        previous?.lastTemplate?.items,
        current?.lastTemplate?.items
      )
      next[projectId] = {
        ...current,
        boqs,
        ...(current.lastTemplate || previous.lastTemplate
          ? {
              lastTemplate: {
                ...(previous.lastTemplate || {}),
                ...(current.lastTemplate || {}),
                items: lastTemplateItems.length
                  ? lastTemplateItems
                  : current.lastTemplate?.items || previous.lastTemplate?.items || [],
              },
            }
          : {}),
      }
    }
    return JSON.stringify(next)
  } catch {
    return incomingValue
  }
}

const FILE_NAME = "grove-shared-storage.json"
const LOCAL_FILE_NAME = "grove-shared-storage.local.json"

const REGISTER_STORAGE_KEYS = new Set([
  "grove-plant-operator-registers",
  "grove-site-staff-registers",
  "grove-labor-registers",
  "grove-induction-registers",
])

function diskPaths() {
  return [
    path.join(process.cwd(), "data", LOCAL_FILE_NAME),
    path.join(os.tmpdir(), FILE_NAME),
  ]
}

function bundledStore() {
  return bundledSharedStorage && typeof bundledSharedStorage === "object"
    ? { ...bundledSharedStorage }
    : {}
}

function memoryStore() {
  if (!globalThis.__groveSharedStorage || typeof globalThis.__groveSharedStorage !== "object") {
    globalThis.__groveSharedStorage = {}
  }
  return globalThis.__groveSharedStorage
}

function setMemoryStore(storage) {
  globalThis.__groveSharedStorage = storage
}

async function readDiskStore() {
  for (const file of diskPaths()) {
    try {
      const raw = await readFile(file, "utf8")
      const parsed = parseJsonText(raw)
      if (parsed && typeof parsed === "object") {
        return parsed
      }
    } catch {
      // Try the next location.
    }
  }
  return {}
}

async function writeDiskStore(storage) {
  if (!storage || typeof storage !== "object" || !storeHasProjects(storage)) return
  try {
    const dir = path.join(process.cwd(), "data")
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, LOCAL_FILE_NAME), JSON.stringify(storage), "utf8")
  } catch {
    // Disk cache is best-effort; Postgres remains the shared source of truth.
  }
}

function cacheLocalSnapshot(storage) {
  if (!storage || typeof storage !== "object") return storage
  setMemoryStore(storage)
  void writeDiskStore(storage)
  return storage
}

let tableReady = null

async function ensureStorageTable() {
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS grove_shared_storage (
        storage_key TEXT PRIMARY KEY,
        storage_value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    )
      .then(() => true)
      .catch((error) => {
        tableReady = null
        throw error
      })
  }

  try {
    await tableReady
  } catch (error) {
    tableReady = null
    throw error
  }
}

async function withTimeout(promise, ms, label) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readPostgresStore() {
  if (!postgresAvailable()) return null

  await withTimeout(ensureStorageTable(), 3_000, "Postgres table ensure")
  const result = await withTimeout(
    query(
      `SELECT storage_key, storage_value
       FROM grove_shared_storage`
    ),
    25_000,
    "Postgres shared storage read"
  )

  return Object.fromEntries(
    result.rows.map(({ storage_key, storage_value }) => [storage_key, storage_value])
  )
}

async function upsertPostgresValue(key, value) {
  if (!postgresAvailable()) return false

  await ensureStorageTable()
  await query(
    `INSERT INTO grove_shared_storage (storage_key, storage_value, updated_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (storage_key)
     DO UPDATE SET storage_value = EXCLUDED.storage_value, updated_at = NOW()`,
    [key, value]
  )
  return true
}

async function deletePostgresValue(key) {
  if (!postgresAvailable()) return false

  await ensureStorageTable()
  await query(`DELETE FROM grove_shared_storage WHERE storage_key = $1`, [key])
  return true
}

let writeQueue = Promise.resolve()
const STORAGE_LOCK_KEY = 87236401

async function withPostgresLock(work) {
  if (!postgresAvailable()) return work()

  await ensureStorageTable()
  await query(`SELECT pg_advisory_lock($1)`, [STORAGE_LOCK_KEY])
  try {
    return await work()
  } finally {
    await query(`SELECT pg_advisory_unlock($1)`, [STORAGE_LOCK_KEY])
  }
}

function enqueueWrite(work) {
  const run = writeQueue.then(
    () => withPostgresLock(work),
    () => withPostgresLock(work)
  )
  writeQueue = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

const GITHUB_SNAPSHOT_MAX_BYTES = 900_000

async function persistChangedKeys(storage, keys, options = {}) {
  if (process.env.VERCEL && !postgresAvailable()) {
    throw new Error("Postgres is not configured on Vercel.")
  }

  storage[STORAGE_UPDATED_AT_KEY] = stampStorageUpdatedAt()
  setMemoryStore(storage)
  rememberPostgresStore(storage)
  if (!postgresAvailable()) return

  await ensureStorageTable()
  const keyList = keys.includes(STORAGE_UPDATED_AT_KEY) ? keys : [...keys, STORAGE_UPDATED_AT_KEY]

  for (const key of keyList) {
    let value = storage[key]
    if (typeof value !== "string") continue
    if (key === PROJECTS_REGISTRY_KEY) {
      const latest = await readPostgresStoreCached()
      if (latest && typeof latest[PROJECTS_REGISTRY_KEY] === "string") {
        value = keepRicherRegistryValue(latest[PROJECTS_REGISTRY_KEY], value, {
          allowEmptyReplace: options.allowEmptyReplace === true,
        })
        if (
          options.allowEmptyReplace !== true &&
          countRegistryProjects(value) < countRegistryProjects(latest[PROJECTS_REGISTRY_KEY])
        ) {
          value = latest[PROJECTS_REGISTRY_KEY]
        }
      }
      value = slimProjectsRegistryValue(value)
      storage[key] = value
    }
    if (key === DELETED_PROJECT_IDS_KEY) {
      const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
      const liveIds = new Set((registry.projects ?? []).map((project) => project?.id).filter(Boolean))
      value = JSON.stringify(
        mergeDeletedProjectIdLists(value, registry.deletedIds ?? [], RETIRED_PROJECT_IDS).filter(
          (id) => !liveIds.has(id)
        )
      )
      storage[key] = value
    }
    await upsertPostgresValue(key, value)
  }
}

async function persistPurgedStore(purged, options = {}) {
  await persistChangedKeys(purged, SHARED_STORAGE_KEYS, options)

  // Never block the write lock on GitHub snapshot uploads.
  void (async () => {
    try {
      const serialized = JSON.stringify(purged)
      if (serialized.length < GITHUB_SNAPSHOT_MAX_BYTES) {
        await writeGithubSharedStore(purged)
      }
    } catch {
      // Postgres is the shared source of truth for every device.
    }
  })()
}

async function ensureDurableCopy(storage) {
  if (!postgresAvailable() || scoreSharedStorage(storage) <= 0) return

  try {
    const existing = await readPostgresStore()
    if (existing && storeHasProjects(existing)) return
    await persistPurgedStore(storage)
  } catch {
    // Keep serving GitHub/memory when Postgres is still empty.
  }
}

let liveReadCache = { at: 0, data: null, inflight: null }
const LIVE_READ_CACHE_MS = 15_000
const LIVE_WRITE_TIMEOUT_MS = 15_000
let liveWriteRevision = 0

let postgresReadCache = { at: 0, data: null, inflight: null }
const POSTGRES_READ_CACHE_MS = 60_000
let backgroundRefreshInflight = null

function rememberLiveStore(storage) {
  if (!storage || typeof storage !== "object") return
  liveReadCache = { at: Date.now(), data: storage, inflight: null }
}

function cacheLiveSnapshot(storage) {
  const next = reconcileLiveProjectsWithTombstones(storage)
  rememberLiveStore(next)
  cacheLocalSnapshot(next)
  return next
}

function cacheLiveValue(key, value, updatedAt) {
  if (!liveReadCache.data) return

  const next = { ...liveReadCache.data, [key]: value }
  if (typeof updatedAt === "string") {
    next[STORAGE_UPDATED_AT_KEY] = stampStorageUpdatedAt(updatedAt)
  }
  cacheLiveSnapshot(next)
}

function rememberPostgresStore(storage) {
  if (!storage || typeof storage !== "object") return
  postgresReadCache = { at: Date.now(), data: storage, inflight: null }
}

async function readPostgresStoreCached() {
  if (postgresReadCache.data && Date.now() - postgresReadCache.at < POSTGRES_READ_CACHE_MS) {
    return postgresReadCache.data
  }
  if (postgresReadCache.inflight) return postgresReadCache.inflight

  postgresReadCache.inflight = (async () => {
    const data = await readPostgresStore()
    if (data) rememberPostgresStore(data)
    return data
  })()

  try {
    return await postgresReadCache.inflight
  } finally {
    postgresReadCache.inflight = null
  }
}

async function fetchLiveStoreOnce() {
  const response = await fetch(`${LIVE_SHARED_STORAGE_URL}?t=${Date.now()}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(LIVE_SYNC_TIMEOUT_MS),
  })
  if (!response.ok) return null
  const live = await readResponseJson(response)
  if (!live || typeof live !== "object" || live.error) return null
  return stripDemoSharedStorage(live)
}

async function writeLiveStorage(method, payload) {
  const target = new URL(LIVE_SHARED_STORAGE_URL)
  if (["localhost", "127.0.0.1", "::1"].includes(target.hostname)) {
    throw new Error("Live shared storage must point to the public site before local writes can sync.")
  }

  const response = await fetch(LIVE_SHARED_STORAGE_URL, {
    method,
    cache: "no-store",
    headers: {
      ...liveSyncHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(LIVE_WRITE_TIMEOUT_MS),
  })
  const data = await readResponseJson(response, {})
  if (!response.ok) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : `Live shared-storage write failed (${response.status}).`
    )
  }

  liveWriteRevision += 1
  return data
}

function storageFromLiveWrite(result, updates = {}) {
  if (result?.storage && typeof result.storage === "object") {
    return cacheLiveSnapshot(result.storage)
  }

  const base = liveReadCache.data || memoryStore() || {}
  const next = { ...base }
  if (result?.keys && typeof result.keys === "object") {
    for (const [key, value] of Object.entries(result.keys)) {
      if (typeof value === "string") next[key] = value
    }
  }
  for (const [key, value] of Object.entries(updates)) {
    if (typeof value === "string" && typeof next[key] !== "string") next[key] = value
  }
  if (typeof result?.updatedAt === "string") {
    next[STORAGE_UPDATED_AT_KEY] = stampStorageUpdatedAt(result.updatedAt)
  } else if (typeof result?.keys?.[STORAGE_UPDATED_AT_KEY] === "string") {
    next[STORAGE_UPDATED_AT_KEY] = result.keys[STORAGE_UPDATED_AT_KEY]
  }

  if (!storeHasProjects(next) && !storeHasProjects(base)) {
    throw new Error("Live shared storage did not return the updated snapshot.")
  }
  return cacheLiveSnapshot(next)
}

async function fetchLiveStore() {
  if (liveReadCache.data && Date.now() - liveReadCache.at < LIVE_READ_CACHE_MS) {
    return liveReadCache.data
  }
  if (liveReadCache.inflight) return liveReadCache.inflight

  const readRevision = liveWriteRevision
  liveReadCache.inflight = (async () => {
    try {
      const cleaned = await fetchLiveStoreOnce()
      if (cleaned) {
        if (readRevision !== liveWriteRevision) return liveReadCache.data ?? cleaned
        rememberLiveStore(cleaned)
        return cleaned
      }
    } catch {
      // Keep the page responsive if the live site is slow.
    }
    return liveReadCache.data
  })()

  try {
    return await liveReadCache.inflight
  } finally {
    liveReadCache.inflight = null
  }
}

function storeHasProjects(store) {
  return countRegistryProjects(store) > 0
}

function cleanSharedStore(...stores) {
  const mergedIds = collectDeletedProjectIds(...stores.filter(Boolean))
  const richest = pickRichestSharedStorage(...stores.filter(Boolean))
  if (!richest) return emptySharedStorage()
  return purgeDeletedProjectsFromStorage(
    applyDeletedProjectIds(stripDemoSharedStorage(richest), mergedIds)
  )
}

async function hydratePostgresFromLiveIfNeeded(postgres) {
  const localScore = scoreSharedStorage(postgres || {})
  if (localScore > 0 && storeHasProjects(postgres)) {
    return null
  }

  try {
    const live = await fetchLiveStore()
    if (!live || scoreSharedStorage(live) <= localScore) return null

    const merged = mergeSharedStorageMaps(postgres || {}, live)
    const next = purgeDeletedProjectsFromStorage(
      applyDeletedProjectIds(
        stripDemoSharedStorage(merged),
        collectDeletedProjectIds(postgres, live)
      )
    )

    // Seed local Postgres from the live site so localhost matches Rodcroft.
    try {
      await persistPurgedStore(next)
      rememberPostgresStore(next)
    } catch {
      // Still serve the live snapshot even if Postgres write is slow/unavailable.
    }

    return next
  } catch {
    return null
  }
}

async function loadStore() {
  if (shouldSyncLiveData()) {
    try {
      const live = await fetchLiveStore()
      if (live) {
        const next = reconcileLiveProjectsWithTombstones(live)
        return cacheLocalSnapshot(next)
      }
    } catch {
      // Keep the last successful live snapshot only.
    }

    if (liveReadCache.data) {
      return reconcileLiveProjectsWithTombstones(liveReadCache.data)
    }

    const disk = await readDiskStore()
    if (storeHasProjects(disk)) {
      return cacheLocalSnapshot(reconcileLiveProjectsWithTombstones(disk))
    }

    return emptySharedStorage()
  }

  const bundled = bundledStore()
  const memory = memoryStore()

  // Postgres is the shared source of truth for localhost and the live site.
  if (postgresAvailable()) {
    try {
      const postgres = await readPostgresStoreCached()
      if (postgres && storeHasProjects(postgres)) {
        const next = purgeDeletedProjectsFromStorage(
          applyDeletedProjectIds(stripDemoSharedStorage(postgres), collectDeletedProjectIds(postgres))
        )
        rememberPostgresStore(next)
        return cacheLocalSnapshot(next)
      }
    } catch {
      // Fall back to the last saved snapshot if Postgres is briefly unreachable.
    }
  }

  // Serve memory/disk immediately — never block first paint on Postgres.
  if (storeHasProjects(memory)) {
    return reconcileLiveProjectsWithTombstones(memory)
  }

  const disk = await readDiskStore()
  if (storeHasProjects(disk)) {
    return cacheLocalSnapshot(reconcileLiveProjectsWithTombstones(disk))
  }

  // Cold start with no local snapshot: race Postgres against the live site.
  const [postgresResult, liveResult] = await Promise.allSettled([
    readPostgresStoreCached(),
    fetchLiveStore(),
  ])
  const postgres = postgresResult.status === "fulfilled" ? postgresResult.value : null
  const live = liveResult.status === "fulfilled" ? liveResult.value : null

  if (postgres && storeHasProjects(postgres)) {
    const next = purgeDeletedProjectsFromStorage(
      applyDeletedProjectIds(stripDemoSharedStorage(postgres), collectDeletedProjectIds(postgres))
    )
    rememberPostgresStore(next)
    return cacheLocalSnapshot(next)
  }

  if (live && storeHasProjects(live)) {
    const next = reconcileLiveProjectsWithTombstones(live)
    void hydratePostgresFromLiveIfNeeded(postgres).catch(() => null)
    return cacheLocalSnapshot(next)
  }

  const hydrated = await hydratePostgresFromLiveIfNeeded(postgres)
  if (hydrated) {
    return cacheLocalSnapshot(hydrated)
  }

  const github = await withTimeout(readGithubSharedStore(), 4_000, "GitHub shared storage").catch(
    () => null
  )
  const cleaned = cleanSharedStore(github, disk, memory, bundled, postgres, live)
  return cacheLocalSnapshot(cleaned)
}

async function persistStore(storage) {
  await persistPurgedStore(storage)
}

/** Timestamp only, so a phone on a small data bundle can skip the full database download. */
export async function readSharedStorageRevision() {
  const memory = memoryStore()
  const cachedAt = parseStorageUpdatedAt(memory?.[STORAGE_UPDATED_AT_KEY])
  const cachedIso = cachedAt ? new Date(cachedAt).toISOString() : null
  // Prefer the local snapshot so pollers never wait on a slow Postgres round-trip.
  if (cachedIso) {
    if (
      !postgresReadCache.data ||
      Date.now() - postgresReadCache.at >= POSTGRES_READ_CACHE_MS
    ) {
      refreshStoreInBackground()
    }
    return cachedIso
  }

  try {
    const disk = await readDiskStore()
    const diskAt = parseStorageUpdatedAt(disk?.[STORAGE_UPDATED_AT_KEY])
    if (diskAt) {
      cacheLocalSnapshot(reconcileLiveProjectsWithTombstones(disk))
      refreshStoreInBackground()
      return new Date(diskAt).toISOString()
    }

    if (postgresAvailable() && !shouldSyncLiveData()) {
      await withTimeout(ensureStorageTable(), 3_000, "Postgres table ensure")
      const result = await withTimeout(
        query(
          `SELECT storage_value FROM grove_shared_storage WHERE storage_key = $1`,
          [STORAGE_UPDATED_AT_KEY]
        ),
        3_000,
        "Postgres revision read"
      )
      const at = parseStorageUpdatedAt(result.rows[0]?.storage_value)
      return at ? new Date(at).toISOString() : cachedIso
    }

    const storage = await readSharedStorage()
    const at = parseStorageUpdatedAt(storage?.[STORAGE_UPDATED_AT_KEY])
    return at ? new Date(at).toISOString() : cachedIso
  } catch {
    return cachedIso
  }
}

function serveMemorySnapshot(memory) {
  const cached = reconcileLiveProjectsWithTombstones(memory)
  return shouldSyncLiveData()
    ? stripDemoSharedStorage(cached)
    : purgeDeletedProjectsFromStorage(cached)
}

function refreshStoreInBackground() {
  if (backgroundRefreshInflight) return backgroundRefreshInflight
  backgroundRefreshInflight = loadStore()
    .catch(() => null)
    .finally(() => {
      backgroundRefreshInflight = null
    })
  return backgroundRefreshInflight
}

export async function readSharedStorage() {
  // Serve the warm in-memory snapshot immediately so page navigation is not
  // blocked behind a multi-second Postgres table scan of the full project store.
  const memory = memoryStore()
  if (storeHasProjects(memory)) {
    const cacheFresh =
      postgresReadCache.data && Date.now() - postgresReadCache.at < POSTGRES_READ_CACHE_MS
    if (!cacheFresh) refreshStoreInBackground()
    // Keep a local disk snapshot so the next cold start skips Postgres.
    void writeDiskStore(memory)
    return serveMemorySnapshot(memory)
  }

  // Cold isolate: open from the last disk snapshot while Postgres catches up.
  const disk = await readDiskStore()
  if (storeHasProjects(disk)) {
    const cached = cacheLocalSnapshot(reconcileLiveProjectsWithTombstones(disk))
    refreshStoreInBackground()
    return shouldSyncLiveData()
      ? stripDemoSharedStorage(cached)
      : purgeDeletedProjectsFromStorage(cached)
  }

  const storage = reconcileLiveProjectsWithTombstones(await loadStore())

  if (shouldSyncLiveData()) {
    return stripDemoSharedStorage(storage)
  }

  return purgeDeletedProjectsFromStorage(storage)
}

export async function replaceSharedStorage(incomingStorage = {}, options = {}) {
  return enqueueWrite(async () => {
    const existing = await loadStore()
    const incoming = {}
    for (const key of SHARED_STORAGE_KEYS) {
      if (typeof incomingStorage[key] === "string") {
        incoming[key] = incomingStorage[key]
      }
    }
    if (typeof incoming[PROJECTS_REGISTRY_KEY] === "string") {
      incoming[PROJECTS_REGISTRY_KEY] = keepRicherRegistryValue(
        existing[PROJECTS_REGISTRY_KEY],
        incoming[PROJECTS_REGISTRY_KEY],
        { allowEmptyReplace: options.forceEmpty === true }
      )
    }
    const nextStorage = applyDeletedProjectIds(
      mergeSharedStorageMaps(existing, incoming),
      RETIRED_PROJECT_IDS
    )

    if (
      options.forceEmpty !== true &&
      countRegistryProjects(nextStorage) < countRegistryProjects(existing)
    ) {
      throw new Error("Refusing to replace Postgres with a smaller project list.")
    }

    if (shouldSyncLiveData()) {
      const result = await writeLiveStorage("PUT", {
        replace: true,
        storage: nextStorage,
        forceEmpty: options.forceEmpty === true,
      })
      if (!result.storage || typeof result.storage !== "object") {
        throw new Error("Live shared storage did not return the replaced snapshot.")
      }
      return cacheLiveSnapshot(result.storage)
    }

    setMemoryStore(nextStorage)
    await persistPurgedStore(nextStorage, { allowEmptyReplace: options.forceEmpty === true })

    return nextStorage
  })
}

export async function writeSharedValues(updates = {}, options = {}) {
  const replaceKeys = new Set(options.replaceKeys ?? [])

  return enqueueWrite(async () => {
    if (shouldSyncLiveData()) {
      const result = await writeLiveStorage("POST", {
        keys: updates,
        replaceKeys: [...replaceKeys],
      })
      return storageFromLiveWrite(result, updates)
    }

    const storage = { ...(await loadStore()) }
    const previouslyDeleted = new Set(collectDeletedProjectIds(storage))

    for (const [key, incomingValue] of Object.entries(updates)) {
      if (!SHARED_STORAGE_KEYS.includes(key) || typeof incomingValue !== "string") continue

      if (key === DELETED_PROJECT_IDS_KEY) {
        storage[key] = replaceKeys.has(key)
          ? incomingValue
          : JSON.stringify(
              mergeDeletedProjectIdLists(storage[key], incomingValue, [...previouslyDeleted])
            )
      } else if (replaceKeys.has(key) && REGISTER_STORAGE_KEYS.has(key)) {
        // Replace-merge: edited months from the client win (deletes/de-clones stick).
        // Empty bootstrap payloads still merge so they cannot wipe saved names.
        storage[key] = mergeSharedStorageValue(key, storage[key], incomingValue)
      } else if (replaceKeys.has(key)) {
        storage[key] =
          key === PROJECTS_REGISTRY_KEY
            ? keepRicherRegistryValue(storage[key], incomingValue)
            : key === ACTUAL_COST_ANALYSIS_KEY
              ? keepRateBuildUpSheet(storage[key], incomingValue)
              : key === "grove-boq"
                ? keepSavedBoq(storage[key], incomingValue, options)
                : incomingValue
      } else {
        storage[key] = mergeSharedStorageValue(key, storage[key], incomingValue)
      }

      if (key === PROJECTS_REGISTRY_KEY) {
        const registry = parseRegistryJson(storage[key])
        const projects = (registry.projects ?? []).filter((project) => project?.id)
        const liveIds = new Set(projects.map((project) => project.id))
        // Keep calendar file lists (daily/weekly/monthly). slimProjectsRegistryValue
        // already scopes files to live project ids — do not wipe them here.
        storage[key] = slimProjectsRegistryValue(
          JSON.stringify({
            ...registry,
            projects,
            files: registry.files ?? {},
            deletedIds: mergeDeletedProjectIdLists(registry.deletedIds ?? [], RETIRED_PROJECT_IDS).filter(
              (id) => !liveIds.has(id)
            ),
          })
        )
        storage[DELETED_PROJECT_IDS_KEY] = JSON.stringify(
          mergeDeletedProjectIdLists(storage[DELETED_PROJECT_IDS_KEY], RETIRED_PROJECT_IDS).filter(
            (id) => !liveIds.has(id)
          )
        )
      }
    }

    const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
    const liveIds = new Set((registry.projects ?? []).map((project) => project?.id).filter(Boolean))
    storage[DELETED_PROJECT_IDS_KEY] = JSON.stringify(
      mergeDeletedProjectIdLists(storage[DELETED_PROJECT_IDS_KEY], RETIRED_PROJECT_IDS).filter(
        (id) => !liveIds.has(id)
      )
    )
    const extraDeleted = collectDeletedProjectIds(storage).filter((id) => !liveIds.has(id))
    const next = applyDeletedProjectIds(storage, extraDeleted)

    const changedKeys = [
      ...Object.keys(updates).filter((key) => SHARED_STORAGE_KEYS.includes(key)),
      DELETED_PROJECT_IDS_KEY,
    ]
    if (Object.keys(updates).includes(PROJECTS_REGISTRY_KEY)) {
      changedKeys.push(PROJECTS_REGISTRY_KEY)
    }
    await persistChangedKeys(next, [...new Set(changedKeys)])
    return next
  })
}

export async function writeSharedValue(key, incomingValue, options = {}) {
  const replace = options.replace === true

  return enqueueWrite(async () => {
    if (shouldSyncLiveData()) {
      const result = await writeLiveStorage("POST", {
        key,
        value: incomingValue,
        replace,
      })
      const saved = typeof result.value === "string" ? result.value : incomingValue
      cacheLiveValue(key, saved, result.updatedAt)
      return saved
    }

    const storage = await loadStore()

    if (key === DELETED_PROJECT_IDS_KEY) {
      storage[key] = replace
        ? incomingValue
        : JSON.stringify(mergeDeletedProjectIdLists(storage[key], incomingValue))
    } else if (replace && REGISTER_STORAGE_KEYS.has(key)) {
      // An empty local bootstrap must not replace saved register names.
      storage[key] = mergeSharedStorageValue(key, storage[key], incomingValue)
    } else if (replace) {
      storage[key] =
        key === PROJECTS_REGISTRY_KEY
          ? keepRicherRegistryValue(storage[key], incomingValue)
          : key === ACTUAL_COST_ANALYSIS_KEY
            ? keepRateBuildUpSheet(storage[key], incomingValue)
            : key === "grove-boq"
              ? keepSavedBoq(storage[key], incomingValue, options)
              : incomingValue
    } else {
      storage[key] = mergeSharedStorageValue(key, storage[key], incomingValue)
    }

    if (key === PROJECTS_REGISTRY_KEY) {
      const registry = parseRegistryJson(storage[key])
      const projects = (registry.projects ?? []).filter((project) => project?.id)
      const liveIds = new Set(projects.map((project) => project.id))
      storage[key] = slimProjectsRegistryValue(
        JSON.stringify({
          ...registry,
          projects,
          files: registry.files ?? {},
          deletedIds: mergeDeletedProjectIdLists(registry.deletedIds ?? [], RETIRED_PROJECT_IDS).filter(
            (id) => !liveIds.has(id)
          ),
        })
      )
      storage[DELETED_PROJECT_IDS_KEY] = JSON.stringify(
        mergeDeletedProjectIdLists(storage[DELETED_PROJECT_IDS_KEY], RETIRED_PROJECT_IDS).filter(
          (id) => !liveIds.has(id)
        )
      )
      await persistChangedKeys(storage, [PROJECTS_REGISTRY_KEY, DELETED_PROJECT_IDS_KEY])
      return storage[key]
    }

    if (key === DELETED_PROJECT_IDS_KEY) {
      const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
      const liveIds = new Set((registry.projects ?? []).map((project) => project?.id).filter(Boolean))
      storage[key] = JSON.stringify(
        mergeDeletedProjectIdLists(storage[key], RETIRED_PROJECT_IDS).filter((id) => !liveIds.has(id))
      )
      await persistChangedKeys(storage, [DELETED_PROJECT_IDS_KEY])
      return storage[key]
    }

    // Persist only the changed key. Rewriting the full registry on every module
    // save was serializing the advisory lock for minutes and stalling navigation.
    await persistChangedKeys(storage, [key])
    return storage[key]
  })
}

export async function removeSharedValue(key) {
  return enqueueWrite(async () => {
    if (shouldSyncLiveData()) {
      await writeLiveStorage("DELETE", { key })
      if (liveReadCache.data) {
        const next = { ...liveReadCache.data }
        delete next[key]
        cacheLiveSnapshot(next)
      }
      return
    }

    const storage = await loadStore()
    delete storage[key]
    await persistStore(storage)

    try {
      await deletePostgresValue(key)
    } catch {
      // File/memory storage still dropped the key.
    }
  })
}

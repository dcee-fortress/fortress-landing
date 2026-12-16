/**
 * In-memory client cache for Grove shared keys.
 * Supabase Postgres is the source of truth (via /api + `pg`).
 * sessionStorage keeps a short-lived snapshot so a reload paints instantly.
 * localStorage keeps the same snapshot after the phone closes the browser,
 * so a small data bundle does not have to download the database again.
 */

const store = new Map()
const listeners = new Set()
const SESSION_CACHE_KEY = "grove-client-store-v1"
const LOCAL_CACHE_PREFIX = "grove-cache:"
const LOCAL_CACHE_INDEX_KEY = "grove-cache-index-v1"
const SESSION_CACHE_MAX_CHARS = 4_500_000

/** Persist these first so valuations/material schedules survive reload. */
const PRIORITY_SESSION_KEYS = [
  "grove-projects-registry",
  "grove-deleted-project-ids",
  "grove-storage-updated-at",
  "grove-primary-project-data",
  "grove-material-schedules",
  "grove-material-schedule-drafts",
  "grove-actual-cost-analysis",
  "grove-daily-production-costing",
  "grove-rate-build-up-memory",
  "grove-cumulative-valuation",
  "grove-boq",
  "grove-boq-description-memory",
  "grove-valuation-variations",
  "grove-petty-cash",
  "grove-food-cash",
  "grove-goods-received",
  "grove-material-on-site",
  "grove-goods-acquired",
  "grove-bulk-material-request",
  "grove-material-receipts",
  "grove-material-site-stock",
  "grove-ppe-received",
  "grove-ppe-issued",
  "grove-induction-registers",
  "grove-sheq-site-inspection",
  "grove-sheq-incident",
  "grove-sheq-weekly-report",
  "grove-sheq-home-alerts",
  "grove-file-trash",
  "grove-site-staff-registers",
  "grove-labor-registers",
  "grove-plant-operator-registers",
  "grove-ceo-dashboard-credentials",
  "grove-site-report-notes",
]

function emit(key) {
  for (const listener of listeners) {
    try {
      listener(key)
    } catch {
      // Ignore listener failures so one bad subscriber cannot break writes.
    }
  }
}

function persistSessionSnapshot() {
  if (typeof window === "undefined") return
  try {
    const snapshot = {}
    let total = 2

    const writeKey = (key, value) => {
      if (typeof value !== "string") return
      const size = key.length + value.length + 8
      if (total + size > SESSION_CACHE_MAX_CHARS) return false
      snapshot[key] = value
      total += size
      return true
    }

    for (const key of PRIORITY_SESSION_KEYS) {
      if (store.has(key)) writeKey(key, store.get(key))
    }

    for (const [key, value] of store.entries()) {
      if (PRIORITY_SESSION_KEYS.includes(key)) continue
      writeKey(key, value)
    }

    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify(snapshot))
  } catch {
    // Quota or private mode — ignore.
  }
  persistLocalSnapshot()
}

function persistLocalSnapshot() {
  if (typeof window === "undefined") return
  const keep = new Set()
  const idbSnapshot = {}

  const writeKey = (key) => {
    const value = store.get(key)
    if (typeof value !== "string") return
    idbSnapshot[key] = value
    try {
      window.localStorage.setItem(LOCAL_CACHE_PREFIX + key, value)
      keep.add(key)
    } catch {
      // This key does not fit. Keep any older copy so the site can still open.
      // IndexedDB still receives the full snapshot below.
    }
  }

  for (const key of PRIORITY_SESSION_KEYS) writeKey(key)
  for (const key of store.keys()) {
    if (!PRIORITY_SESSION_KEYS.includes(key)) writeKey(key)
  }

  try {
    const previous = JSON.parse(window.localStorage.getItem(LOCAL_CACHE_INDEX_KEY) || "[]")
    if (Array.isArray(previous)) {
      for (const key of previous) {
        if (typeof key === "string" && !keep.has(key) && !store.has(key)) {
          window.localStorage.removeItem(LOCAL_CACHE_PREFIX + key)
        }
      }
    }
    window.localStorage.setItem(LOCAL_CACHE_INDEX_KEY, JSON.stringify([...keep]))
    indexedKeys = keep
  } catch {
    // Quota or private mode — ignore.
  }

  void import("@/lib/groveIndexedDb")
    .then(({ idbPutGroveKeys }) => idbPutGroveKeys(idbSnapshot))
    .catch(() => {})
}

function hydrateFromLocalStorage({ onlyMissing = false } = {}) {
  const rawIndex = window.localStorage.getItem(LOCAL_CACHE_INDEX_KEY)
  const keys = rawIndex ? JSON.parse(rawIndex) : []
  if (!Array.isArray(keys)) return false
  for (const key of keys) {
    if (typeof key !== "string") continue
    if (onlyMissing && store.has(key)) continue
    const value = window.localStorage.getItem(LOCAL_CACHE_PREFIX + key)
    if (typeof value === "string") store.set(key, value)
  }
  return store.size > 0
}

let persistTimer = 0
let indexedKeys = null

function readIndexedKeys() {
  if (indexedKeys) return indexedKeys
  indexedKeys = new Set()
  try {
    const raw = JSON.parse(window.localStorage.getItem(LOCAL_CACHE_INDEX_KEY) || "[]")
    if (Array.isArray(raw)) {
      for (const key of raw) {
        if (typeof key === "string") indexedKeys.add(key)
      }
    }
  } catch {
    indexedKeys = new Set()
  }
  return indexedKeys
}

/** Write this key now. A shutdown must not wait for a timer. */
function persistKeyNow(key, value) {
  if (typeof window === "undefined" || typeof value !== "string") return
  try {
    window.localStorage.setItem(LOCAL_CACHE_PREFIX + key, value)
    const keys = readIndexedKeys()
    if (!keys.has(key)) {
      keys.add(key)
      window.localStorage.setItem(LOCAL_CACHE_INDEX_KEY, JSON.stringify([...keys]))
    }
  } catch {
    // Quota — IndexedDB and the offline queue still keep the edit.
  }
}

function schedulePersistSessionSnapshot() {
  if (typeof window === "undefined") return
  window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(persistSessionSnapshot, 250)
}

export function hydrateGroveStoreFromSession() {
  if (typeof window === "undefined") return false
  if (store.size > 0) return true
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === "object") {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof key === "string" && typeof value === "string") {
            store.set(key, value)
          }
        }
      }
    }
    hydrateFromLocalStorage({ onlyMissing: store.size > 0 })
    // Fill any keys still missing from IndexedDB (async — UI already has session/local).
    void hydrateGroveStoreFromIndexedDb({ onlyMissing: true })
    return store.size > 0
  } catch {
    try {
      const ok = hydrateFromLocalStorage()
      void hydrateGroveStoreFromIndexedDb({ onlyMissing: true })
      return ok
    } catch {
      void hydrateGroveStoreFromIndexedDb({ onlyMissing: false })
      return false
    }
  }
}

/** Async IndexedDB hydrate — paints missing keys without blocking first paint. */
export async function hydrateGroveStoreFromIndexedDb({ onlyMissing = true } = {}) {
  if (typeof window === "undefined") return false
  try {
    const { idbLoadAllGroveKeys } = await import("@/lib/groveIndexedDb")
    const rows = await idbLoadAllGroveKeys()
    let added = false
    for (const [key, value] of Object.entries(rows)) {
      if (onlyMissing && store.has(key)) continue
      if (typeof value !== "string") continue
      store.set(key, value)
      added = true
      emit(key)
    }
    if (added) {
      window.dispatchEvent(new Event("grove-shared-storage-change"))
    }
    return added
  } catch {
    return false
  }
}

export function flushGroveStoreSnapshot() {
  if (typeof window === "undefined") return
  window.clearTimeout(persistTimer)
  persistSessionSnapshot()
}

export function getGroveItem(key) {
  if (typeof key !== "string") return null
  return store.has(key) ? store.get(key) : null
}

export function setGroveItem(key, value) {
  if (typeof key !== "string") return
  const next = value == null ? "" : String(value)
  store.set(key, next)
  emit(key)
  persistKeyNow(key, next)
  schedulePersistSessionSnapshot()
  // IndexedDB-first durability for valuations / rate build-up / reports — do not await.
  void import("@/lib/groveIndexedDb")
    .then(({ idbPutGroveKey }) => idbPutGroveKey(key, next))
    .catch(() => {})
}

export function removeGroveItem(key) {
  if (typeof key !== "string") return
  if (!store.has(key)) return
  store.delete(key)
  emit(key)
  schedulePersistSessionSnapshot()
  void import("@/lib/groveIndexedDb")
    .then(({ idbDeleteGroveKey }) => idbDeleteGroveKey(key))
    .catch(() => {})
}

export function clearGroveItems(keys = null) {
  if (Array.isArray(keys)) {
    for (const key of keys) removeGroveItem(key)
    return
  }
  store.clear()
  emit(null)
  schedulePersistSessionSnapshot()
}

export function readGroveSnapshot(keys) {
  const snapshot = {}
  for (const key of keys) {
    if (store.has(key)) snapshot[key] = store.get(key)
  }
  return snapshot
}

export function subscribeGroveStore(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

if (typeof window !== "undefined") {
  hydrateGroveStoreFromSession()
  const flushBeforeClose = () => {
    window.clearTimeout(persistTimer)
    persistSessionSnapshot()
  }
  window.addEventListener("pagehide", flushBeforeClose)
  window.addEventListener("beforeunload", flushBeforeClose)
}

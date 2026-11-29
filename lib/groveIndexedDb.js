/**
 * Durable IndexedDB mirror for Rodcroft grove keys + offline pending queue.
 * Survives localStorage quota pressure and phone restarts; memory/session still paint first.
 */

const DB_NAME = "rodcroft-grove-offline"
const DB_VERSION = 1
const CACHE_STORE = "grove-cache"
const PENDING_STORE = "pending-queue"

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB unavailable"))
      return
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        db.createObjectStore(CACHE_STORE, { keyPath: "key" })
      }
      if (!db.objectStoreNames.contains(PENDING_STORE)) {
        db.createObjectStore(PENDING_STORE, { keyPath: "key" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error("Could not open Rodcroft offline DB"))
  })
}

function withStore(storeName, mode, executor) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode)
        const store = tx.objectStore(storeName)
        tx.oncomplete = () => {
          db.close()
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error || new Error("IndexedDB transaction failed"))
        }
        try {
          executor(store, resolve, reject)
        } catch (error) {
          db.close()
          reject(error)
        }
      })
  )
}

export async function idbPutGroveKey(key, value) {
  if (!key || typeof value !== "string") return
  try {
    await withStore(CACHE_STORE, "readwrite", (store, resolve, reject) => {
      const req = store.put({ key, value, updatedAt: Date.now() })
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    // Quota / private mode — memory + localStorage still hold the write.
  }
}

export async function idbDeleteGroveKey(key) {
  if (!key) return
  try {
    await withStore(CACHE_STORE, "readwrite", (store, resolve, reject) => {
      const req = store.delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    /* ignore */
  }
}

/** Load all cached grove keys. Returns Map-like object { key: value }. */
export async function idbLoadAllGroveKeys() {
  try {
    return await withStore(CACHE_STORE, "readonly", (store, resolve, reject) => {
      const req = store.getAll()
      req.onsuccess = () => {
        const out = {}
        for (const row of req.result || []) {
          if (row?.key && typeof row.value === "string") out[row.key] = row.value
        }
        resolve(out)
      }
      req.onerror = () => reject(req.error)
    })
  } catch {
    return {}
  }
}

export async function idbPutPendingEntry(key, entry) {
  if (!key || !entry) return
  try {
    await withStore(PENDING_STORE, "readwrite", (store, resolve, reject) => {
      const req = store.put({
        key,
        value: entry.value,
        options: entry.options || { replace: true },
        editedAt: entry.editedAt || new Date().toISOString(),
      })
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    /* ignore */
  }
}

export async function idbDeletePendingEntry(key) {
  if (!key) return
  try {
    await withStore(PENDING_STORE, "readwrite", (store, resolve, reject) => {
      const req = store.delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    /* ignore */
  }
}

export async function idbClearPendingQueue() {
  try {
    await withStore(PENDING_STORE, "readwrite", (store, resolve, reject) => {
      const req = store.clear()
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
  } catch {
    /* ignore */
  }
}

/** Returns pending queue object shaped like localStorage grove-offline-pending-v1. */
export async function idbLoadPendingQueue() {
  try {
    return await withStore(PENDING_STORE, "readonly", (store, resolve, reject) => {
      const req = store.getAll()
      req.onsuccess = () => {
        const out = {}
        for (const row of req.result || []) {
          if (!row?.key) continue
          out[row.key] = {
            value: row.value == null ? "" : String(row.value),
            options: row.options || { replace: true },
            editedAt: row.editedAt || new Date().toISOString(),
          }
        }
        resolve(out)
      }
      req.onerror = () => reject(req.error)
    })
  } catch {
    return {}
  }
}

/** Write many grove keys in one transaction (hydrate / snapshot). */
export async function idbPutGroveKeys(entries) {
  if (!entries || typeof entries !== "object") return
  const pairs = Object.entries(entries).filter(
    ([key, value]) => typeof key === "string" && typeof value === "string"
  )
  if (pairs.length === 0) return
  try {
    await withStore(CACHE_STORE, "readwrite", (store, resolve, reject) => {
      let remaining = pairs.length
      const done = () => {
        remaining -= 1
        if (remaining <= 0) resolve()
      }
      for (const [key, value] of pairs) {
        const req = store.put({ key, value, updatedAt: Date.now() })
        req.onsuccess = done
        req.onerror = () => reject(req.error)
      }
    })
  } catch {
    /* ignore */
  }
}

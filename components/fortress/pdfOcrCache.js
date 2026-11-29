/** IndexedDB cache for PDF OCR text so the same drawing is not re-processed. */

const DB_NAME = "fortress-fab-ocr-v1"
const STORE = "pdfText"
const DB_VERSION = 1

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "fingerprint" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error("IndexedDB open failed"))
  })
}

export async function readCachedPdfOcr(fingerprint) {
  const key = String(fingerprint || "").trim()
  if (!key) return null
  try {
    const db = await openDb()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly")
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return null
  }
}

export async function writeCachedPdfOcr(fingerprint, { text = "", pageCount = 0, source = "" } = {}) {
  const key = String(fingerprint || "").trim()
  if (!key || !text) return false
  try {
    const db = await openDb()
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite")
      tx.objectStore(STORE).put({
        fingerprint: key,
        text,
        pageCount,
        source,
        at: Date.now(),
      })
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => reject(tx.error)
    })
    return true
  } catch {
    return false
  }
}

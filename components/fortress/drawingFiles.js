const CHUNK_BYTES = 1024 * 1024

const storeOneDrawing = async (file) => {
  if (!file || typeof file.size !== "number" || file.size <= 0 || file.size > 50 * 1024 * 1024) {
    return { ok: false }
  }
  let started
  try {
    started = await fetch("/api/drawing-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "start",
        name: file.name || "drawing",
        size: file.size,
        mime: file.type || "application/pdf",
      }),
    })
  } catch {
    return { ok: false }
  }
  const startPayload = await started.json().catch(() => ({}))
  if (!started.ok || !startPayload?.ok || !startPayload.id) return { ok: false }

  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const end = Math.min(offset + CHUNK_BYTES, file.size)
    let chunkResponse
    try {
      chunkResponse = await fetch("/api/drawing-files", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Drawing-Id": startPayload.id,
          "X-Drawing-Offset": String(offset),
        },
        body: file.slice(offset, end),
      })
    } catch {
      return { ok: false }
    }
    const chunkPayload = await chunkResponse.json().catch(() => ({}))
    if (!chunkResponse.ok || !chunkPayload?.ok) return { ok: false }
  }

  let finished
  try {
    finished = await fetch("/api/drawing-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "finish", id: startPayload.id }),
    })
  } catch {
    return { ok: false }
  }
  const finishPayload = await finished.json().catch(() => ({}))
  if (!finished.ok || !finishPayload?.ok) return { ok: false }
  return { ok: true, id: startPayload.id }
}

/** Save each uploaded drawing in the live database. A failed save does not stop the read. */
export const storeDrawingFiles = async (files) => {
  const list = Array.isArray(files) ? files.filter(Boolean) : []
  const saved = []
  for (const file of list) {
    saved.push(await storeOneDrawing(file))
  }
  return saved
}

const CACHE_DB = "fortress-drawing-files-v1"
const CACHE_STORE = "files"
const CACHE_LIMIT = 12
const memoryFiles = new Map()

function openCache() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"))
      return
    }
    const request = indexedDB.open(CACHE_DB, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CACHE_STORE)) {
        request.result.createObjectStore(CACHE_STORE, { keyPath: "fingerprint" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function cacheRequest(mode, run) {
  const db = await openCache()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CACHE_STORE, mode)
      const request = run(tx.objectStore(CACHE_STORE))
      tx.oncomplete = () => resolve(request?.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

const asFile = (blob, name, type) =>
  new File([blob], name || "drawing.pdf", { type: type || blob.type || "application/pdf" })

/** Keep the uploaded drawing on this device so it can be opened again later. */
export async function keepDrawingFile(fingerprint, file) {
  const key = String(fingerprint || "").trim()
  if (!key || !file?.size) return
  memoryFiles.set(key, file)
  try {
    await cacheRequest("readwrite", (store) =>
      store.put({ fingerprint: key, blob: file, name: file.name, type: file.type, at: Date.now() }),
    )
    const rows = (await cacheRequest("readonly", (store) => store.getAll())) || []
    const stale = rows.sort((a, b) => b.at - a.at).slice(CACHE_LIMIT)
    if (stale.length) {
      await cacheRequest("readwrite", (store) => {
        stale.forEach((row) => store.delete(row.fingerprint))
        return null
      })
    }
  } catch {
    /* The in-memory copy still works for this visit. */
  }
}

const postDrawing = (body) =>
  fetch("/api/drawing-files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

async function downloadStoredDrawing(fingerprint, name) {
  const found = await postDrawing({ action: "find", fingerprint, name }).then((response) => response.json())
  if (!found?.ok || !found.id) return null
  const parts = []
  let offset = 0
  while (offset < found.size) {
    const response = await postDrawing({ action: "chunk", id: found.id, offset })
    if (!response.ok) return null
    const chunk = await response.arrayBuffer()
    if (!chunk.byteLength) return null
    parts.push(chunk)
    offset += chunk.byteLength
  }
  return asFile(new Blob(parts, { type: found.mime }), found.name, found.mime)
}

/** Return the drawing for this fingerprint from this device, or from the saved server copy. */
export async function loadDrawingFile(fingerprint, name = "") {
  const key = String(fingerprint || "").trim()
  if (!key) return null
  if (memoryFiles.has(key)) return memoryFiles.get(key)
  try {
    const row = await cacheRequest("readonly", (store) => store.get(key))
    if (row?.blob?.size) {
      const file = asFile(row.blob, row.name, row.type)
      memoryFiles.set(key, file)
      return file
    }
  } catch {
    /* Try the server copy. */
  }
  if (!name) return null
  try {
    let file = await downloadStoredDrawing(key, name)
    const first = String(name).split(", ")[0]
    if (!file && first !== name) file = await downloadStoredDrawing(key, first)
    if (file) await keepDrawingFile(key, file)
    return file
  } catch {
    return null
  }
}

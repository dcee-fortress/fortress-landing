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

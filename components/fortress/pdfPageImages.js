/** Render PDF pages to image data URLs for Gemini inline reading. */

const DEFAULT_MAX_PAGES = 4
const RENDER_SCALE = 1.25
/** Cap canvas edge so huge pages do not freeze / black out the tab. */
const MAX_CANVAS_EDGE = 1600

/** Bundled through Next/webpack — worker URL comes from /public. */
let pdfjsModulePromise = null

async function loadPdfJs() {
  if (pdfjsModulePromise) return pdfjsModulePromise

  pdfjsModulePromise = (async () => {
    const pdfjs = await import("pdfjs-dist/build/pdf.mjs")
    const mod = pdfjs.default || pdfjs
    if (mod.GlobalWorkerOptions) {
      mod.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
    }
    return mod
  })()

  return pdfjsModulePromise
}

function fileToArrayBuffer(fileOrBlob) {
  if (fileOrBlob instanceof ArrayBuffer) return Promise.resolve(fileOrBlob)
  if (fileOrBlob instanceof Uint8Array) {
    return Promise.resolve(fileOrBlob.buffer.slice(fileOrBlob.byteOffset, fileOrBlob.byteOffset + fileOrBlob.byteLength))
  }
  return fileOrBlob.arrayBuffer()
}

function yieldToUi() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => setTimeout(resolve, 0))
    } else {
      setTimeout(resolve, 0)
    }
  })
}

/**
 * @returns {Promise<string[]>} JPEG data URLs for the first pages
 */
function abortError() {
  const err = new Error("Drawing upload cancelled.")
  err.name = "AbortError"
  return err
}

async function openPdf(fileOrBlob, signal) {
  if (signal?.aborted) throw abortError()
  if (typeof document === "undefined") return null
  const pdfjs = await loadPdfJs()
  const data = await fileToArrayBuffer(fileOrBlob)
  await yieldToUi()
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableWorker: false,
    useWorkerFetch: false,
    isEvalSupported: false,
  })
  return loadingTask.promise
}

/** Page count only. Returns 0 when the PDF cannot be opened, instead of throwing. */
export async function pdfPageCount(fileOrBlob, { signal } = {}) {
  let pdf = null
  try {
    pdf = await openPdf(fileOrBlob, signal)
    return Number(pdf?.numPages) || 0
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return 0
  } finally {
    try {
      await pdf?.destroy?.()
    } catch {
      /* ignore */
    }
  }
}

export async function pdfFirstPagesAsDataUrls(
  fileOrBlob,
  { maxPages = DEFAULT_MAX_PAGES, signal, scale = RENDER_SCALE, maxEdge = MAX_CANVAS_EDGE, quality = 0.82 } = {},
) {
  if (signal?.aborted) throw abortError()
  if (typeof document === "undefined") return []

  let pdf = null
  const pages = []
  let totalPages = 0
  try {
    pdf = await openPdf(fileOrBlob, signal)
    if (!pdf) return []
    totalPages = Number(pdf.numPages) || 0
    const pageCount = Math.min(totalPages, Math.max(1, maxPages))

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      if (signal?.aborted) throw abortError()
      await yieldToUi()
      try {
        const page = await pdf.getPage(pageNumber)
        let viewport = page.getViewport({ scale })
        const longest = Math.max(viewport.width, viewport.height)
        const edge = Math.max(640, Number(maxEdge) || MAX_CANVAS_EDGE)
        if (longest > edge) {
          viewport = page.getViewport({ scale: scale * (edge / longest) })
        }
        const canvas = document.createElement("canvas")
        canvas.width = Math.max(1, Math.ceil(viewport.width))
        canvas.height = Math.max(1, Math.ceil(viewport.height))
        const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false })
        if (context) {
          context.fillStyle = "#ffffff"
          context.fillRect(0, 0, canvas.width, canvas.height)
        }
        await page.render({ canvasContext: context, viewport, canvas }).promise
        pages.push(canvas.toDataURL("image/jpeg", quality))
        canvas.width = 0
        canvas.height = 0
      } catch (error) {
        if (error?.name === "AbortError") throw error
        /* Skip a page that cannot be drawn. The rest of the file can still be read. */
      }
    }
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return pages
  } finally {
    try {
      await pdf?.destroy?.()
    } catch {
      /* ignore */
    }
  }

  pages.pageCount = totalPages || pages.length
  pages.truncated = totalPages > pages.length
  return pages
}

export async function fingerprintPdfBytes(fileOrBlob) {
  try {
    const buffer = await fileToArrayBuffer(fileOrBlob)
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", buffer)
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
    }
    return `pdf-${buffer.byteLength}`
  } catch {
    return `pdf-${Date.now()}`
  }
}

function averageBlocks(imageData, size = 8) {
  const { data, width, height } = imageData
  const vec = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor((x * width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / size))
      const y0 = Math.floor((y * height) / size)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / size))
      let sum = 0
      let count = 0
      for (let yy = y0; yy < y1 && yy < height; yy += 1) {
        for (let xx = x0; xx < x1 && xx < width; xx += 1) {
          const index = (yy * width + xx) * 4
          sum += data[index] * 0.3 + data[index + 1] * 0.59 + data[index + 2] * 0.11
          count += 1
        }
      }
      vec.push(count ? sum / count / 255 : 0)
    }
  }
  let square = 0
  for (const value of vec) square += value * value
  const length = Math.sqrt(square)
  return length ? vec.map((value) => value / length) : vec
}

/** Small visual vector plus the PDF text layer. Used by Fortress drawing memory, not Gemini. */
export async function pdfMemorySignature(fileOrBlob, { signal } = {}) {
  if (signal?.aborted) throw abortError()
  if (typeof document === "undefined") return { visual: [], text: "" }
  let pdf = null
  try {
    pdf = await openPdf(fileOrBlob, signal)
    if (!pdf) return { visual: [], text: "" }
    const page = await pdf.getPage(1)
    let viewport = page.getViewport({ scale: 0.4 })
    const longest = Math.max(viewport.width, viewport.height)
    if (longest > 96) viewport = page.getViewport({ scale: 0.4 * (96 / longest) })
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.ceil(viewport.width))
    canvas.height = Math.max(1, Math.ceil(viewport.height))
    const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false })
    if (context) {
      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    await page.render({ canvasContext: context, viewport, canvas }).promise
    const visual = context ? averageBlocks(context.getImageData(0, 0, canvas.width, canvas.height)) : []
    canvas.width = 0
    canvas.height = 0
    const pageCount = Math.min(Number(pdf.numPages) || 1, 2)
    const parts = []
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      const textPage = pageNumber === 1 ? page : await pdf.getPage(pageNumber)
      const content = await textPage.getTextContent()
      const line = (content?.items || []).map((item) => item?.str || "").join(" ")
      if (line.trim()) parts.push(line)
    }
    return { visual, text: parts.join("\n").slice(0, 12000) }
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return { visual: [], text: "" }
  } finally {
    try {
      await pdf?.destroy?.()
    } catch {
      /* ignore */
    }
  }
}

/** Render one A1 sheet as 6 overlapping 300 DPI crops, each with its zone text. */
export async function pdfRcTilesAsInputs(fileOrBlob, { signal, only = null, dpi = 300 } = {}) {
  if (signal?.aborted) throw abortError()
  if (typeof document === "undefined") return []
  const { tileGrid, tileRenderScale, textForTile, zoneForText, tileAt } = await import("@/lib/vision/pdfTileGrid")
  let pdf = null
  try {
    pdf = await openPdf(fileOrBlob, signal)
    if (!pdf) return []
    const page = await pdf.getPage(1)
    const base = page.getViewport({ scale: 1 })
    const tiles = tileGrid(base.width, base.height)
    const content = await page.getTextContent()
    const items = (content.items || [])
      .map((item) => {
        const [x, y] = base.convertToViewportPoint(item.transform[4], item.transform[5])
        return { text: String(item.str || "").trim(), x, y }
      })
      .filter((item) => item.text)
    const scale = tileRenderScale(dpi)
    const viewport = page.getViewport({ scale })
    const inputs = []
    for (const tile of tiles) {
      if (only != null && tile.index !== only) continue
      if (signal?.aborted) throw abortError()
      await yieldToUi()
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.ceil(tile.width * scale))
      canvas.height = Math.max(1, Math.ceil(tile.height * scale))
      const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false })
      if (context) {
        context.fillStyle = "#ffffff"
        context.fillRect(0, 0, canvas.width, canvas.height)
      }
      await page.render({
        canvasContext: context,
        viewport,
        canvas,
        transform: [1, 0, 0, 1, -tile.x * scale, -tile.y * scale],
      }).promise
      const zoneText = textForTile(items, tile)
      inputs.push({
        dataUrl: canvas.toDataURL("image/jpeg", 0.82),
        tile: true,
        tileIndex: tile.index,
        zoneHint: zoneForText(zoneText),
        zoneText,
      })
      canvas.width = 0
      canvas.height = 0
    }
    if (only == null) {
      const { rcCloseupRegions } = await import("@/lib/vision/rcDrawingText")
      for (const region of rcCloseupRegions({ width: base.width, height: base.height, items })) {
        if (signal?.aborted) throw abortError()
        await yieldToUi()
        const zoom = Math.min(scale, 2200 / Math.max(region.width, region.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.ceil(region.width * zoom)
        canvas.height = Math.ceil(region.height * zoom)
        const context = canvas.getContext("2d", { alpha: false })
        if (!context) break
        context.fillStyle = "#ffffff"
        context.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({
          canvasContext: context,
          viewport: page.getViewport({ scale: zoom }),
          canvas,
          transform: [1, 0, 0, 1, -region.x * zoom, -region.y * zoom],
        }).promise
        const home = inputs[tileAt(region.x + region.width / 2, region.y + region.height / 2, tiles)?.index ?? 0]
        home.closeups = [...(home.closeups || []), { kind: region.kind, owner: region.owner, dataUrl: canvas.toDataURL("image/jpeg", 0.8) }]
        canvas.width = 0
        canvas.height = 0
      }
    }
    inputs.pageWidth = base.width
    inputs.pageHeight = base.height
    inputs.pageText = items.map((item) => item.text).join(" ")
    return inputs
  } catch (error) {
    if (error?.name === "AbortError") throw error
    return []
  } finally {
    try {
      await pdf?.destroy?.()
    } catch {
      /* ignore */
    }
  }
}

/** Fingerprint from an ArrayBuffer already in memory (avoids a second full file read). */
export async function fingerprintArrayBuffer(buffer) {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const digest = await crypto.subtle.digest("SHA-256", buffer)
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
    }
    return `buf-${buffer?.byteLength || 0}`
  } catch {
    return `buf-${Date.now()}`
  }
}

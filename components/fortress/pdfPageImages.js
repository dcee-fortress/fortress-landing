/** Render PDF pages to image data URLs for Gemini inline / Tesseract OCR. */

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
export async function pdfFirstPagesAsDataUrls(
  fileOrBlob,
  { maxPages = DEFAULT_MAX_PAGES, signal, scale = RENDER_SCALE } = {},
) {
  if (signal?.aborted) {
    const err = new Error("Drawing upload cancelled.")
    err.name = "AbortError"
    throw err
  }
  if (typeof document === "undefined") {
    throw new Error("PDF page rendering needs a browser.")
  }

  const pdfjs = await loadPdfJs()
  const data = await fileToArrayBuffer(fileOrBlob)
  await yieldToUi()

  // Prefer worker so canvas work stays off the main thread when the browser allows it.
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableWorker: false,
    useWorkerFetch: false,
    isEvalSupported: false,
  })
  const pdf = await loadingTask.promise
  const pageCount = Math.min(pdf.numPages || 0, Math.max(1, maxPages))
  const pages = []

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    if (signal?.aborted) {
      const err = new Error("Drawing upload cancelled.")
      err.name = "AbortError"
      throw err
    }
    await yieldToUi()
    const page = await pdf.getPage(pageNumber)
    let viewport = page.getViewport({ scale })
    const longest = Math.max(viewport.width, viewport.height)
    if (longest > MAX_CANVAS_EDGE) {
      viewport = page.getViewport({ scale: scale * (MAX_CANVAS_EDGE / longest) })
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
    pages.push(canvas.toDataURL("image/jpeg", 0.82))
    // Drop canvas pixels ASAP to reduce peak memory on large plans.
    canvas.width = 0
    canvas.height = 0
  }

  try {
    await pdf.destroy?.()
  } catch {
    /* ignore */
  }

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

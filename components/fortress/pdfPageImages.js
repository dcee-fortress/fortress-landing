/** Render the first pages of a PDF to image data URLs for Gemini inline / Tesseract OCR. */

const DEFAULT_MAX_PAGES = 2
const RENDER_SCALE = 1.5

/** Bundled through Next/webpack — never use webpackIgnore (that leaves a bare specifier the browser cannot resolve). */
let pdfjsModulePromise = null

async function loadPdfJs() {
  if (pdfjsModulePromise) return pdfjsModulePromise

  pdfjsModulePromise = (async () => {
    const pdfjs = await import("pdfjs-dist/build/pdf.mjs")
    const mod = pdfjs.default || pdfjs
    if (mod.GlobalWorkerOptions) {
      // Served from /public so the browser gets a real URL, not a bare package name.
      mod.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
    }
    return mod
  })()

  return pdfjsModulePromise
}

function fileToArrayBuffer(fileOrBlob) {
  if (fileOrBlob instanceof ArrayBuffer) return Promise.resolve(fileOrBlob)
  return fileOrBlob.arrayBuffer()
}

/**
 * @returns {Promise<string[]>} JPEG data URLs for the first pages
 */
export async function pdfFirstPagesAsDataUrls(fileOrBlob, { maxPages = DEFAULT_MAX_PAGES, signal } = {}) {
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
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableWorker: true,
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
    const page = await pdf.getPage(pageNumber)
    const viewport = page.getViewport({ scale: RENDER_SCALE })
    const canvas = document.createElement("canvas")
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    const context = canvas.getContext("2d", { willReadFrequently: true })
    await page.render({ canvasContext: context, viewport, canvas }).promise
    pages.push(canvas.toDataURL("image/jpeg", 0.88))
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

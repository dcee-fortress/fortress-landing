"use client"

/**
 * Browser-only Tesseract OCR.
 * Load the prebuilt ESM file from /public (real URL) so Turbopack never parses
 * tesseract.js package entry → Node worker → node-fetch → whatwg-url.
 */

function throwIfAborted(signal) {
  if (signal?.aborted) {
    const err = new Error("Drawing upload cancelled.")
    err.name = "AbortError"
    throw err
  }
}

async function loadCreateWorker() {
  if (typeof window === "undefined") {
    throw new Error("Tesseract OCR needs a browser.")
  }
  // webpackIgnore / turbopackIgnore: keep this as a browser URL import.
  const mod = await import(
    /* webpackIgnore: true */
    /* @vite-ignore */
    "/tesseract/tesseract.esm.min.js"
  )
  const api = mod?.default && typeof mod.default === "object" ? mod.default : mod
  const createWorker = api.createWorker || mod.createWorker
  if (typeof createWorker !== "function") {
    throw new Error("Tesseract browser bundle did not export createWorker.")
  }
  return createWorker
}

export async function recognizeImagesWithTesseract(imageDataUrls, { signal } = {}) {
  const createWorker = await loadCreateWorker()
  const worker = await createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/tesseract-core-simd-lstm.wasm.js",
    langPath: "/tesseract/lang",
    workerBlobURL: false,
    logger: () => {},
  })
  try {
    const chunks = []
    for (const imageUrl of imageDataUrls) {
      throwIfAborted(signal)
      const {
        data: { text },
      } = await worker.recognize(imageUrl)
      if (text?.trim()) chunks.push(text.trim())
    }
    return chunks.join("\n\n")
  } finally {
    await worker.terminate()
  }
}

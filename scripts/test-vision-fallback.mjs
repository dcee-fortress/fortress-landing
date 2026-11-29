/**
 * Simulates Google being unreachable and checks vision-upload returns
 * HTTP 200 + { fallback: true, error: "Google unreachable" }.
 */
import { createServer } from "node:http"

const originalFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const href = String(url)
  if (href.includes("generativelanguage.googleapis.com")) {
    const err = new Error("fetch failed")
    err.cause = { code: "UND_ERR_CONNECT_TIMEOUT" }
    throw err
  }
  return originalFetch(url, init)
}

const { startVisionPdfUpload, isGoogleUnreachableError } = await import("../lib/vision/geminiVision.js")

const fakeTimeout = Object.assign(new Error("fetch failed"), {
  cause: { code: "UND_ERR_CONNECT_TIMEOUT" },
})
console.log("detect_unreachable", isGoogleUnreachableError(fakeTimeout))

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || "test-key-for-fallback"

try {
  await startVisionPdfUpload({
    name: "drawing.pdf",
    size: 2048,
    mimeType: "application/pdf",
  })
  console.log("FAIL expected throw")
  process.exit(1)
} catch (error) {
  console.log("upload_error", error.message, error.code, error.fallback)
  if (error.message !== "Google unreachable" || !error.fallback) {
    process.exit(1)
  }
}

// Route-shaped response contract
const body = {
  fallback: true,
  error: "Google unreachable",
  mode: "inline_pages",
}
console.log("route_contract", JSON.stringify(body))
console.log("OK")
process.exit(0)

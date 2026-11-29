/**
 * Server-side Gemini vision for fabrication drawings / PDFs.
 * Key stays in process.env.GEMINI_API_KEY — never sent to the browser.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { fetchGoogle, isGoogleUnreachableError } from "./googleFetch.js"
import { STEEL_VISION_PROMPT } from "./visionPrompt.js"

export { isGoogleUnreachableError }

export const DRAWING_RATE_LIMIT = 10
export const DRAWING_RATE_WINDOW_MS = 60_000
export const MAX_VISION_PDF_BYTES = 50 * 1024 * 1024
export const MAX_VISION_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024

/** Free-tier vision models tried in order until one works. */
export const GEMINI_VISION_MODELS = [
  String(process.env.GEMINI_MODEL || "").trim(),
  "gemini-2.0-flash",
  "gemini-2.5-flash-lite",
  "gemini-1.5-flash",
].filter((model, index, all) => model && all.indexOf(model) === index)

const hitBuckets = new Map()

const parseJsonLoose = (text) => {
  const raw = String(text || "").trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : raw
  const start = body.indexOf("{")
  const end = body.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("AI did not return JSON schedule")
  return JSON.parse(body.slice(start, end + 1))
}

const splitDataUrl = (dataUrl) => {
  const match = String(dataUrl || "").match(/^data:([^;]+);base64,(.+)$/)
  if (!match) throw new Error("Invalid drawing data")
  return { mime: match[1], base64: match[2] }
}

const uploadTokenKey = (apiKey) => createHash("sha256").update(apiKey).digest()

export const encryptUploadUrl = (uploadUrl, apiKey) => {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", uploadTokenKey(apiKey), iv)
  const encrypted = Buffer.concat([cipher.update(uploadUrl, "utf8"), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".")
}

export const decryptUploadUrl = (token, apiKey) => {
  const [iv, tag, encrypted, ...extra] = String(token || "")
    .split(".")
    .map((part) => Buffer.from(part, "base64url"))
  if (!iv || !tag || !encrypted || extra.length || iv.length !== 12 || tag.length !== 16) {
    throw new Error("Invalid PDF upload session")
  }
  const decipher = createDecipheriv("aes-256-gcm", uploadTokenKey(apiKey), iv)
  decipher.setAuthTag(tag)
  const uploadUrl = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")
  const parsed = new URL(uploadUrl)
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "generativelanguage.googleapis.com" ||
    parsed.pathname !== "/upload/v1beta/files" ||
    !parsed.searchParams.has("upload_id")
  ) {
    throw new Error("Invalid PDF upload session")
  }
  return uploadUrl
}

export const getGeminiApiKey = () =>
  String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim()

export const clientIpFromHeaders = (headers) => {
  const forwarded = headers.get("x-forwarded-for")
  if (forwarded) return String(forwarded).split(",")[0].trim()
  return headers.get("x-real-ip") || "unknown"
}

export const takeDrawingSlot = (ip) => {
  const key = String(ip || "unknown")
  const now = Date.now()
  const recent = (hitBuckets.get(key) || []).filter((stamp) => now - stamp < DRAWING_RATE_WINDOW_MS)
  if (recent.length >= DRAWING_RATE_LIMIT) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + DRAWING_RATE_WINDOW_MS - now) / 1000))
    return {
      ok: false,
      status: 429,
      retryAfterSec,
      remaining: 0,
      error: `Drawing limit reached: ${DRAWING_RATE_LIMIT} per minute. Try again in ${retryAfterSec}s.`,
    }
  }
  recent.push(now)
  hitBuckets.set(key, recent)
  return {
    ok: true,
    remaining: DRAWING_RATE_LIMIT - recent.length,
    limit: DRAWING_RATE_LIMIT,
  }
}

const callGeminiVisionOnce = async (visionInputs, apiKey, model, corrections = "") => {
  const sheets = (Array.isArray(visionInputs) ? visionInputs : [visionInputs]).filter(Boolean)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const correctionBlock = String(corrections || "").trim()
    ? `\n\nFabricator objections / corrections about a previous read of THIS drawing:\n${String(corrections).trim()}\nRevise the JSON to fix those mistakes. Prefer these corrections over the previous guess. Do not keep wrong materials from another drawing type.`
    : ""
  const multiBlock =
    sheets.length > 1
      ? `\n\n${sheets.length} sheets are attached in order (sheet 1 first). They belong to ONE structure even if the member is drawn on two different sheets. Read every sheet, then produce one quotation take-off.`
      : ""
  const pdfBlock = sheets.some((input) => input.fileUri)
    ? "\n\nAt least one complete PDF is attached. Read every page of each PDF, including pages after page 30. Treat all pages as one drawing package, use dimensions and schedules throughout the document, and count each physical member only once."
    : ""
  const parts = [
    { text: `${STEEL_VISION_PROMPT}${multiBlock}${pdfBlock}${correctionBlock}` },
    ...sheets.map((input) => {
      if (input.fileUri) {
        return { file_data: { mime_type: input.mimeType || "application/pdf", file_uri: input.fileUri } }
      }
      const { mime, base64 } = splitDataUrl(input.dataUrl || input)
      return { inline_data: { mime_type: mime, data: base64 } }
    }),
  ]
  let response
  try {
    response = await fetchGoogle(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
      }),
    })
  } catch (error) {
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.status = 503
      throw unreachable
    }
    throw error
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = payload?.error?.message || "Gemini Vision request failed"
    const err = new Error(message)
    err.status = response.status
    err.model = model
    throw err
  }
  const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text).join("\n") || ""
  return parseJsonLoose(text)
}

export const callGeminiVision = async (visionInputs, apiKey, corrections = "") => {
  let lastError = null
  for (const model of GEMINI_VISION_MODELS) {
    try {
      return await callGeminiVisionOnce(visionInputs, apiKey, model, corrections)
    } catch (error) {
      lastError = error
      const msg = String(error?.message || "")
      const retryable =
        error?.status === 404 ||
        error?.status === 429 ||
        /not found|not supported|quota|overloaded|unavailable|RESOURCE_EXHAUSTED/i.test(msg)
      if (!retryable) throw error
    }
  }
  throw lastError || new Error("Gemini Vision request failed")
}

export async function startVisionPdfUpload({ name, size, mimeType }) {
  const apiKey = getGeminiApiKey()
  if (!apiKey) throw new Error("Gemini is not configured on the server.")
  const byteSize = Number(size)
  if (
    typeof name !== "string" ||
    !name.trim() ||
    mimeType !== "application/pdf" ||
    !Number.isSafeInteger(byteSize) ||
    byteSize <= 0 ||
    byteSize > MAX_VISION_PDF_BYTES
  ) {
    throw new Error("Upload a PDF no larger than 50 MB.")
  }
  let response
  try {
    response = await fetchGoogle(
      `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Upload-Protocol": "resumable",
          "X-Goog-Upload-Command": "start",
          "X-Goog-Upload-Header-Content-Length": String(byteSize),
          "X-Goog-Upload-Header-Content-Type": mimeType,
        },
        body: JSON.stringify({ file: { display_name: name.trim().slice(0, 200) } }),
      },
    )
  } catch (error) {
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.fallback = true
      throw unreachable
    }
    throw error
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload?.error?.message || "Could not start PDF upload")
  }
  const uploadUrl = response.headers.get("x-goog-upload-url")
  if (!uploadUrl) throw new Error("Gemini did not return a resumable upload URL")
  return { uploadToken: encryptUploadUrl(uploadUrl, apiKey) }
}

export async function uploadVisionPdfChunk({ token, offset, command, bytes }) {
  const apiKey = getGeminiApiKey()
  if (!apiKey) throw new Error("Gemini is not configured on the server.")
  if (
    typeof token !== "string" ||
    !Number.isSafeInteger(offset) ||
    !["upload", "upload, finalize"].includes(command)
  ) {
    throw new Error("Invalid PDF upload chunk request.")
  }
  if (!bytes?.length || bytes.length > MAX_VISION_UPLOAD_CHUNK_BYTES) {
    throw new Error("PDF upload chunks must be between 1 byte and 4 MB.")
  }
  const uploadUrl = decryptUploadUrl(token, apiKey)
  let response
  try {
    response = await fetchGoogle(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/pdf",
        "X-Goog-Upload-Offset": String(offset),
        "X-Goog-Upload-Command": command,
      },
      body: bytes,
    })
  } catch (error) {
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.fallback = true
      throw unreachable
    }
    throw error
  }
  const responseText = await response.text()
  let payload = {}
  try {
    payload = responseText ? JSON.parse(responseText) : {}
  } catch {
    payload = {}
  }
  if (!response.ok) {
    throw new Error(payload?.error?.message || "Gemini rejected a PDF upload chunk")
  }
  if (command === "upload, finalize" && !payload?.file?.uri) {
    throw new Error("Gemini finished the PDF upload without returning a file")
  }
  return command === "upload, finalize" ? payload : { uploaded: bytes.length }
}

export async function extractVisionSchedule({ visionInputs, corrections = "", ip = "unknown" }) {
  const apiKey = getGeminiApiKey()
  if (!apiKey) {
    throw Object.assign(
      new Error(
        "Gemini is not configured on the server. Add GEMINI_API_KEY to the project .env (local) or Vercel Environment Variables (live).",
      ),
      { status: 503 },
    )
  }

  const inputs = (Array.isArray(visionInputs) ? visionInputs : []).filter(Boolean)
  if (
    !inputs.length ||
    inputs.length > 8 ||
    inputs.some(
      (item) =>
        !item ||
        (typeof item.dataUrl === "string"
          ? !item.dataUrl.startsWith("data:")
          : typeof item.fileUri !== "string" ||
            !item.fileUri.startsWith("https://generativelanguage.googleapis.com/")),
    )
  ) {
    throw Object.assign(new Error("Send 1 to 8 drawings as data URLs or uploaded Gemini files."), {
      status: 400,
    })
  }

  const dataUrls = inputs.filter((item) => item.dataUrl).map((item) => item.dataUrl)
  const totalSize = dataUrls.reduce((sum, item) => sum + item.length, 0)
  if (totalSize > 18_000_000 || dataUrls.some((item) => item.length > 12_000_000)) {
    throw Object.assign(
      new Error("Drawings are too large. Use smaller photos or fewer PDF pages."),
      { status: 413 },
    )
  }

  const slot = takeDrawingSlot(ip)
  if (!slot.ok) {
    throw Object.assign(new Error(slot.error), {
      status: 429,
      retryAfterSec: slot.retryAfterSec,
      rateLimit: slot,
    })
  }

  try {
    const schedule = await callGeminiVision(inputs, apiKey, corrections)
    return {
      schedule,
      rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: slot.remaining, windowSeconds: 60 },
    }
  } catch (error) {
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.status = 503
      unreachable.fallback = true
      throw unreachable
    }
    throw error
  }
}

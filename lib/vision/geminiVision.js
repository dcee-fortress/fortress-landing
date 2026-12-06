/**
 * Server-side Gemini vision for fabrication drawings / PDFs.
 * Key stays in process.env.GEMINI_API_KEY — never sent to the browser.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { fetchGoogle, isGoogleUnreachableError } from "./googleFetch.js"
import { STEEL_VISION_PROMPT } from "./visionPrompt.js"

/** gemini-3.5-flash-lite never returns on a PDF drawing (the D01 column layout timed out).
 * gemini-3.1-flash-lite read that same PDF. gemini-flash-latest is too slow.
 */
const FAST_VISION_MODEL = "gemini-3.1-flash-lite"
const FAST_VISION_FALLBACK = "gemini-3.1-flash-lite-preview"
/** Stronger read used only after 3.1 fails on a large PDF. */
const STRONG_VISION_MODEL = "gemini-3.8-flash"
const BIG_PDF_BYTES = 1_500_000
const VISION_FETCH_TIMEOUT_MS = 40_000
const STRONG_FETCH_TIMEOUT_MS = 35_000

export { isGoogleUnreachableError }

export const DRAWING_RATE_LIMIT = 10
export const DRAWING_RATE_WINDOW_MS = 60_000
export const MAX_VISION_PDF_BYTES = 50 * 1024 * 1024
export const MAX_VISION_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024

/**
 * Bootstrap only — used if ListModels is unreachable.
 * Live traffic prefers Google's current generateContent catalog (auto-refreshed).
 */
export const GEMINI_VISION_MODELS_FALLBACK = [
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
]

/** @deprecated Prefer getGeminiVisionModels() — kept for sync callers / health fallback. */
export const GEMINI_VISION_MODELS = [
  String(process.env.GEMINI_MODEL || "").trim(),
  ...GEMINI_VISION_MODELS_FALLBACK,
].filter((model, index, all) => model && all.indexOf(model) === index)

const MODEL_CACHE_TTL_MS = 15 * 60 * 1000
const KEY_CACHE_TTL_MS = 10 * 60 * 1000
const modelCatalogCache = new Map()
/** Models that ListModels still names but generateContent rejects for this key. */
const rejectedModelsByKey = new Map()
/** Optional remote key refresh — set GEMINI_API_KEY_URL to a JSON `{ "apiKey": "..." }` endpoint. */
let remoteKeyCache = { at: 0, key: "" }

function stripModelsPrefix(name) {
  return String(name || "")
    .trim()
    .replace(/^models\//, "")
}

/** Prefer Google's rolling aliases, then newest flash-lite, then newest flash. */
function scoreVisionModel(id) {
  const name = stripModelsPrefix(id).toLowerCase()
  if (!name || !name.startsWith("gemini")) return -1
  if (/tts|embed|imagen|image|lyria|robotics|audio|native-audio|computer-use/.test(name)) return -1
  if (/pro(?!-)/.test(name) && !/flash/.test(name)) return -1

  if (name === "gemini-flash-latest") return 1_100_000
  if (name === "gemini-flash-lite-latest") return 1_000_000

  const version = (name.match(/gemini-(\d+(?:\.\d+)*)/) || [])[1]
  const versionScore = version
    ? version.split(".").reduce((sum, part, index) => sum + Number(part || 0) * 1000 ** (2 - index), 0)
    : 0

  if (/flash-lite/.test(name) && !/preview/.test(name)) return 800_000 + versionScore
  if (/flash-lite/.test(name)) return 700_000 + versionScore
  if (/flash/.test(name) && !/preview/.test(name)) return 600_000 + versionScore
  if (/flash/.test(name)) return 500_000 + versionScore
  return -1
}

function rankVisionModels(modelIds) {
  const scored = []
  for (const id of modelIds) {
    const name = stripModelsPrefix(id)
    const score = scoreVisionModel(name)
    if (score < 0) continue
    scored.push({ name, score })
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  return scored.map((row) => row.name)
}

function uniqueModels(models) {
  return models.filter((model, index, all) => model && all.indexOf(model) === index)
}

export function invalidateGeminiModelCache(apiKey = "") {
  if (apiKey) modelCatalogCache.delete(apiKey)
  else modelCatalogCache.clear()
}

export function rememberRejectedGeminiModel(apiKey, model) {
  const key = String(apiKey || "").trim()
  const name = stripModelsPrefix(model)
  if (!key || !name) return
  const rejected = rejectedModelsByKey.get(key) || new Set()
  rejected.add(name)
  rejectedModelsByKey.set(key, rejected)
  invalidateGeminiModelCache(key)
}

function isModelRejected(apiKey, model) {
  const rejected = rejectedModelsByKey.get(String(apiKey || "").trim())
  return Boolean(rejected?.has(stripModelsPrefix(model)))
}

/**
 * Ask Google which models this API key can call, then pick the newest Flash-class ones.
 * Cached ~1h; cleared automatically when a model returns not-found / retired.
 */
export async function discoverGeminiVisionModels(apiKey) {
  const key = String(apiKey || "").trim()
  if (!key) return [...GEMINI_VISION_MODELS_FALLBACK]

  const cached = modelCatalogCache.get(key)
  if (cached && Date.now() - cached.at < MODEL_CACHE_TTL_MS && cached.models?.length) {
    return cached.models
  }

  try {
    const response = await fetchGoogle(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(key)}`,
      { method: "GET" },
      { timeoutMs: 12_000, retries: 1 },
    )
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      throw new Error(payload?.error?.message || `ListModels failed (${response.status})`)
    }

    const listed = (payload.models || [])
      .filter((row) => (row.supportedGenerationMethods || []).includes("generateContent"))
      .map((row) => stripModelsPrefix(row.name))
      .filter((name) => !isModelRejected(key, name))

    const ranked = rankVisionModels(listed)
    const preferred = String(process.env.GEMINI_MODEL || "").trim()
    const models = uniqueModels([
      preferred && ranked.includes(preferred) && !isModelRejected(key, preferred) ? preferred : "",
      // Google's rolling "latest" aliases when listed — full Flash before Flash-Lite.
      ranked.includes("gemini-flash-latest") ? "gemini-flash-latest" : "",
      ranked.includes("gemini-flash-lite-latest") ? "gemini-flash-lite-latest" : "",
      ...ranked,
      ...GEMINI_VISION_MODELS_FALLBACK.filter((name) => !isModelRejected(key, name)),
    ]).slice(0, 8)

    if (models.length) {
      modelCatalogCache.set(key, { at: Date.now(), models })
      return models
    }
  } catch {
    // Fall through to static bootstrap list.
  }

  const fallback = uniqueModels([
    String(process.env.GEMINI_MODEL || "").trim(),
    ...GEMINI_VISION_MODELS_FALLBACK,
  ])
  modelCatalogCache.set(key, { at: Date.now(), models: fallback })
  return fallback
}

export async function getGeminiVisionModels(apiKey = getGeminiApiKey()) {
  return discoverGeminiVisionModels(apiKey)
}

function isRetryableModelError(error) {
  const msg = String(error?.message || "")
  return (
    error?.status === 404 ||
    error?.status === 429 ||
    error?.status === 503 ||
    /not found|not supported|no longer available|quota|overloaded|unavailable|high demand|RESOURCE_EXHAUSTED/i.test(
      msg,
    )
  )
}

const hitBuckets = new Map()

function repairTruncatedJson(input) {
  let body = String(input || "")
  body = body.replace(/,\s*[^,\]}]*$/, "")
  let inString = false
  let escape = false
  const stack = []
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index]
    if (inString) {
      if (escape) escape = false
      else if (ch === "\\") escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === "{" || ch === "[") stack.push(ch)
    else if (ch === "}" || ch === "]") stack.pop()
  }
  if (inString) body += '"'
  body = body.replace(/,\s*$/, "")
  while (stack.length) body += stack.pop() === "{" ? "}" : "]"
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

const parseJsonLoose = (text) => {
  const raw = String(text || "").trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : raw
  const start = body.indexOf("{")
  if (start < 0) throw new Error("AI did not return JSON schedule")
  const slice = body.slice(start)
  const end = slice.lastIndexOf("}")
  if (end > 0) {
    try {
      return JSON.parse(slice.slice(0, end + 1))
    } catch {
      /* A column schedule is often cut off. Close it and keep the rows already read. */
    }
  }
  const repaired = repairTruncatedJson(slice)
  if (repaired && typeof repaired === "object") return repaired
  throw new Error("AI did not return JSON schedule")
}

const splitDataUrl = (dataUrl) => {
  const raw = String(dataUrl || "").trim()
  const match = raw.match(/^data:([^;,]+(?:;charset=[^;,]+)?)(;base64)?,([\s\S]*)$/i)
  if (!match) throw new Error("Invalid drawing data")
  const mime = match[1]
  const isBase64 = Boolean(match[2])
  const payload = match[3] || ""
  return {
    mime,
    base64: isBase64 ? payload : "",
    stub: Boolean(isBase64 && !payload && /pdf/i.test(mime)),
  }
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

function envGeminiApiKey() {
  return String(
    process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      "",
  ).trim()
}

/**
 * Sync key for hot paths. Prefers a recently fetched remote key, then process env.
 */
export const getGeminiApiKey = () =>
  String(remoteKeyCache.key || "").trim() || envGeminiApiKey()

/**
 * Resolve the newest key available without editing app code.
 * When GEMINI_API_KEY_URL is set, fetch/refresh from that endpoint (TTL cache).
 * Falls back to GEMINI_API_KEY / GOOGLE_* env vars if the URL is missing or down.
 */
export async function resolveGeminiApiKey({ forceRefresh = false } = {}) {
  const url = String(process.env.GEMINI_API_KEY_URL || "").trim()
  const fromEnv = envGeminiApiKey()

  if (url) {
    if (
      !forceRefresh &&
      remoteKeyCache.key &&
      Date.now() - remoteKeyCache.at < KEY_CACHE_TTL_MS
    ) {
      return remoteKeyCache.key
    }

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      })
      const payload = await response.json().catch(() => ({}))
      const key = String(
        payload?.apiKey ||
          payload?.GEMINI_API_KEY ||
          payload?.key ||
          payload?.token ||
          payload?.value ||
          "",
      ).trim()
      if (response.ok && key) {
        if (key !== remoteKeyCache.key) invalidateGeminiModelCache()
        remoteKeyCache = { at: Date.now(), key }
        return key
      }
    } catch {
      /* keep previous remote cache / env fallback */
    }

    if (remoteKeyCache.key) return remoteKeyCache.key
  }

  return fromEnv || String(remoteKeyCache.key || "").trim()
}

export const clientIpFromHeaders = (headers) => {
  const forwarded = headers.get("x-forwarded-for")
  if (forwarded) return String(forwarded).split(",")[0].trim()
  return headers.get("x-real-ip") || "unknown"
}

export const takeDrawingSlot = (ip, deviceId = "") => {
  const device = String(deviceId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 80)
  const key = device ? `${ip || "unknown"}:${device}` : String(ip || "unknown")
  const now = Date.now()
  const recent = (hitBuckets.get(key) || []).filter((stamp) => now - stamp < DRAWING_RATE_WINDOW_MS)
  if (recent.length >= DRAWING_RATE_LIMIT) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + DRAWING_RATE_WINDOW_MS - now) / 1000))
    return {
      ok: false,
      status: 429,
      retryAfterSec,
      remaining: 0,
      code: "RATE_LIMIT",
      error: `You have reached ${DRAWING_RATE_LIMIT} drawing uploads in one minute. Wait ${retryAfterSec} seconds, then you can upload again.`,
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

function fastVisionModel() {
  const preferred = String(process.env.GEMINI_MODEL || "").trim()
  if (preferred === FAST_VISION_MODEL || preferred === FAST_VISION_FALLBACK) return preferred
  return FAST_VISION_MODEL
}

function decodedDataUrlBytes(dataUrl) {
  const raw = String(dataUrl || "")
  const comma = raw.indexOf(",")
  if (comma < 0) return 0
  return Math.floor((raw.length - comma - 1) * 0.75)
}

/** A large PDF, or a file Gemini already accepted as an uploaded document. */
export function isBigPdfRead(visionInputs) {
  const sheets = (Array.isArray(visionInputs) ? visionInputs : [visionInputs]).filter(Boolean)
  let pdfBytes = 0
  for (const item of sheets) {
    const dataUrl = String(item?.dataUrl || "")
    if (!/^data:application\/pdf/i.test(dataUrl)) continue
    pdfBytes += decodedDataUrlBytes(dataUrl)
  }
  return pdfBytes >= BIG_PDF_BYTES
}

const callGeminiVisionOnce = async (visionInputs, apiKey, model, corrections = "", timeoutMs = VISION_FETCH_TIMEOUT_MS) => {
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
      const { mime, base64, stub } = splitDataUrl(input.dataUrl || input)
      if (stub || !base64) {
        throw Object.assign(new Error("Invalid drawing data"), {
          code: "DRAWING_BYTES_MISSING",
          status: 400,
        })
      }
      return { inline_data: { mime_type: mime, data: base64 } }
    }),
  ]
  const generationConfig = {
    temperature: 0,
    maxOutputTokens: 8192,
    responseMimeType: "application/json",
  }
  const post = (config) =>
    fetchGoogle(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: config,
        }),
      },
      { timeoutMs, retries: 0 },
    )
  let response
  try {
    response = await post(generationConfig)
  } catch (error) {
    if (error?.code === "GEMINI_TIMEOUT") throw error
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.status = 503
      throw unreachable
    }
    throw error
  }
  let payload = await response.json().catch(() => ({}))
  if (!response.ok && response.status === 400 && generationConfig.responseMimeType) {
    const { responseMimeType: _dropped, ...withoutMime } = generationConfig
    response = await post(withoutMime)
    payload = await response.json().catch(() => ({}))
  }
  if (!response.ok && response.status === 429) {
    const busy = new Error("Fortress is busy reading other drawings. Wait a few seconds and upload again.")
    busy.status = 429
    busy.code = "FORTRESS_BUSY"
    throw busy
  }
  if (!response.ok) {
    const message = payload?.error?.message || "Fortress could not read this drawing"
    const err = new Error(message)
    err.status = response.status
    err.model = model
    throw err
  }
  const text =
    payload?.candidates?.[0]?.content?.parts
      ?.filter((part) => part && !part.thought && part.text)
      .map((part) => part.text)
      .join("\n") || ""
  return parseJsonLoose(text)
}

export const callGeminiVision = async (visionInputs, apiKey, corrections = "", { bigPdf = false } = {}) => {
  const primary = fastVisionModel()
  const large = Boolean(bigPdf) || isBigPdfRead(visionInputs)
  const secondary = large
    ? STRONG_VISION_MODEL
    : primary === FAST_VISION_FALLBACK
      ? FAST_VISION_MODEL
      : FAST_VISION_FALLBACK
  const models = uniqueModels([primary, secondary])
  let lastError = null

  for (const model of models) {
    const timeoutMs = model === models[0] ? VISION_FETCH_TIMEOUT_MS : STRONG_FETCH_TIMEOUT_MS
    try {
      return await callGeminiVisionOnce(visionInputs, apiKey, model, corrections, timeoutMs)
    } catch (error) {
      lastError = error
      const missing =
        error?.status === 404 ||
        /not found|not supported|no longer available/i.test(String(error?.message || ""))
      const retry =
        missing ||
        error?.code === "GEMINI_TIMEOUT" ||
        error?.status === 400 ||
        error?.status === 503 ||
        /did not return JSON|invalid argument|overloaded|unavailable|high demand/i.test(String(error?.message || ""))
      if (!retry) throw error
      if (missing) rememberRejectedGeminiModel(apiKey, model)
    }
  }
  throw lastError || new Error("Fortress could not read this drawing")
}

export async function startVisionPdfUpload({ name, size, mimeType }) {
  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) {
    throw Object.assign(new Error("Fortress cloud reading is not configured on the server."), {
      status: 503,
      code: "GEMINI_NOT_CONFIGURED",
      fallback: true,
    })
  }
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
  if (!uploadUrl) throw new Error("Fortress could not start the PDF upload")
  return { uploadToken: encryptUploadUrl(uploadUrl, apiKey) }
}

export async function uploadVisionPdfChunk({ token, offset, command, bytes }) {
  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) throw new Error("Fortress cloud reading is not configured on the server.")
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
    throw new Error(payload?.error?.message || "Fortress rejected a PDF upload chunk")
  }
  if (command === "upload, finalize" && !payload?.file?.uri) {
    throw new Error("Fortress finished the PDF upload without a file")
  }
  return command === "upload, finalize" ? payload : { uploaded: bytes.length }
}

export async function extractVisionSchedule({
  visionInputs,
  corrections = "",
  ip = "unknown",
  deviceId = "",
  bigPdf = false,
}) {
  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) {
    // Let the client fall through to on-device Tesseract instead of hard-failing.
    throw Object.assign(
      new Error(
        "Fortress cloud reading is not configured on the server.",
      ),
      { status: 503, code: "GEMINI_NOT_CONFIGURED", fallback: true },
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
    throw Object.assign(new Error("Send 1 to 8 drawings at a time."), {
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

  const slot = takeDrawingSlot(ip, deviceId)
  if (!slot.ok) {
    throw Object.assign(new Error(slot.error), {
      status: 429,
      code: "RATE_LIMIT",
      retryAfterSec: slot.retryAfterSec,
      rateLimit: slot,
    })
  }

  try {
    const schedule = await callGeminiVision(inputs, apiKey, corrections, { bigPdf })
    return {
      schedule,
      rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: slot.remaining, windowSeconds: 60 },
    }
  } catch (error) {
    if (error?.code === "GEMINI_TIMEOUT" || error?.code === "FORTRESS_BUSY") throw error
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

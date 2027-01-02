/**
 * Server-side Gemini vision for fabrication drawings / PDFs.
 * Key stays in process.env.GEMINI_API_KEY — never sent to the browser.
 */

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { fetchGoogle, isGoogleUnreachableError } from "./googleFetch.js"
import { STEEL_VISION_PROMPT } from "./visionPrompt.js"
import { holdSketchForReview, sketchExtraction } from "./sketchTakeoff.js"
import { CHECK_MARK, DETECT_PROMPT, readDetection, routesToSketch, runSketchPipeline } from "./sketchPipeline.js"
import { attachStairExtents, measureRcBars } from "./rcBarExtents.js"
import { flightOf, rebarReadPrompt, stairLabelPrompt, rebarReadsFor, cropReadPrompt, cropZone, isRcWholeSheetRead, mergeRcCropReads, scheduleReadPrompt, scheduleRowsFromCrop, unreadItems } from "./rcCropMerge.js"
import { parseRcTextItems } from "./rcDrawingText.js"
import { pdfViewportTextFromBytes } from "./pdfTileGrid.js"
import { barMarksFromPdfBytes, pdfBytesFromDataUrl } from "./pdfBendingText.js"
import { steelScheduleExtraction, steelScheduleFromPdfBytes } from "./pdfSteelSchedule.js"
import {
  mergeGaMembersIntoExtraction,
  steelGaExtraction,
  figuredGaPrompt,
  steelGaFromPdfBytes,
  steelTakeoffNeedsGeminiLengths,
} from "./steelGaTakeoff.js"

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

const callGeminiVisionOnce = async (visionInputs, apiKey, model, corrections = "", timeoutMs = VISION_FETCH_TIMEOUT_MS, promptText = "") => {
  const sheets = (Array.isArray(visionInputs) ? visionInputs : [visionInputs]).filter(Boolean)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const correctionBlock = String(corrections || "").trim()
    ? `\n\nRead instruction for THIS drawing only:\n${String(corrections).trim()}\nReturn JSON only. Do not calculate totals.`
    : ""
  const multiBlock =
    sheets.length > 1 && !promptText.startsWith("SKETCH PASS")
      ? `\n\n${sheets.length} sheets are attached in order (sheet 1 first). They belong to ONE structure even if the member is drawn on two different sheets. Read every sheet and return one JSON object. Do not calculate totals.`
      : ""
  const pdfBlock = sheets.some((input) => input.fileUri)
    ? "\n\nAt least one complete PDF is attached. Read every page of each PDF, including pages after page 30. Treat all pages as one drawing package, use dimensions and schedules throughout the document, and count each physical member only once."
    : ""
  const parts = [
    { text: `${promptText || STEEL_VISION_PROMPT}${multiBlock}${pdfBlock}${correctionBlock}` },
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
    maxOutputTokens: 16384,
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
  if ((promptText.startsWith("SKETCH PASS") || promptText === DETECT_PROMPT) && text.trim().startsWith("[")) {
    try {
      const items = JSON.parse(text)
      if (Array.isArray(items)) return { crops: items }
    } catch {
      /* Fall through to the usual parser. */
    }
  }
  return parseJsonLoose(text)
}

function runLength(member) {
  return (Array.isArray(member?.runs) ? member.runs : []).reduce((sum, run) => {
    const segments = Array.isArray(run?.segments_m) ? run.segments_m : []
    const each = segments.reduce((total, value) => total + (Number(value) || 0), 0)
    return sum + each * Math.max(1, Number(run?.count) || 1)
  }, 0)
}

function mergeSteelReads(first = {}, second = {}) {
  const firstMembers = Array.isArray(first.members) ? first.members : []
  const secondMembers = Array.isArray(second.members) ? second.members : []
  const byName = new Map(firstMembers.map((member) => [String(member.name || "").toLowerCase(), member]))
  const merged = secondMembers.map((member) => {
    const previous = byName.get(String(member.name || "").toLowerCase())
    if (previous && runLength(previous) > 0 && !(runLength(member) > 0)) return previous
    return member
  })
  for (const member of firstMembers) {
    const name = String(member.name || "").toLowerCase()
    if (!merged.some((item) => String(item.name || "").toLowerCase() === name || (/floor|hole/.test(name) && /floor|hole/.test(String(item.name || "").toLowerCase())))) {
      merged.push(member)
    }
  }
  return {
    ...first,
    ...second,
    members: merged,
    labels: second.labels || first.labels,
  }
}

function steelFrameNeedsCrossingRead(schedule = {}) {
  const members = Array.isArray(schedule?.members) ? schedule.members : []
  const horizontal = members.filter(
    (member) =>
      member &&
      member.kind !== "feature" &&
      (/horizontal/i.test(member.orientation || "") || /channel|joist|rail|purlin/i.test(member.name || "")),
  )
  if (!horizontal.length) return false
  const runs = horizontal.flatMap((member) => (Array.isArray(member.runs) ? member.runs : []))
  if (!runs.length) return false
  const hasCross = runs.some((run) => /cross|width|intermediate|perpendicular|end/i.test(String(run?.where || "")))
  return !hasCross
}

export const MAX_GEMINI_CALLS = 2

export const callGeminiVision = async (visionInputs, apiKey, corrections = "", { bigPdf = false, maxCalls = MAX_GEMINI_CALLS, promptText = "" } = {}) => {
  const primary = fastVisionModel()
  const large = Boolean(bigPdf) || isBigPdfRead(visionInputs)
  const secondary = large
    ? STRONG_VISION_MODEL
    : primary === FAST_VISION_FALLBACK
      ? FAST_VISION_MODEL
      : FAST_VISION_FALLBACK
  const models = uniqueModels([primary, secondary]).slice(0, Math.max(1, maxCalls))
  let lastError = null
  let calls = 0

  for (const model of models) {
    const timeoutMs = model === models[0] ? VISION_FETCH_TIMEOUT_MS : STRONG_FETCH_TIMEOUT_MS
    try {
      calls += 1
      const schedule = await callGeminiVisionOnce(visionInputs, apiKey, model, corrections, timeoutMs, promptText)
      return { schedule, calls }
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

const asCrop = (read) => (Array.isArray(read) ? read[0] || {} : read && typeof read === "object" ? read : {})

/** Read one crop on its own. Crops holding schedule tables get a second, careful read. */
/** Focused rebar read of one image. Returns null when both attempts fail. */
async function readRcRebar(image, kind, apiKey, options = {}) {
  for (const model of [fastVisionModel(), FAST_VISION_FALLBACK]) {
    try {
      const read = asCrop(await callGeminiVisionOnce([{ dataUrl: image }], apiKey, model, "", 45_000, rebarReadPrompt(kind, options)))
      const bars = (Array.isArray(read.bars) ? read.bars : [])
        .filter((bar) => bar && typeof bar === "object")
        .map((bar) => ({
          ...bar,
          focus: kind,
          location: kind === "staircase" ? "Staircase" : options.owner || bar.location,
          role: kind === "staircase" ? "" : "main",
        }))
      return { bars, unreadable: unreadItems(read), calls: model === fastVisionModel() ? 1 : 2 }
    } catch (error) {
      console.warn("RC rebar read failed", kind, error?.code || error?.status)
    }
  }
  return { bars: [], unreadable: [`${kind} reinforcement${options.owner ? ` for ${options.owner}` : ""}`], calls: 2, failed: true }
}

async function readRcCrop(input, apiKey, { covered = new Set(), flights = [], textDetails = [] } = {}) {
  const closeups = (Array.isArray(input.closeups) ? input.closeups : []).filter(
    (c) => ["columns", "bases", "staircase"].includes(c?.kind) && /^data:image\//.test(String(c.dataUrl || "")),
  ).slice(0, 14)
  const running = closeups.map((c) => readRcRebar(c.dataUrl, c.kind, apiKey, { owner: String(c.owner || "").slice(0, 120), flights }))
  const crop = await readRcCropMain(input, apiKey, textDetails)
  if (crop.failed) return crop
  for (const kind of rebarReadsFor(crop)) if (!covered.has(kind)) running.push(readRcRebar(input.dataUrl, kind, apiKey, { flights }))
  const focused = await Promise.all(running)
  return {
    ...crop,
    bars: [...(Array.isArray(crop.bars) ? crop.bars : []), ...focused.flatMap((f) => f.bars)],
    unreadable: [...new Set([...unreadItems(crop), ...focused.flatMap((f) => f.unreadable)])],
    gemini_calls: crop.gemini_calls + focused.reduce((sum, f) => sum + f.calls, 0),
  }
}

async function readRcCropMain(input, apiKey, textDetails = []) {
  const tag = (read, calls) => ({ ...asCrop(read), zoneHint: input.zoneHint, tileIndex: input.tileIndex, gemini_calls: calls })
  const call = async (model, prompt, timeoutMs = VISION_FETCH_TIMEOUT_MS) =>
    asCrop(await callGeminiVisionOnce([input], apiKey, model, "", timeoutMs, prompt))
  const prompt = cropReadPrompt(input.zoneHint, input.zoneText)
  let calls = 1
  let first
  try {
    first = tag(await call(fastVisionModel(), prompt), calls)
  } catch {
    calls += 1
    try {
      first = tag(await call(FAST_VISION_FALLBACK, prompt, STRONG_FETCH_TIMEOUT_MS), calls)
    } catch (error) {
      console.warn("RC crop read failed", input.tileIndex, error?.code || error?.status, String(error?.message || "").replace(/key=[^&\s]+/g, ""))
      return tag({ zone: input.zoneHint || "details", schedules: [], bars: [], members: [], confidence: 0, unreadable: ["whole crop"], failed: error?.code || "FAILED" }, calls)
    }
  }
  const hasSchedule = cropZone(first) === "schedules" || scheduleRowsFromCrop(first, textDetails).length > 0 || unreadItems(first).some((item) => /schedule/i.test(item))
  if (!hasSchedule) return first
  const careful = scheduleReadPrompt("schedules", input.zoneText)
  const kinds = (crop) => new Set(scheduleRowsFromCrop(crop, textDetails).map((row) => row.kind)).size
  let best = first
  for (const model of [FAST_VISION_FALLBACK, STRONG_VISION_MODEL]) {
    calls += 1
    try {
      const second = { ...first, zone: "schedules", schedules: (await call(model, careful, 45_000)).schedules }
      if (kinds(second) > 0 && kinds(second) >= kinds(best)) best = second
    } catch (error) {
      console.warn("RC schedule read failed", model, error?.code || error?.status)
    }
    if (kinds(best) === 2 || !kinds(best)) break
  }
  if (!kinds(best)) return { ...first, zone: input.zoneHint || "details", schedules: [], gemini_calls: calls }
  return { ...best, gemini_calls: calls }
}

async function extractTiledRcSchedule({ inputs, pdfDataUrl, ip, deviceId }) {
  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) {
    throw Object.assign(new Error("Fortress cloud reading is not configured on the server."), {
      status: 503,
      code: "GEMINI_NOT_CONFIGURED",
      fallback: true,
    })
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
  let textParse = { bars: [], columns: [], bases: [], stairs: {}, text: "" }
  let page = null
  let geometry = { columns: {}, stairs: [] }
  const pdfBytes = pdfBytesFromDataUrl(pdfDataUrl)
  if (pdfBytes) {
    try {
      const { vectors, ...read } = await pdfViewportTextFromBytes(pdfBytes, { vectors: true })
      page = read
      textParse = parseRcTextItems(page.items)
      try {
        geometry = measureRcBars(vectors, page, textParse)
      } catch {
        /* Extents stay unknown. */
      }
    } catch {
      page = null
    }
  }
  const measured = { columns: geometry.columns, stairs: [] }
  let locateCalls = 0
  const locating = Promise.all(geometry.stairs.filter((g) => g.bars.some((b) => b.leaders.length)).map(async (g) => {
    const { x, y, width, height } = g.region
    const place = (full_mark, px, py) => ({ full_mark, x: px, y: py })
    let located = (textParse.bars || []).filter((b) => b.member === "Staircase" && b.x >= x && b.x <= x + width && b.y >= y && b.y <= y + height).map((b) => place(b.mark, b.x, b.y))
    const closeup = inputs.flatMap((input) => (Array.isArray(input.closeups) ? input.closeups : [])).find((c) => c?.kind === "staircase" && c.owner === g.owner && /^data:image\//.test(String(c.dataUrl || "")))
    if (!located.length && closeup) {
      for (const model of [fastVisionModel(), FAST_VISION_FALLBACK]) {
        locateCalls += 1
        try {
          const read = asCrop(await callGeminiVisionOnce([{ dataUrl: closeup.dataUrl }], apiKey, model, "", 45_000, stairLabelPrompt()))
          located = (Array.isArray(read.labels) ? read.labels : [])
            .filter((l) => Array.isArray(l?.point) && l.full_mark)
            .map((l) => place(String(l.full_mark), x + (Number(l.point[1]) / 1000) * width, y + (Number(l.point[0]) / 1000) * height))
          break
        } catch (error) {
          console.warn("RC stair label read failed", error?.code || error?.status)
        }
      }
    }
    measured.stairs.push(...attachStairExtents(g, located))
  }))
  const covered = new Set(inputs.flatMap((input) => (Array.isArray(input.closeups) ? input.closeups.map((c) => c?.kind) : [])))
  const flights = [...new Set((textParse.stairs?.flights || []).map(flightOf).filter(Boolean))].sort()
  const crops = await Promise.all(inputs.map((input) => readRcCrop(input, apiKey, { covered, flights, textDetails: [...(textParse.columns || []), ...(textParse.bases || [])] })))
  // Schedule tables drawn as outlines have no text, so look again where no text named the crop.
  if (!crops.some((crop) => scheduleRowsFromCrop(crop).length)) {
    await Promise.all(crops.map(async (crop, i) => {
      if (crop.failed || crop.zoneHint) return
      try {
        const read = asCrop(await callGeminiVisionOnce([inputs[i]], apiKey, FAST_VISION_FALLBACK, "", 45_000, scheduleReadPrompt("schedules", inputs[i].zoneText)))
        const next = { ...crop, zone: "schedules", schedules: read.schedules, gemini_calls: crop.gemini_calls + 1 }
        crops[i] = scheduleRowsFromCrop(next).length ? next : { ...crop, gemini_calls: next.gemini_calls }
      } catch (error) {
        console.warn("RC schedule retry failed", error?.code || error?.status)
      }
    }))
  }
  if (crops.every((crop) => crop.failed)) {
    const code = crops[0].failed
    if (code === "FORTRESS_BUSY") {
      throw Object.assign(new Error("Fortress is busy reading other drawings. Wait a few seconds and upload again."), { status: 429, code })
    }
    throw Object.assign(new Error("Google unreachable"), { status: 503, code: "GOOGLE_UNREACHABLE", fallback: true })
  }
  await locating
  const schedule = mergeRcCropReads({ textParse, crops, page, measured })
  schedule.gemini_calls += locateCalls
  schedule.reader_version = undefined
  return {
    schedule,
    rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: slot.remaining, windowSeconds: 60 },
  }
}

/* ---------- Separate sketch pipeline ---------- */

const usedSketchTickets = new Set()
const signTicket = (body, apiKey) => createHmac("sha256", apiKey).update(`sketch:${body}`).digest("base64url")

/** Lets the follow-up sketch read reuse the slot its detection already took. */
function issueSketchTicket(apiKey) {
  const body = `${Date.now() + 120_000}.${randomBytes(8).toString("hex")}`
  return `${body}.${signTicket(body, apiKey)}`
}

function redeemSketchTicket(ticket, apiKey) {
  const [expires, nonce, sig] = String(ticket || "").split(".")
  if (!sig || !(Number(expires) > Date.now()) || usedSketchTickets.has(nonce)) return false
  const expected = Buffer.from(signTicket(`${expires}.${nonce}`, apiKey))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false
  if (usedSketchTickets.size > 500) usedSketchTickets.clear()
  usedSketchTickets.add(nonce)
  return true
}

async function pdfHasEngineeringText(bytes) {
  try {
    const { items } = await pdfViewportTextFromBytes(bytes)
    return (items || []).map((item) => item.text || "").join(" ").trim().length > 80
  } catch {
    return false
  }
}

async function detectDrawingKind(input, apiKey) {
  try {
    const { schedule } = await callGeminiVision([input], apiKey, "", { maxCalls: 2, promptText: DETECT_PROMPT })
    return readDetection(Array.isArray(schedule?.crops) ? schedule.crops[0] : schedule)
  } catch (error) {
    // A photo must not slip into the steel template reader because detection failed.
    if (/^data:image\//.test(input.dataUrl || "") || error?.code === "FORTRESS_BUSY" || error?.code === "GOOGLE_UNREACHABLE") throw error
    return readDetection({})
  }
}

async function extractSketch({ inputs, sketch, apiKey }) {
  const full = inputs[0]?.dataUrl || ""
  if (inputs.length !== 1 || !/^data:image\//.test(full)) throw Object.assign(new Error("Send one sketch image."), { status: 400 })
  const tiles = (Array.isArray(sketch.tiles) ? sketch.tiles : []).slice(0, 4)
  if (tiles.reduce((n, t) => n + String(t?.dataUrl || "").length, 0) > 12_000_000) throw Object.assign(new Error("Sketch crops are too large."), { status: 413 })
  const primary = fastVisionModel()
  const backup = primary === FAST_VISION_FALLBACK ? FAST_VISION_MODEL : FAST_VISION_FALLBACK
  let usedBackup = false
  const read = async (images, promptText) => {
    const sheets = images.map((dataUrl) => ({ dataUrl }))
    const once = (model) => callGeminiVisionOnce(sheets, apiKey, model, "", VISION_FETCH_TIMEOUT_MS, promptText)
    // Crops and the cross-check only support the main reading, so they are not retried.
    if (sheets.length > 1 || promptText.includes(CHECK_MARK)) return once(primary)
    try {
      return await once(primary)
    } catch (error) {
      if (error?.code === "GOOGLE_UNREACHABLE") throw error
      if (error?.code !== "GEMINI_TIMEOUT") {
        await new Promise((resolve) => setTimeout(resolve, 4000))
        try {
          return await once(primary)
        } catch (again) {
          if (again?.code === "FORTRESS_BUSY" || again?.code === "GOOGLE_UNREACHABLE") throw again
        }
      }
      usedBackup = true
      return once(backup)
    }
  }
  const { extraction, calls } = await runSketchPipeline({ full, tiles, read })
  // The backup model miscounts more often, so its readings wait for the user.
  return { ...sketchExtraction(usedBackup ? holdSketchForReview(extraction, "Read by the backup reader") : extraction), gemini_calls: calls + 1 }
}

export async function extractVisionSchedule({
  visionInputs,
  corrections = "",
  ip = "unknown",
  deviceId = "",
  bigPdf = false,
  pdfDataUrl = "",
  sketch = null,
}) {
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

  const tiled = inputs.length >= 4 && inputs.every((item) => item?.tile && /image\//i.test(String(item.dataUrl || "")))
  if (tiled && !String(corrections || "").trim()) {
    return extractTiledRcSchedule({ inputs, pdfDataUrl, ip, deviceId })
  }

  const pdfBytesFirst = inputs.map((item) => pdfBytesFromDataUrl(item.dataUrl)).find(Boolean) || pdfBytesFromDataUrl(pdfDataUrl)
  if (pdfBytesFirst && !String(corrections || "").trim()) {
    try {
      const marks = await barMarksFromPdfBytes(pdfBytesFirst)
      if (marks.length >= 4) {
        return {
          schedule: {
            drawing_type: "rc_columns",
            source: "schedule_read",
            bar_marks: marks,
            missing: ["storey height", "link spacing", "cover"],
            notes: "Read from the printed bending schedule.",
            gemini_calls: 0,
          },
          rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: DRAWING_RATE_LIMIT, windowSeconds: 60 },
        }
      }
      const steel = await steelScheduleFromPdfBytes(pdfBytesFirst)
      if ((steel.priced || []).length >= 4) {
        return {
          schedule: steelScheduleExtraction(steel),
          rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: DRAWING_RATE_LIMIT, windowSeconds: 60 },
        }
      }
    } catch {
      /* A scan has no text layer, so Gemini reads the sheet. */
    }
  }

  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) {
    throw Object.assign(
      new Error(
        "Fortress cloud reading is not configured on the server.",
      ),
      { status: 503, code: "GEMINI_NOT_CONFIGURED", fallback: true },
    )
  }

  const sketchRead = sketch?.mode === "read"
  const slot = sketchRead && redeemSketchTicket(sketch.ticket, apiKey) ? { ok: true, remaining: DRAWING_RATE_LIMIT - 1 } : takeDrawingSlot(ip, deviceId)
  if (!slot.ok) {
    throw Object.assign(new Error(slot.error), {
      status: 429,
      code: "RATE_LIMIT",
      retryAfterSec: slot.retryAfterSec,
      rateLimit: slot,
    })
  }

  try {
    const rateLimit = { limit: DRAWING_RATE_LIMIT, remaining: slot.remaining, windowSeconds: 60 }
    if (sketchRead) return { schedule: await extractSketch({ inputs, sketch, apiKey }), rateLimit }
    if (sketch?.mode === "check") {
      if (inputs.length !== 1 || !/^data:image\//.test(inputs[0].dataUrl || "")) return { detection: readDetection({}), rateLimit }
      const detection = await detectDrawingKind(inputs[0], apiKey)
      if (!detection.confidence) throw Object.assign(new Error("Drawing type could not be checked."), { status: 502 })
      return routesToSketch(detection) ? { sketchTicket: issueSketchTicket(apiKey), detection, rateLimit } : { detection, rateLimit }
    }
    let kindChecked = false
    if (
      sketch?.mode === "detect" &&
      inputs.length === 1 &&
      inputs[0].dataUrl &&
      !bigPdf &&
      !String(corrections || "").trim() &&
      !(pdfBytesFirst && (await pdfHasEngineeringText(pdfBytesFirst)))
    ) {
      const detection = await detectDrawingKind(inputs[0], apiKey)
      if (routesToSketch(detection)) return { sketchTicket: issueSketchTicket(apiKey), detection, rateLimit }
      kindChecked = detection.confidence > 0
    }
    const first = await callGeminiVision(inputs, apiKey, corrections, { bigPdf, maxCalls: MAX_GEMINI_CALLS })
    let schedule = first.schedule
    let geminiCalls = first.calls
    if (
      !String(corrections || "").trim() &&
      geminiCalls < MAX_GEMINI_CALLS &&
      (steelFrameNeedsCrossingRead(schedule) || steelTakeoffNeedsGeminiLengths(schedule))
    ) {
      try {
        let gaHint = ""
        if (pdfBytesFirst) {
          try {
            gaHint = figuredGaPrompt(await steelGaFromPdfBytes(pdfBytesFirst))
          } catch {
            gaHint = ""
          }
        }
        const crossed = await callGeminiVision(
          inputs,
          apiKey,
          `This is a costing take-off from figured dimensions. List every labelled steel member, including columns, rafters, purlins, eaves beams, bracing, haunches, vertical braces, plates, and bolts. Use figured grid, height, or slope dimensions when a member length is not written on the member. Mark assumed true when a length, count, or section is inferred, and write those figured dimensions in basis. Still return a labelled member with empty runs if the drawing names it but gives no length. If a member is doubled, keep doubled in size and count both. Return JSON only. Do not calculate totals or weights. ${gaHint}`.trim(),
          { bigPdf, maxCalls: MAX_GEMINI_CALLS - geminiCalls },
        )
        geminiCalls += crossed.calls
        if (crossed.schedule?.members?.length) schedule = mergeSteelReads(schedule, crossed.schedule)
        if (crossed.schedule?.plates?.length) schedule.plates = crossed.schedule.plates
        if (crossed.schedule?.bolts?.length) schedule.bolts = crossed.schedule.bolts
      } catch {
        /* Keep the first read if the second read cannot finish. */
      }
    }
    schedule.gemini_calls = geminiCalls
    if (kindChecked && !pdfBytesFirst) schedule.kind_checked = true
    if (isRcWholeSheetRead(schedule)) {
      schedule.drawing_type = "rc_columns"
      return {
        schedule,
        rateLimit: { limit: DRAWING_RATE_LIMIT, remaining: slot.remaining, windowSeconds: 60 },
      }
    }
    const pdfBytes = inputs.map((item) => pdfBytesFromDataUrl(item.dataUrl)).find(Boolean)
    if (pdfBytes) {
      try {
        const marks = await barMarksFromPdfBytes(pdfBytes)
        if (marks.length >= 4) {
          schedule.bar_marks = marks
          schedule.drawing_type = schedule.drawing_type || "rc_columns"
        } else {
          const steel = await steelScheduleFromPdfBytes(pdfBytes)
          if ((steel.priced || []).length >= 4) schedule = { ...steelScheduleExtraction(steel), gemini_calls: schedule.gemini_calls || 0 }
          else {
            const ga = await steelGaFromPdfBytes(pdfBytes)
            schedule = steelGaExtraction(mergeGaMembersIntoExtraction(schedule, ga))
            schedule.gemini_calls = geminiCalls
          }
        }
      } catch {
        /* Retry the GA text read once more before falling back to assumed defaults. */
        try {
          const ga = await steelGaFromPdfBytes(pdfBytes)
          schedule = steelGaExtraction(mergeGaMembersIntoExtraction(schedule, ga))
        } catch {
          schedule = steelGaExtraction(schedule)
        }
        schedule.gemini_calls = geminiCalls
      }
    }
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

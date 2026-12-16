/** Fixed-width vectors for fabrication drawing memory. No Gemini call. */

export const VECTOR_SIZE = 64

const SECTION_RE =
  /\b((?:ub|uc|pfc|chs|rhs|shs|lc|ea|ua|h)\s*\d{2,3}(?:\s*x\s*\d{2,3}(?:\s*x\s*\d{1,2}(?:\.\d+)?)?)?|\d{2,3}\s*x\s*\d{2,3}(?:\s*x\s*\d{1,2}(?:\.\d+)?)?|y\s*\d{1,2}|m\s*\d{1,2})\b/gi

const ROLE_RE =
  /\b(columns?|rafters?|purlins?|girts?|braces?|beams?|gates?|palisades?|rebars?|footings?|slabs?|stanchions?|cleats?|bolts?|plates?)\b/gi

export function normalizeToken(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/×/g, "x")
    .replace(/[^a-z0-9.x]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function sectionToken(value) {
  return normalizeToken(value).replace(/\s+/g, "")
}

export function tokensFromText(text) {
  const raw = String(text || "").toLowerCase().replace(/×/g, "x")
  const found = []
  for (const match of raw.matchAll(SECTION_RE)) found.push(sectionToken(match[1]))
  for (const match of raw.matchAll(ROLE_RE)) found.push(normalizeToken(match[1]).replace(/s$/, ""))
  return uniqueTokens(found)
}

export function tokensFromSchedule(schedule) {
  if (!schedule || typeof schedule !== "object") return []
  const found = []
  const type = normalizeToken(schedule.drawing_type || schedule.drawingType || "")
  if (type) found.push(type)
  const buckets = ["columns", "rafters", "purlins", "girts", "braces", "plates", "bolts", "other", "rebar"]
  for (const bucket of buckets) {
    const rows = Array.isArray(schedule[bucket]) ? schedule[bucket] : []
    for (const row of rows) {
      const size = sectionToken(row?.size || row?.section || "")
      const role = normalizeToken(row?.role || bucket)
      const mark = normalizeToken(row?.mark || "")
      if (size) found.push(size)
      if (role) found.push(role.replace(/s$/, ""))
      if (mark && mark.length <= 12) found.push(mark)
    }
  }
  const gate = schedule.gate || {}
  for (const key of ["gate_type", "design"]) {
    const token = normalizeToken(gate[key])
    if (token) found.push(token)
  }
  return uniqueTokens(found)
}

export function tokensFromCorrection(text) {
  return tokensFromText(text).slice(0, 24)
}

export function uniqueTokens(list) {
  const seen = new Set()
  const out = []
  for (const token of list) {
    const clean = normalizeToken(token)
    if (!clean || clean.length < 2 || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= 80) break
  }
  return out
}

export function featureHash(tokens, size = VECTOR_SIZE) {
  const vec = new Array(size).fill(0)
  for (const token of tokens || []) {
    let hash = 2166136261
    for (let i = 0; i < token.length; i += 1) {
      hash = Math.imul(hash ^ token.charCodeAt(i), 16777619)
    }
    const index = Math.abs(hash) % size
    vec[index] += 1
  }
  return normalizeVector(vec)
}

export function normalizeVector(vec) {
  if (!Array.isArray(vec) || !vec.length) return []
  let sum = 0
  for (const value of vec) sum += value * value
  const length = Math.sqrt(sum)
  if (!length) return vec.map(() => 0)
  return vec.map((value) => value / length)
}

export function cosine(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || !left.length) return 0
  let sum = 0
  for (let i = 0; i < left.length; i += 1) sum += left[i] * right[i]
  return sum
}

export function vectorSpread(vec) {
  if (!Array.isArray(vec) || vec.length < 4) return 0
  const mean = vec.reduce((sum, value) => sum + value, 0) / vec.length
  return vec.reduce((sum, value) => sum + (value - mean) ** 2, 0) / vec.length
}

export function sharedTokenCount(left, right) {
  const other = new Set(right || [])
  let count = 0
  for (const token of left || []) if (other.has(token)) count += 1
  return count
}

/**
 * exact: same file bytes.
 * visual: same sheet, re-exported or photographed.
 * elements: learned section marks appear on a different drawing.
 */
export function classifyMemoryHit(query, row) {
  const fingerprint = String(query?.fingerprint || "")
  if (fingerprint && fingerprint === row?.fingerprint) {
    return { hit: "exact", score: 1, shared: sharedTokenCount(query.tokens, row.tokens) }
  }
  const visual = cosine(query?.visual, row?.visual)
  const elements = cosine(featureHash(query?.tokens), featureHash(row?.tokens))
  const shared = sharedTokenCount(query?.tokens, row?.tokens)
  const visualUseful = vectorSpread(query?.visual) >= 0.002 && vectorSpread(row?.visual) >= 0.002
  if (visualUseful && visual >= 0.93) return { hit: "visual", score: visual, shared }
  if (elements >= 0.78 && shared >= 5) return { hit: "elements", score: elements, shared }
  return { hit: "", score: Math.max(visual, elements), shared }
}

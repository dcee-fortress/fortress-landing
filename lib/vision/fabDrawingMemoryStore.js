import { query, postgresAvailable } from "@/lib/postgres"
import {
  classifyMemoryHit,
  tokensFromCorrection,
  tokensFromSchedule,
  uniqueTokens,
} from "@/lib/vision/drawingVectors"

let tableReady = null

async function ensureTable() {
  if (!postgresAvailable()) return false
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS fortress_fab_drawing_memory (
        fingerprint TEXT PRIMARY KEY,
        file_name TEXT NOT NULL DEFAULT '',
        visual JSONB NOT NULL DEFAULT '[]'::jsonb,
        tokens JSONB NOT NULL DEFAULT '[]'::jsonb,
        extraction JSONB NOT NULL DEFAULT '{}'::jsonb,
        corrections TEXT NOT NULL DEFAULT '',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    )
      .then(() => true)
      .catch((error) => {
        tableReady = null
        throw error
      })
  }
  await tableReady
  return true
}

function asVector(value) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, 64)
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item))
}

function asTokens(value) {
  return uniqueTokens(Array.isArray(value) ? value : [])
}

function slimExtraction(extraction) {
  if (!extraction || typeof extraction !== "object") return null
  const keep = [
    "drawing_type",
    "drawingType",
    "building",
    "gate",
    "columns",
    "rafters",
    "purlins",
    "girts",
    "braces",
    "plates",
    "bolts",
    "other",
    "rebar",
    "storeys",
    "notes",
    "labels",
    "members",
    "reader_version",
    "bar_marks",
    "drawing_explanation",
    "steel_schedule",
    "gaFigures",
    "sketch",
    "kind_checked",
    "plates",
    "bolts",
    "missing",
    "source",
    "gemini_calls",
    // RC take-off is calculated from these. Without them every quantity is 0.
    "drawing_number",
    "bars",
    "column_schedule",
    "base_schedule",
    "columns_rc",
    "bases",
    "details",
    "base_details",
    "text_diameters",
    "rc_version",
    "other_members",
    "laps",
    "stairs",
    "levels",
    "conflicts",
    "checks",
    "unread_zones",
    "concrete",
    "formwork",
    "floor_height_m",
    "link_spacing_mm",
    "cover_mm",
  ]
  const next = {}
  for (const key of keep) {
    if (extraction[key] != null) next[key] = extraction[key]
  }
  const encoded = JSON.stringify(next)
  if (encoded.length > 350000) return null
  return next
}

function rowHit(row) {
  return {
    fingerprint: row.fingerprint,
    fileName: row.file_name || "",
    visual: asVector(row.visual),
    tokens: asTokens(row.tokens),
    extraction: row.extraction && typeof row.extraction === "object" ? row.extraction : {},
    corrections: String(row.corrections || ""),
  }
}

export async function lookupFabDrawingMemory({ fingerprint = "", visual = [], tokens = [] } = {}) {
  if (!(await ensureTable())) return { ok: false }
  const key = String(fingerprint || "").trim()
  if (key) {
    const exact = await query(
      `SELECT fingerprint, file_name, visual, tokens, extraction, corrections
       FROM fortress_fab_drawing_memory WHERE fingerprint = $1`,
      [key]
    )
    if (exact.rows[0]?.extraction && Object.keys(exact.rows[0].extraction).length) {
      return { ok: true, hit: "exact", score: 1, memory: rowHit(exact.rows[0]) }
    }
  }
  const recent = await query(
    `SELECT fingerprint, file_name, visual, tokens, extraction, corrections
     FROM fortress_fab_drawing_memory
     ORDER BY updated_at DESC
     LIMIT 400`
  )
  const queryRow = { fingerprint: key, visual: asVector(visual), tokens: asTokens(tokens) }
  let best = null
  for (const row of recent.rows) {
    const memory = rowHit(row)
    if (!memory.extraction || !Object.keys(memory.extraction).length) continue
    const scored = classifyMemoryHit(queryRow, memory)
    if (!scored.hit || scored.hit === "exact") continue
    if (!best || scored.score > best.score) best = { ...scored, memory }
  }
  if (!best) return { ok: true, hit: "", memory: null }
  return { ok: true, hit: best.hit, score: best.score, shared: best.shared, memory: best.memory }
}

export async function rememberFabDrawingMemory({
  fingerprint = "",
  fileName = "",
  visual = [],
  tokens = [],
  extraction = null,
  corrections = "",
} = {}) {
  const key = String(fingerprint || "").trim()
  if (!key) return { ok: false }
  if (!(await ensureTable())) return { ok: false }
  const slim = slimExtraction(extraction)
  const learned = uniqueTokens([
    ...asTokens(tokens),
    ...tokensFromSchedule(slim || {}),
    ...tokensFromCorrection(corrections),
  ])
  const existing = await query(
    `SELECT visual, tokens, extraction, corrections FROM fortress_fab_drawing_memory WHERE fingerprint = $1`,
    [key]
  )
  const previous = existing.rows[0]
  const nextVisual = asVector(visual).length ? asVector(visual) : asVector(previous?.visual)
  const nextTokens = uniqueTokens([...(asTokens(previous?.tokens) || []), ...learned])
  const stored = previous?.extraction && typeof previous.extraction === "object" ? previous.extraction : {}
  // Saving a template rebuilds a steel-shaped summary that cannot reproduce an RC take-off.
  const keepRcRead = slim?.source === "confirmed" && stored.source === "rc_tile_read"
  const nextExtraction = keepRcRead ? stored : slim || stored
  const nextCorrections = ""
  if (!nextExtraction || !Object.keys(nextExtraction).length) return { ok: false }
  await query(
    `INSERT INTO fortress_fab_drawing_memory
      (fingerprint, file_name, visual, tokens, extraction, corrections, updated_at)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, NOW())
     ON CONFLICT (fingerprint) DO UPDATE SET
       file_name = CASE WHEN EXCLUDED.file_name <> '' THEN EXCLUDED.file_name ELSE fortress_fab_drawing_memory.file_name END,
       visual = EXCLUDED.visual,
       tokens = EXCLUDED.tokens,
       extraction = EXCLUDED.extraction,
       corrections = EXCLUDED.corrections,
       updated_at = NOW()`,
    [key, String(fileName || "").slice(0, 180), JSON.stringify(nextVisual), JSON.stringify(nextTokens), JSON.stringify(nextExtraction), nextCorrections.slice(0, 4000)]
  )
  return { ok: true }
}

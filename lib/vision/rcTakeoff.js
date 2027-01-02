/** Fortress RC take-off. Gemini reads schedules and marks. This module does the quantities. */

export const RC_MISSING_ITEMS = ["bending schedule", "stub rebar", "cover", "laps", "bar lengths"]

/** Stated defaults, used only when the drawing gives no figure. */
export const RC_DEFAULTS = {
  baseLengthMm: 1000,
  baseWidthMm: 1000,
  baseDepthMm: 300,
  columnSideMm: 230,
  columnHeightMm: 3000,
  stairGoingMm: 3000,
  stairWidthMm: 1200,
  stairWaistMm: 175,
  columnCoverMm: 40,
  baseCoverMm: 50,
  stairCoverMm: 25,
  linkCutMm: 800,
  barCutMm: 1000,
  lapDiameters: 45,
  // Rise per unit going: 30° typical, between the usual 25° and 40° limits for stairs.
  stairPitch: 0.577,
  stairPitchMin: 0.466,
  stairPitchMax: 0.839,
  // Curtailed top bars commonly stop at about a quarter of the span.
  topBarMinSpan: 0.25,
  // Usual storey heights when a column height is not given.
  storeyMinMm: 2700,
  storeyMaxMm: 3600,
  beamLengthMm: 4000,
  beamWidthMm: 230,
  beamDepthMm: 450,
  slabLengthMm: 4000,
  slabWidthMm: 3000,
  slabDepthMm: 150,
  wallLengthMm: 3000,
  wallThicknessMm: 200,
  wallHeightMm: 3000,
}

export const RC_KINDS = {
  base: { one: "Base", many: "bases", id: "bases" },
  column: { one: "Column", many: "columns", id: "columns" },
  beam: { one: "Beam", many: "beams", id: "beams" },
  slab: { one: "Slab", many: "slabs", id: "slabs" },
  wall: { one: "Wall", many: "walls", id: "walls" },
  staircase: { one: "Staircase", many: "staircase", id: "staircase" },
}
export const OTHER_RC_KINDS = ["beam", "slab", "wall"]

const text = (value) => String(value ?? "").trim()
const num = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

const round = (value, places = 3) => {
  const factor = 10 ** places
  return Math.round((Number(value) || 0) * factor) / factor
}
const sumOf = (parts, places = 3) => round(parts.reduce((sum, part) => sum + (Number(part.lengthM) || 0), 0), places)

const sameMark = (a, b) => Boolean(a) && text(a).toUpperCase() === text(b).toUpperCase()

export function normalizeRcSize(raw = "") {
  const compact = text(raw).toUpperCase().replace(/MM/g, "").replace(/\s+/g, "")
  if (!compact) return ""
  if (/SQ\.?/.test(compact)) {
    const side = compact.match(/(\d+(?:\.\d+)?)/)
    return side ? `${side[1]}x${side[1]}` : ""
  }
  const dims = compact.match(/(\d+(?:\.\d+)?)[X×](\d+(?:\.\d+)?)(?:[X×](\d+(?:\.\d+)?))?/)
  if (!dims) return ""
  return dims[3] ? `${dims[1]}x${dims[2]}x${dims[3]}` : `${dims[1]}x${dims[2]}`
}

const planSize = (raw) => normalizeRcSize(raw).split("x").slice(0, 2).join("x")

export function rcSizesConflict(left = "", right = "") {
  const a = planSize(left)
  const b = planSize(right)
  return Boolean(a && b && a !== b)
}

function levelOf(raw = "") {
  const blob = text(raw)
  if (/upper/i.test(blob)) return "Upper"
  if (/lower/i.test(blob)) return "Lower"
  if (/\bbasement\b/i.test(blob)) return "Basement"
  const floor = blob.match(/\b(ground|first|second|third|fourth|\d(?:st|nd|rd|th))\s*(?:floor|flr|level)?\b/i)
  if (floor && /floor|flr|level|ground/i.test(floor[0])) return floor[0].replace(/\b\w/g, (c) => c.toUpperCase())
  return ""
}

export function markOf(raw = "") {
  const hit = text(raw).toUpperCase().match(/\b((?:PC|PF|CF|RC|BM|GB|RB|FB|TB|SL|RW|[BCFPSW])\d+[A-Z]?)\b/)
  if (!hit) return ""
  return hit[1].replace(/(\d)([A-Z])$/, (_, d, c) => d + c.toLowerCase())
}

function numberOf(raw) {
  const hit = String(raw ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/)
  return hit ? Number(hit[0]) : 0
}

/** Written lengths in mm. Small values such as 4.6 are metres. */
function mmOf(raw) {
  const value = numberOf(raw)
  if (value > 0 && value < 30 && !/mm/i.test(String(raw))) return Math.round(value * 1000)
  return value
}

const isStairText = (value) => /stair|flight|landing/i.test(text(value))

/** "Flight A", "Landing", "All flights" or "". */
export function flightOf(value) {
  const v = text(value)
  if (/all flights|both flights|whole stair|entire stair|flights\s+\w\s*(?:and|&|,|\+)/i.test(v)) return "All flights"
  const hit = v.match(/flight\s*[-:#]?\s*([A-Z]|\d{1,2})\b/i) || v.match(/^([A-Z]|\d)$/i)
  if (hit) return `Flight ${hit[1].toUpperCase()}`
  return /landing/i.test(v) ? "Landing" : ""
}

export function looksLikeScheduleTableRow(raw = {}, zone = "") {
  const label = [raw.type, raw.mark || raw.member].map(text).join(" | ")
  const blob = `${label} ${raw.level || ""} ${raw.level_value || ""} ${raw.height || ""} ${raw.foundation_level || ""} ${raw.toc_level || ""}`
  if (/(COLUMN|BASE)\s+[BC]\d|\d+\s*Nos|SQ\.?/i.test(label)) return false
  if (levelOf(blob)) return true
  if (mmOf(raw.height || raw.height_mm) >= 1000) return true
  if (/sfl|foundation|t\.?o\.?c/i.test(blob)) return true
  // Plain schedule rows are accepted when they come from the schedule table itself.
  return /schedule/i.test(zone) && numberOf(raw.count ?? raw.qty) > 0 && Boolean(normalizeRcSize(raw.size || ""))
}

/** Length, width and height in mm for a beam, slab or wall. */
export function otherDims(kind, { a = 0, b = 0, c = 0, height = 0, depth = 0, label = "" } = {}) {
  const named = (re) => mmOf((text(label).match(new RegExp(`(?:${re})\\s*[=:]?\\s*(\\d+(?:\\.\\d+)?)`, "i")) || [])[1])
  const [L, W, T, H] = [named("length|long|span"), named("width|wide|breadth"), named("depth|deep|thick\\w*|thk"), named("height|high")]
  if (L || W || T || H) {
    return kind === "wall" ? { length_mm: L, width_mm: T || W, height_mm: H } : { length_mm: L, width_mm: W, height_mm: T || H }
  }
  if (kind === "beam") return { length_mm: c || height, width_mm: Math.min(a, b) || a, height_mm: depth || Math.max(a, b) }
  if (kind === "wall") return { length_mm: a, width_mm: depth || c || b, height_mm: height || (c ? b : 0) }
  return { length_mm: a, width_mm: b, height_mm: c || depth || height }
}

export function normalizeScheduleRow(raw = {}, zone = "") {
  const blob = `${raw.kind || ""} ${raw.type || ""} ${raw.mark || ""} ${raw.level || ""} ${raw.member || ""}`
  if (/stair/i.test(blob)) return null
  const other = OTHER_RC_KINDS.find((k) => new RegExp(`\\b${k}`, "i").test(`${raw.kind || ""} ${raw.type || ""}`))
  const mark = markOf(raw.mark) || markOf(blob) || (other ? text(raw.mark).toUpperCase() : "")
  if (!mark) return null
  const kind =
    other ||
    (/base|footing|pad/i.test(blob) ? "base" : /column/i.test(blob) ? "column" : /^(B|F|P|PF)/i.test(mark) ? "base" : "column")
  const size = normalizeRcSize(raw.size || raw.dimensions || raw.column_size || raw.base_size || "")
  const height = mmOf(raw.height || raw.height_mm || raw.column_height)
  const depth = mmOf(raw.depth || raw.depth_mm)
  const [a = 0, b = 0, c = 0] = size ? size.split("x").map(Number) : []
  const written = text(`${raw.mark || ""} ${raw.type || ""}`).match(/[+-]\d+\.\d+(?:\s*SFL)?/i)
  const shared = {
    kind,
    mark,
    level: levelOf(blob),
    qty: numberOf(raw.count ?? raw.qty ?? raw.no_off),
    levelValue:
      text(raw.level_value || raw.foundation_level || raw.toc_level || raw.level_text) ||
      (/\d+\.\d+/.test(text(raw.level)) ? text(raw.level) : "") ||
      (written ? written[0] : ""),
    main_bars: text(raw.main_bars),
    zone: text(zone || raw.zone),
    crop: text(raw.crop),
    source: "schedule",
  }
  if (other) {
    const d = otherDims(other, { a, b, c, height, depth })
    return { ...shared, size, ...d, depth_mm: 0 }
  }
  return {
    ...shared,
    size: a && b ? `${a}x${b}` : size,
    length_mm: a,
    width_mm: b,
    depth_mm: kind === "base" ? c || depth || height : depth,
    height_mm: kind === "column" ? height || c : 0,
  }
}

export function dedupeScheduleRows(rows = []) {
  const map = new Map()
  for (const row of rows) {
    if (!row?.mark) continue
    const key = `${row.kind}|${row.mark}|${row.level}`
    const prev = map.get(key)
    if (!prev) {
      map.set(key, row)
      continue
    }
    map.set(key, {
      ...prev,
      qty: prev.qty || row.qty,
      size: prev.size || row.size,
      height_mm: prev.height_mm || row.height_mm,
      depth_mm: prev.depth_mm || row.depth_mm,
      length_mm: prev.length_mm || row.length_mm,
      width_mm: prev.width_mm || row.width_mm,
      levelValue: prev.levelValue || row.levelValue,
      main_bars: prev.main_bars || row.main_bars || "",
    })
  }
  return [...map.values()]
}

function detailSize(detail = {}) {
  if (num(detail.length_mm) && num(detail.width_mm)) return `${detail.length_mm}x${detail.width_mm}`
  return planSize(detail.size || detail.location || "")
}

const totalQty = (rows) => rows.reduce((sum, row) => sum + num(row.qty), 0)
const rowName = (row) => `${row.mark}${row.level ? ` ${row.level}` : ""}`

/** Compare schedule rows with detail titles. Either value can be chosen for the calculation. */
export function findScheduleConflicts(scheduleRows = [], details = []) {
  const conflicts = []
  const kindOf = (row) => row.kind || (num(row.depth_mm) ? "base" : "column")
  for (const mark of [...new Set(scheduleRows.map((row) => row.mark))]) {
    const matches = scheduleRows.filter((row) => row.mark === mark)
    const found = details.filter((item) => sameMark(markOf(item.mark || item.location || ""), mark))
    if (!found.length) continue
    const scheduleTotal = totalQty(matches)
    const detailTotal = totalQty(found)
    const countDiffers = scheduleTotal > 0 && detailTotal > 0 && scheduleTotal !== detailTotal
    for (const schedule of matches) {
      const detail =
        found.find((item) => num(item.qty) && num(item.qty) === num(schedule.qty)) ||
        found.find((item) => levelOf(item.location) && levelOf(item.location) === schedule.level) ||
        found[0]
      const dSize = detailSize(detail)
      const sSize = detailSize(schedule)
      const sizeDiffers = rcSizesConflict(dSize, sSize)
      const depthDiffers = kindOf(schedule) === "base" && num(detail.depth_mm) && num(schedule.depth_mm) && num(detail.depth_mm) !== num(schedule.depth_mm)
      if (!sizeDiffers && !depthDiffers && !countDiffers) continue
      const bits = []
      if (sizeDiffers) bits.push(`schedule size ${sSize}, detail size ${dSize}`)
      if (depthDiffers) bits.push(`schedule depth ${schedule.depth_mm}, detail depth ${detail.depth_mm}`)
      if (countDiffers) bits.push(`schedule count ${scheduleTotal}, detail count ${detailTotal}`)
      const own = matches.length > 1 && found.length === matches.length ? num(detail.qty) : 0
      const detailCount = !countDiffers ? 0 : matches.length === 1 ? detailTotal : own || Math.max(1, Math.round((num(schedule.qty) * detailTotal) / scheduleTotal))
      conflicts.push({
        mark,
        kind: kindOf(schedule),
        level: schedule.level || "",
        field: countDiffers && !sizeDiffers && !depthDiffers ? "count" : "size",
        detailSize: dSize,
        scheduleSize: sSize,
        detailQty: countDiffers ? detailTotal : num(detail.qty),
        scheduleQty: countDiffers ? scheduleTotal : num(schedule.qty),
        difference: bits.join("; "),
        values: {
          schedule: { size: sizeDiffers ? sSize : "", depth: depthDiffers ? num(schedule.depth_mm) : 0, count: countDiffers ? num(schedule.qty) : 0 },
          detail: { size: sizeDiffers ? dSize : "", depth: depthDiffers ? num(detail.depth_mm) : 0, count: detailCount },
        },
        message: `CONFLICT on ${rowName(schedule)}: ${bits.join("; ")}. Calculated with the schedule value.`,
      })
    }
  }
  return conflicts
}

export function crossCheckRcTotals({ columns = [], bases = [], details = [] } = {}) {
  const checks = []
  const columnTotal = totalQty(columns)
  const baseTotal = totalQty(bases)
  if (columnTotal > 0 && baseTotal > 0 && columnTotal !== baseTotal) {
    const listOf = (rows) => rows.map((r) => `${rowName(r)} (${num(r.qty)})`).join(", ")
    checks.push({
      ok: false,
      kind: "totals",
      status: "CONFLICT",
      message: `Warning: column total ${columnTotal} does not match base total ${baseTotal}. Columns: ${listOf(columns)}. Bases: ${listOf(bases)}.`,
    })
  }
  const rows = [...columns, ...bases]
  for (const mark of [...new Set(rows.map((row) => row.mark))]) {
    const scheduleTotal = totalQty(rows.filter((row) => row.mark === mark))
    const detailTotal = totalQty(details.filter((item) => sameMark(markOf(item.mark || item.location || ""), mark)))
    if (scheduleTotal > 0 && detailTotal > 0 && scheduleTotal !== detailTotal) {
      checks.push({
        ok: false,
        kind: "count",
        mark,
        message: `${mark} schedule total ${scheduleTotal} does not match detail total ${detailTotal}.`,
      })
    }
  }
  return checks
}

function sectionPair(size = "") {
  const hit = normalizeRcSize(size).match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/)
  if (!hit || !(Number(hit[1]) > 0) || !(Number(hit[2]) > 0)) return null
  return { widthMm: Number(hit[1]), depthMm: Number(hit[2]) }
}

const memberName = (kind, row) => `${kind} ${rowName(row)}`.trim()
const fullName = (m) => (m.kind === "staircase" ? rowName(m) : memberName(RC_KINDS[m.kind]?.one || "", m))

export function concreteForMembers(columns = [], bases = [], others = []) {
  const parts = []
  for (const base of bases) {
    const [l, w, d, qty] = [num(base.length_mm) / 1000, num(base.width_mm) / 1000, num(base.depth_mm) / 1000, num(base.qty)]
    if (!(l && w && d && qty)) continue
    parts.push({ id: `concrete-${base.id || `${base.mark}-${base.level || "base"}`}`, memberId: base.id, kind: "base", label: memberName("Base", base), formula: `${qty} × ${l} × ${w} × ${d}`, lengthM: round(qty * l * w * d, 3) })
  }
  for (const column of columns) {
    const section = sectionPair(column.size)
    const [h, qty] = [num(column.height_mm) / 1000, num(column.qty)]
    if (!section || !(h && qty)) continue
    const [l, w] = [section.widthMm / 1000, section.depthMm / 1000]
    parts.push({ id: `concrete-${column.id || `${column.mark}-${column.level || "column"}`}`, memberId: column.id, kind: "column", label: memberName("Column", column), formula: `${qty} × ${l} × ${w} × ${h}`, lengthM: round(qty * l * w * h, 3) })
  }
  for (const m of others) {
    const [l, w, h, qty] = [num(m.length_mm) / 1000, num(m.width_mm) / 1000, num(m.height_mm) / 1000, num(m.qty)]
    if (!(l && w && h && qty)) continue
    parts.push({ id: `concrete-${m.id || m.mark}`, memberId: m.id, kind: m.kind, label: fullName(m), formula: `${qty} × ${l} × ${w} × ${h}`, lengthM: round(qty * l * w * h, 3) })
  }
  return { volumeM3: sumOf(parts), parts, formula: parts.map((part) => part.formula).join(" + ") }
}

function formworkResult(parts) {
  return { areaM2: sumOf(parts, 2), parts, formula: parts.map((part) => part.formula).join(" + ") }
}

function formworkPart(kind, row, l, w, h) {
  const qty = num(row.qty)
  if (!(l && w && h && qty)) return null
  const perimeter = round(2 * (l + w), 3)
  return {
    id: `formwork-${row.id || `${row.mark}-${row.level || kind}`}`,
    memberId: row.id,
    label: memberName(kind, row),
    formula: `${qty} × ${perimeter} × ${h}`,
    lengthM: round(perimeter * h * qty, 2),
    note: `Perimeter = 2 × (${l} + ${w}) = ${perimeter} m`,
  }
}

export function columnFormwork(columns = []) {
  return formworkResult(
    columns
      .map((column) => {
        const s = sectionPair(column.size)
        return s && formworkPart("Column", column, s.widthMm / 1000, s.depthMm / 1000, num(column.height_mm) / 1000)
      })
      .filter(Boolean),
  )
}

/** Base formwork covers the four sides only. */
export function baseFormwork(bases = []) {
  return formworkResult(
    bases.map((base) => formworkPart("Base", base, num(base.length_mm) / 1000, num(base.width_mm) / 1000, num(base.depth_mm) / 1000)).filter(Boolean),
  )
}

const FORMWORK_BASIS = {
  base: "Formwork to base sides only = count × perimeter × depth",
  column: "Formwork to columns = count × perimeter × height",
  beam: "Formwork to beams = count × length × (soffit width + 2 × depth)",
  slab: "Formwork to slabs = count × (soffit + perimeter × depth)",
  wall: "Formwork to walls = count × 2 faces × length × height",
  staircase: "Formwork to staircase = count × (soffit + 2 edges × waist)",
}

function otherFormwork(members = []) {
  const parts = []
  for (const m of members) {
    const { count: q, lengthM: l, widthM: w, heightM: h } = m.dims
    const add = (face, formula, area) => parts.push({ id: `formwork-${m.id}-${face}`, memberId: m.id, label: `${fullName(m)} ${face}`, formula, lengthM: round(area, 2) })
    if (m.kind === "beam") {
      add("soffit", `${q} × ${l} × ${w}`, q * l * w)
      add("sides", `${q} × 2 × ${l} × ${h}`, q * 2 * l * h)
    } else if (m.kind === "slab") {
      const p = round(2 * (l + w), 3)
      add("soffit", `${q} × ${l} × ${w}`, q * l * w)
      add("edges", `${q} × ${p} × ${h}`, q * p * h)
    } else if (m.kind === "wall") {
      add("faces", `${q} × 2 × ${l} × ${h}`, q * 2 * l * h)
    } else {
      add("soffit", `${q} × ${l} × ${w}`, q * l * w)
      add("edges", `${q} × 2 × ${l} × ${h}`, q * 2 * l * h)
    }
  }
  return formworkResult(parts)
}

const conflictFor = (row, conflicts) =>
  conflicts.find((item) => sameMark(item.mark, row.mark) && (item.level || "") === (row.level || ""))

export function memberStatus({ row, conflicts = [] } = {}) {
  if (conflictFor(row, conflicts)) return "CONFLICT"
  const hasSize = Boolean(sectionPair(row.size) || (num(row.length_mm) && num(row.width_mm)))
  const hasHeight = row.kind === "base" ? num(row.depth_mm) > 0 : num(row.height_mm) > 0
  return num(row.qty) && hasSize && hasHeight ? "CALCULATED" : "ASSUMED"
}

/* ---------- Rebar ---------- */

const diaMm = (size = "") => Number(String(size).replace(/\D/g, "")) || 0
const isLink = (bar = {}) => /link|stirrup|binder/i.test(`${bar.role || ""} ${bar.mark || ""}`)
const kindOfMember = (m = {}) => m.kind || (isStairText(m.mark) ? "staircase" : /^(B|F|PF|P)\d/i.test(m.mark || "") ? "base" : "column")
const layerOf = (bar = {}) => (text(bar.role).toUpperCase().match(/^[TB][12]$/) || text(bar.mark).toUpperCase().match(/[-\s]([TB][12])$/) || [""])[0].replace(/^[-\s]/, "")
const barNumber = (bar = {}) => (text(bar.mark).match(/Y\s*\d+\s*[-–]\s*(\d+)/i) || [])[1] || ""

function lapFor(dia, laps, bar = {}) {
  const own = num(bar.lap_mm)
  if (own) return { mm: own, text: `${own}`, note: `${own} mm lap from the drawing`, assumed: false }
  if (num(laps?.mm)) return { mm: num(laps.mm), text: `${num(laps.mm)}`, note: `${num(laps.mm)} mm lap from the drawing`, assumed: false }
  const f = num(laps?.factor) || RC_DEFAULTS.lapDiameters
  const known = Boolean(num(laps?.factor))
  return { mm: f * dia, text: `${f} × ${dia}`, note: `${known ? "" : "assumed "}${f}d lap/anchorage${known ? " from the drawing" : ""}`, assumed: !known }
}

const cut = (cuttingMm, formula, proof, assumed = true) => ({ cuttingMm: Math.round(cuttingMm), assumed, formula, proof: `${proof} = ${formula} = ${Math.round(cuttingMm)} mm` })

/** A length with no source on the drawing. The total carries the midpoint and the proof shows the range. */
function rangedCut(what, lowMm, highMm, lap) {
  const [lo, hi] = [Math.round(lowMm), Math.round(highMm)]
  const mid = Math.round((lo + hi) / 2)
  const range = { minMm: Math.round(lo + lap.mm), maxMm: Math.round(hi + lap.mm) }
  const c = cut(mid + lap.mm, `${mid} + ${lap.text}`, `${what}; ASSUMED midpoint of ${lo}–${hi} mm; cut range ${range.minMm}–${range.maxMm} mm + ${lap.note}`)
  return { ...c, range }
}

/** "T" or "B" for the face of a stair bar, "" when not stated. */
function faceOf(bar = {}) {
  const layer = layerOf(bar)
  if (layer) return layer[0]
  const said = `${text(bar.face)} ${text(bar.role)} ${text(bar.mark)}`
  if (/\b(top|T)\b/i.test(said)) return "T"
  if (/\b(bottom|bot|B)\b/i.test(said)) return "B"
  return ""
}

const levelAt = (raw) => {
  if (raw === null || raw === undefined || raw === "") return null
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null
  const hit = text(raw).replace("±", "").match(/[+-]?\d+(?:\.\d+)?/)
  return hit ? Number(hit[0]) : null
}
const levelSpan = (a, b) => `${Math.max(a, b).toFixed(3)} to ${Math.min(a, b).toFixed(3)}`

/** The bar's own extent: a written or measured length, or the levels it runs between. */
function ownExtent(bar = {}) {
  if (num(bar.extent_mm)) return { mm: Math.round(num(bar.extent_mm)), note: bar.extent_source === "measured" ? "drawn bar extent measured to scale" : "drawn bar extent" }
  const [a, b] = [levelAt(bar.from_level), levelAt(bar.to_level)]
  if (a != null && b != null && a !== b) return { mm: Math.round(Math.abs(b - a) * 1000), note: `levels ${levelSpan(a, b)}` }
  return null
}

function columnCut(bar, member, dia, ctx) {
  const lap = lapFor(dia, ctx.laps, bar)
  const own = ownExtent(bar)
  const seg = own || ctx.segment
  if (seg?.range) return rangedCut(seg.note, seg.range[0], seg.range[1], lap)
  if (seg) return cut(seg.mm + lap.mm, `${seg.mm} + ${lap.text}`, `${seg.note} + ${lap.note}`, lap.assumed)
  const h = Math.round(num(member.height_mm))
  if ((member.assumed || []).some((a) => /^height/.test(a))) {
    const [lo, hi] = h === RC_DEFAULTS.columnHeightMm ? [RC_DEFAULTS.storeyMinMm, RC_DEFAULTS.storeyMaxMm] : [h, h]
    if (hi > lo) {
      const range = { minMm: lo + lap.mm, maxMm: hi + lap.mm }
      return { ...cut(h + lap.mm, `${h} + ${lap.text}`, `column height not found; ASSUMED ${h} mm; cut range ${range.minMm}–${range.maxMm} mm + ${lap.note}`), range }
    }
  }
  return cut(h + lap.mm, `${h} + ${lap.text}`, `column height, single bar group + ${lap.note}`, lap.assumed)
}

/** Slope length of one flight from its going and rise. */
function flightSlope(stair = {}) {
  const F = Math.max(1, num(stair.flightCount) || 1)
  const going = Math.round((num(stair.going_mm) || RC_DEFAULTS.stairGoingMm) / F)
  const rise = num(stair.flight_rise_mm)
  const at = (r) => Math.round(Math.hypot(going, r))
  if (rise) return { going, rise, slope: at(rise), known: true, low: at(rise), high: at(rise), note: `slope of ${going} going and ${round(rise, 1)} rise` }
  const D = RC_DEFAULTS
  return { going, rise: Math.round(going * D.stairPitch), slope: at(going * D.stairPitch), known: false, low: at(going * D.stairPitchMin), high: at(going * D.stairPitchMax), note: `slope of ${going} going at 30° pitch` }
}

/** Cut length of one main bar along a stair flight. Never shared between bar groups. */
function flightBarCut(bar, stair, laps) {
  const lap = lapFor(diaMm(bar.diameter || bar.size), laps, bar)
  const s = flightSlope(stair)
  const face = faceOf(bar)
  const name = face === "T" ? "top bar" : face === "B" ? "bottom bar" : "main bar"
  const anchor = lap.note.replace("lap/anchorage", "anchorage").replace(" mm lap", " mm anchorage")
  const asLap = { ...lap, note: anchor }
  if (face !== "B") {
    const legs = num(bar.legs) === 2 ? 2 : 1
    const times = legs === 2 ? "2 × " : ""
    const how = bar.extent_source === "measured" ? " measured to scale" : ""
    if (num(bar.extent_mm)) {
      const e = Math.round(num(bar.extent_mm))
      return cut(legs * e + lap.mm, `${times}${e} + ${lap.text}`, `${name}, drawn extent${how} + ${anchor}`, lap.assumed)
    }
    const [over, landing] = [num(bar.flight_extent_mm), num(bar.landing_extent_mm)]
    if (over || landing) {
      const sloped = Math.round((over * s.slope) / s.going)
      const parts = [sloped ? `${sloped}` : "", landing ? `${Math.round(landing)}` : ""].filter(Boolean)
      const body = parts.join(" + ")
      const where = [sloped ? `${over} mm plan over flight (${sloped} mm on slope)` : "", landing ? `${Math.round(landing)} mm over landing` : ""].filter(Boolean).join(" and ")
      return cut(legs * (sloped + Math.round(landing)) + lap.mm, `${legs === 2 && parts.length > 1 ? `2 × (${body})` : `${times}${body}`} + ${lap.text}`, `${legs === 2 ? "U-bar, two legs" : name}, drawn extent${how}: ${where} + ${anchor}`, lap.assumed || (Boolean(sloped) && !s.known))
    }
    if (face === "T") return rangedCut(`top bar, drawn extent not found; from a quarter of the ${s.slope} mm slope to the full slope`, RC_DEFAULTS.topBarMinSpan * s.low, s.high, asLap)
  }
  if (!s.known) {
    const range = { minMm: s.low + lap.mm, maxMm: s.high + lap.mm }
    return { ...cut(s.slope + lap.mm, `${s.slope} + ${lap.text}`, `${name}, ${s.note}; ASSUMED, rise not found; cut range ${range.minMm}–${range.maxMm} mm + ${anchor} into landing/support`), range }
  }
  return cut(s.slope + lap.mm, `${s.slope} + ${lap.text}`, `${name}, ${s.note} + ${anchor} into landing/support`, lap.assumed)
}

function writtenCut(bar) {
  const written = num(bar.cutting_mm)
  if (written && written !== Number(bar.spacing_mm)) return { cuttingMm: written, assumed: false, formula: `${written}`, proof: `written on the drawing, ${written} mm` }
  return null
}

export function assumedBarCutting(bar = {}, member = {}, coverMm = 0, ctx = {}) {
  const given = writtenCut(bar)
  if (given) return given
  const size = String(bar.diameter || bar.size || "").toUpperCase()
  const dia = diaMm(size)
  const kind = member.mark || member.kind ? kindOfMember(member) : ""
  const coverNote = (c) => (coverMm ? `${c} mm cover from the drawing` : `assumed ${c} mm cover`)
  if (isLink(bar)) {
    const cover = coverMm || RC_DEFAULTS.columnCoverMm
    const section =
      sectionPair(member.size || "") ||
      (kind === "staircase"
        ? { widthMm: num(member.width_mm) || RC_DEFAULTS.stairWidthMm, depthMm: num(member.waist_mm) || RC_DEFAULTS.stairWaistMm }
        : kind === "beam"
          ? { widthMm: num(member.width_mm), depthMm: num(member.height_mm) }
          : null)
    if (section && dia > 0 && section.widthMm > 2 * cover && section.depthMm > 2 * cover) {
      const cuttingMm = 2 * (section.widthMm - 2 * cover + section.depthMm - 2 * cover) + 20 * dia
      return cut(cuttingMm, `2 × ((${section.widthMm} − ${2 * cover}) + (${section.depthMm} − ${2 * cover})) + 2 × 10 × ${dia}`, `link around ${section.widthMm}x${section.depthMm} (${coverNote(cover)}, 10d hooks)`)
    }
    return { cuttingMm: RC_DEFAULTS.linkCutMm, assumed: true, formula: `${RC_DEFAULTS.linkCutMm}`, proof: `member size unknown, assumed ${RC_DEFAULTS.linkCutMm} mm` }
  }
  const across = /2$/.test(layerOf(bar))
  if (kind === "base") {
    const cover = coverMm || RC_DEFAULTS.baseCoverMm
    const span = across ? num(member.width_mm) || num(member.length_mm) : num(member.length_mm)
    if (span > 2 * cover) return cut(span - 2 * cover, `${span} − 2 × ${cover}`, `base ${across ? "width" : "length"} less cover (${coverNote(cover)})`)
  }
  if (kind === "column" && num(member.height_mm)) return columnCut(bar, member, dia, ctx)
  if (kind === "beam" && num(member.length_mm)) {
    const lap = lapFor(dia, ctx.laps)
    return cut(num(member.length_mm) + lap.mm, `${member.length_mm} + ${lap.text}`, `beam length + ${lap.note}`)
  }
  if (kind === "slab" || kind === "wall") {
    const cover = coverMm || RC_DEFAULTS.stairCoverMm
    const span = kind === "wall" ? (across ? num(member.length_mm) : num(member.height_mm)) : across ? num(member.width_mm) : num(member.length_mm)
    if (span > 2 * cover) return cut(span - 2 * cover, `${span} − 2 × ${cover}`, `${kind} span less cover (${coverNote(cover)})`)
  }
  if (kind === "staircase") {
    if (across || /distrib|transv/i.test(`${bar.role || ""} ${bar.mark || ""}`)) {
      const cover = coverMm || RC_DEFAULTS.stairCoverMm
      const w = num(member.width_mm) || RC_DEFAULTS.stairWidthMm
      return cut(w - 2 * cover, `${w} − 2 × ${cover}`, `distribution bar across the stair width less cover (${coverNote(cover)})`)
    }
    return flightBarCut(bar, member, ctx.laps)
  }
  return { cuttingMm: RC_DEFAULTS.barCutMm, assumed: true, formula: `${RC_DEFAULTS.barCutMm}`, proof: `no member length found, assumed ${RC_DEFAULTS.barCutMm} mm` }
}

const nosIn = (location) => numberOf((text(location).match(/(\d+)\s*Nos/i) || [])[1])

function membersForBar(bar = {}, members = []) {
  const location = text(bar.location || bar.member)
  const mark = markOf(location) || markOf(bar.member)
  if (isStairText(location) && !mark) return members.filter((item) => kindOfMember(item) === "staircase")
  if (!mark) {
    const named = members.filter((item) => OTHER_RC_KINDS.includes(item.kind) && (sameMark(item.mark, bar.member) || location.toUpperCase().split(/[^A-Z0-9]+/).includes(text(item.mark).toUpperCase())))
    if (named.length) return named
    const kind = OTHER_RC_KINDS.find((k) => new RegExp(`\\b${k}`, "i").test(location))
    return kind ? members.filter((item) => item.kind === kind) : []
  }
  const same = members.filter((item) => sameMark(item.mark, mark))
  const level = levelOf(location)
  if (level) {
    const hit = same.filter((item) => item.level === level)
    if (hit.length) return hit
  }
  const qtyInLocation = nosIn(location)
  if (qtyInLocation > 0) {
    const exact = same.filter((item) => Number(item.detailQty || item.originalQty || item.qty) === qtyInLocation)
    if (exact.length === 1) return exact
  }
  return same
}

export function linkCountParts(bars = [], members = []) {
  const parts = []
  const seen = new Set()
  for (const bar of bars) {
    if (!isLink(bar)) continue
    const perMember = num(bar.qty)
    if (!perMember) continue
    const location = text(bar.location || bar.member)
    const mark = markOf(location)
    const qtyInLocation = nosIn(location)
    const stair = isStairText(location) ? members.find((item) => kindOfMember(item) === "staircase") : null
    const same = members.filter((item) => sameMark(item.mark, mark))
    const member =
      stair ||
      same.find((item) => Number(item.detailQty || item.originalQty || item.qty) === qtyInLocation) ||
      (same.length === 1 ? same[0] : null)
    const memberCount = num(member?.qty) || qtyInLocation
    if (!memberCount) continue
    const total = perMember * memberCount
    const label = member ? rowName(member) : mark || "member"
    const key = `${bar.mark}|${label}`
    if (seen.has(key)) continue
    seen.add(key)
    parts.push({
      id: `${bar.mark}-${label}`,
      label: `${bar.mark} @ ${label}: ${perMember} × ${memberCount} = ${total} links`,
      diameter: bar.diameter || bar.size,
      links: total,
      lengthM: 0,
      memberMark: member?.mark || mark,
      memberLevel: member?.level || "",
      memberSize: member?.size || "",
    })
  }
  return parts
}

function assumedBarCount(bar, member = {}) {
  const spacing = num(bar.spacing_mm)
  const kind = member.mark ? kindOfMember(member) : ""
  const across = /2$/.test(layerOf(bar))
  const span = isLink(bar)
    ? kind === "beam" ? num(member.length_mm) : num(member.height_mm)
    : kind === "base" || kind === "slab"
      ? across ? num(member.length_mm) : num(member.width_mm)
      : kind === "wall"
        ? across ? num(member.height_mm) : num(member.length_mm)
        : kind === "staircase"
          ? num(member.width_mm)
          : 0
  if (spacing && span) {
    const count = Math.floor(span / spacing) + 1
    return { count, proof: `Bar count assumed as floor(${span} / ${spacing}) + 1 = ${count}.` }
  }
  return { count: 1, proof: "Bar count was not written, so 1 bar is assumed." }
}

const markKey = (bar) => text(bar.mark).toUpperCase().replace(/\s+/g, "")
const isTotal = (bar) => /total/i.test(text(bar.basis)) || /\btotal\b/i.test(text(bar.mark))

/** Storey heights between the levels that bound one column, bottom first. */
function columnStoreys(member, levels, heightMm) {
  const notes = levelNotes(levels).filter((n) => !/finished gr|natural gr|n\.?g\.?l/i.test(n.name))
  const found = notes.filter((n) => /found|footing/i.test(n.name))
  const others = notes.filter((n) => !/found|footing/i.test(n.name))
  const side = /^(Upper|Lower)$/.test(member.level || "") ? member.level : ""
  const inSide = (list, g) => list.filter((n) => g && levelOf(n.name) === g)
  const top = levelNumber(member.toc || member.levelValue)
  const spans = []
  for (const f of inSide(found, side).length ? inSide(found, side) : found) {
    const group = /^(Upper|Lower)$/.test(levelOf(f.name)) ? levelOf(f.name) : ""
    const own = inSide(others, group)
    const tops = [...others.map((n) => n.value), ...(top != null ? [top] : [])]
    for (const t of tops) {
      const mm = (t - f.value) * 1000
      // A column that crosses from one side of a split-level site to the other has no single set of storeys.
      const crosses = own.length > 0 && !own.some((n) => n.value === t) && others.some((n) => n.value === t)
      if (mm > 0 && near(heightMm, mm)) spans.push({ f: f.value, t, own: own.length ? own : others, crosses, miss: Math.abs(mm - heightMm) })
    }
  }
  const best = spans.sort((x, y) => x.miss - y.miss)[0]
  if (!best || best.crosses) return []
  const stops = [best.f, ...[...new Set(best.own.map((n) => n.value))].filter((v) => v > best.f + 0.3 && v < best.t - 0.3).sort((x, y) => x - y), best.t]
  return stops.slice(1).map((v, i) => ({ mm: Math.round((v - stops[i]) * 1000), note: `levels ${levelSpan(stops[i], v)}` }))
}

/**
 * Give each main bar group of one column elevation its own length:
 * its drawn extent, then levels, then link zones. Otherwise an assumed range.
 * Bars stacked on one leader share a group.
 */
function columnSegments(mainBars, linkBars, member, levels, laps) {
  const out = new Map()
  if (!mainBars.length) return out
  const heightMm = num(member.height_mm)
  let groups = []
  const dia = (b) => diaMm(b.diameter || b.size)
  if (mainBars.every((b) => num(b.segment))) {
    const ids = [...new Set(mainBars.map((b) => num(b.segment)))].sort((a, b) => a - b)
    groups = ids.map((id) => mainBars.filter((b) => num(b.segment) === id))
  } else {
    // Consecutive callouts of different diameters and equal counts usually share a segment.
    const sorted = [...mainBars].sort((a, b) => Number(barNumber(a)) - Number(barNumber(b)))
    for (const b of sorted) {
      const last = groups[groups.length - 1]
      if (last && last.length === 1 && dia(last[0]) !== dia(b) && num(last[0].qty) === num(b.qty)) last.push(b)
      else groups.push([b])
    }
  }
  const n = groups.length
  const drawn = member.drawnBars
  const measured = drawn && drawn.extents_mm?.length === n && Math.abs(num(drawn.drawn_height_mm) - heightMm) <= Math.max(200, heightMm * 0.05) ? drawn.extents_mm : null
  const storeys = n > 1 ? columnStoreys(member, levels, heightMm) : []
  const ordered = linkBars.every((b) => num(b.segment)) ? [...linkBars].sort((a, b) => num(a.segment) - num(b.segment)) : linkBars
  const zones = ordered.map((b) => {
    const mm = num(b.extent_mm) || num(b.qty) * num(b.spacing_mm)
    return { mm, note: num(b.extent_mm) ? "link zone" : `link zone of ${num(b.qty)} × ${num(b.spacing_mm)}` }
  })
  const zonesOk = zones.length > 0 && zones.every((z) => z.mm > 0)
  const shared = measured
    ? measured.map((mm) => ({ mm, note: "drawn bar extent measured to scale" }))
    : n > 1 && storeys.length === n
      ? storeys
      : n > 1 && zonesOk && zones.length === n
        ? zones
        : null

  const known = groups.map((g, i) => g.map(ownExtent).find(Boolean) || shared?.[i] || null)
  const pool = [...known.filter(Boolean), ...(zonesOk && zones.length > 1 ? zones : []), ...(storeys.length > 1 ? storeys : [])].map((k) => k.mm)
  groups.forEach((g, i) => {
    let seg = known[i]
    if (!seg && n > 1) {
      const lap = Math.max(...g.map((b) => lapFor(dia(b), laps, b).mm))
      const [lo, hi] = pool.length ? [Math.min(...pool), Math.max(...pool)] : [0, 0]
      seg = hi > lo
        ? { range: [lo, hi], note: "bar extent not found; between the shortest and longest segment on this column" }
        : { range: [lap < heightMm ? lap : 0, heightMm], note: "bar extent not found; between one lap length and the full column height" }
    }
    if (seg) for (const b of g) out.set(b, seg)
  })
  return out
}

/** Work out role, basis and cut length for every bar label on one staircase. */
function stairBarPlans(bars, stair, coverMm, laps) {
  const F = Math.max(1, num(stair.flightCount) || 1)
  const W = num(stair.width_mm) || RC_DEFAULTS.stairWidthMm
  const totalGoing = num(stair.going_mm) || RC_DEFAULTS.stairGoingMm
  const G = Math.round(totalGoing / F)
  const rise = num(stair.flight_rise_mm)
  const slope = rise ? Math.round(Math.hypot(G, rise)) : G
  const L = num(stair.landing_mm)
  const LW = num(stair.overall_width_mm) || W
  const cover = coverMm || RC_DEFAULTS.stairCoverMm
  const coverNote = coverMm ? `${cover} mm cover from the drawing` : `assumed ${cover} mm cover`
  const run = slope + L

  const plans = bars.map((bar) => {
    const layer = layerOf(bar)
    let flight = flightOf(bar.flight) || flightOf(bar.location)
    const qty = num(bar.qty)
    const sp = num(bar.spacing_mm)
    const spread = qty * sp
    const check = spread ? `${qty} × ${sp} = ${spread} mm` : ""
    const said = text(bar.role).toLowerCase()
    let role = "main"
    let why = ""
    // Geometry overrules a landing label that cannot fit on the landing.
    if (flight === "Landing" && spread > Math.max(L, LW) * 1.2 + sp) flight = ""
    if (isLink(bar)) role = "links"
    else if (flight === "Landing") {
      // The layer spread across the landing width runs along the landing.
      const fitsWidth = spread && Math.abs(spread - LW) <= Math.abs(spread - (L || W))
      role = spread ? (fitsWidth ? "main" : "distribution") : /2$/.test(layer) ? "distribution" : "main"
      why = check ? `${check} on a ${LW} × ${L || W} mm landing` : `${layer || "label"} on the landing`
    } else if (spread && spread > W * 1.2 + sp) {
      role = "distribution"
      why = `${check} is wider than the ${W} mm flight, so the bars are spread along the flight`
    } else if (layer && /1$/.test(layer)) {
      role = "main"
      why = `${layer} outer layer${check ? `; ${check} fits the ${W} mm width` : ""}`
    } else if (layer && spread && Math.abs(spread - LW) <= sp * 1.5 && L && LW > W && !flight) {
      flight = "Landing"
      role = "main"
      why = `${check} matches the ${LW} mm landing width`
    } else if (layer && spread && L && !flight && Math.abs(spread - L) <= sp * 1.5 && bars.some((o) => /1$/.test(layerOf(o)))) {
      // Layer 2 spread over the landing length runs across the landing.
      flight = "Landing"
      role = "distribution"
      why = `${check} matches the ${L} mm landing, so these bars run across the landing`
    } else if (layer && spread && G > W * 1.2 && Math.abs(spread - W) <= sp * 1.5) {
      role = "main"
      why = `${check} fits the ${W} mm width and not the ${G} mm going, so these bars run along the flight`
    } else if (layer || /distrib|transv/i.test(`${said} ${bar.mark}`)) {
      role = "distribution"
      why = `${layer || "label"} marks a transverse layer`
    } else why = check ? `${check} fits the ${W} mm width` : "no spacing given, treated as main bars"
    return { bar, layer, flight, qty, sp, spread, check, role, why }
  })

  // A top and bottom pair with the same bar number run the same way.
  for (const p of plans) {
    const twin = plans.find((o) => o !== p && o.role !== "links" && p.role !== "links" && barNumber(o.bar) && barNumber(o.bar) === barNumber(p.bar) && o.role !== p.role)
    if (twin && twin.spread > p.spread) p.role = twin.role
  }
  // A label that covers more than one flight's run already includes all flights.
  for (const p of plans) {
    p.flights = 1
    if (isTotal(p.bar)) p.basis = "total basis: the label gives the total, counted once"
    else if (p.flight === "All flights") p.basis = "total basis: one label covers all flights, counted once"
    else if (p.role === "distribution" && F > 1 && p.spread > run * 1.15) {
      p.flight = "All flights"
      p.basis = `total basis: ${p.check} exceeds one flight (${run} mm), so the label already covers ${F === 2 ? "both" : `all ${F}`} flights and is counted once`
    } else if (p.flight) p.basis = `per-flight basis: label belongs to ${p.flight} only`
  }
  // Unnamed labels: one label of its kind is typical for every flight; several are one per flight.
  for (const p of plans) {
    if (p.basis) continue
    if (F === 1) {
      p.basis = "per-flight basis: single flight"
      continue
    }
    const face = p.layer[0] || ""
    const peers = plans.filter((o) => o.role === p.role && (o.layer[0] || "") === face && o.flight !== "Landing" && o.flight !== "All flights")
    const distinct = new Set(peers.map((o) => markKey(o.bar))).size
    const repeats = peers.filter((o) => markKey(o.bar) === markKey(p.bar)).length
    if (repeats > 1) p.basis = `per-flight basis: label is written ${repeats} times, once per flight`
    else if (distinct === 1 && p.role !== "links") {
      p.flights = F
      p.basis = `per-flight basis: the only ${p.role} label of its layer, so it applies to each of ${F} flights`
    } else p.basis = `per-flight basis: ${distinct} separate ${p.role} labels on ${F} flights, so each covers one flight`
  }

  // Each bar group is cut on its own. The flight length is never split between groups.
  for (const p of plans) {
    const dia = diaMm(p.bar.diameter || p.bar.size)
    const lap = lapFor(dia, laps, p.bar)
    const given = writtenCut(p.bar)
    if (p.role === "links") {
      p.cut = assumedBarCutting(p.bar, stair, coverMm)
      if (!p.qty) Object.assign(p, { qty: Math.floor(W / (p.sp || 200)) + 1, guessed: true })
      continue
    }
    if (!p.qty) {
      const span = p.role === "distribution" ? (p.flight === "Landing" ? L || W : slope) : p.flight === "Landing" ? LW : W
      p.qty = p.sp ? Math.floor(span / p.sp) + 1 : 1
      p.guessed = true
      p.why += p.sp ? `; count assumed as floor(${span} / ${p.sp}) + 1 = ${p.qty}` : "; count not written, 1 assumed"
    }
    if (given) {
      p.cut = given
      continue
    }
    if (p.role === "distribution") {
      const span = p.flight === "Landing" ? LW : W
      p.cut = cut(span - 2 * cover, `${span} − 2 × ${cover}`, `distribution bar across the ${p.flight === "Landing" ? "landing" : "stair"} width less cover (${coverNote})`)
      continue
    }
    if (p.flight === "Landing") {
      const drawn = Math.round(num(p.bar.extent_mm) || num(p.bar.landing_extent_mm))
      const span = drawn || L || W
      p.cut = drawn
        ? cut(span + lap.mm, `${span} + ${lap.text}`, `${faceOf(p.bar) === "T" ? "top" : "main"} bar, drawn extent over landing + ${lap.note}`, lap.assumed)
        : cut(span + lap.mm, `${span} + ${lap.text}`, `main bar along the landing${L ? "" : " (length assumed equal to width)"} + ${lap.note}`)
      continue
    }
    p.cut = flightBarCut(p.bar, stair, laps)
  }
  return plans
}

export const EXTENT_FIELDS = ["extent_mm", "flight_extent_mm", "landing_extent_mm", "legs", "from_level", "to_level", "lap_mm", "extent_source", "face"]
const hasExtent = (b) => Boolean(num(b.extent_mm) || num(b.flight_extent_mm) || num(b.landing_extent_mm) || ownExtent(b))
const extentOf = (b) => (b ? Object.fromEntries(EXTENT_FIELDS.filter((k) => b[k] != null && b[k] !== "").map((k) => [k, b[k]])) : {})

/** One entry per full mark + flight + layer. */
export function dedupeStairBars(input, flightCount = 1) {
  const out = []
  // When a read puts most labels on the landing, its flight names are not reliable.
  const readOf = (b) => `${b.crop}|${b.focus || ""}`
  const unreliable = new Set()
  for (const r of new Set(input.map(readOf))) {
    const mine = input.filter((b) => readOf(b) === r)
    if (mine.length >= 4 && mine.filter((b) => flightOf(b.flight) === "Landing").length > mine.length / 2) unreliable.add(r)
  }
  const bars = input.map((b) => (unreliable.has(readOf(b)) ? { ...b, flight: "", repeats: input.filter((o) => readOf(o) === readOf(b) && markKey(o) === markKey(b)).length } : b))
  const byMark = new Map()
  for (const bar of bars) {
    const k = `${markKey(bar)}|${layerOf(bar)}`
    if (!byMark.has(k)) byMark.set(k, [])
    byMark.get(k).push({ ...bar, flight: flightOf(bar.flight) || flightOf(bar.location) })
  }
  for (const group of byMark.values()) {
    const named = group.filter((b) => b.flight)
    if (named.length) {
      // Trust the single read that saw the most flights for this mark.
      const reads = new Map()
      for (const b of named) {
        const r = `${b.crop}|${b.focus || ""}`
        if (!reads.has(r)) reads.set(r, new Map())
        if (!reads.get(r).has(b.flight)) reads.get(r).set(b.flight, b)
      }
      const best = [...reads.values()].sort((a, b) => b.size - a.size)[0]
      if (best.has("All flights") && best.size > 1) best.delete("All flights")
      const cutting = group.find((b) => num(b.cutting_mm))?.cutting_mm || 0
      for (const b of best.values()) {
        const donor = hasExtent(b) ? null : group.find((o) => hasExtent(o) && o.flight === b.flight) || group.find((o) => hasExtent(o) && (!o.flight || best.size === 1))
        out.push({ ...b, ...extentOf(donor), cutting_mm: num(b.cutting_mm) || cutting })
      }
      continue
    }
    const repeats = Math.min(Math.max(1, flightCount), Math.max(...group.map((b) => num(b.repeats) || 1)))
    const donors = group.filter(hasExtent)
    for (let i = 0; i < repeats; i += 1) out.push({ ...group[0], ...extentOf(donors[i] || donors[0]), repeats: 1, copies: repeats, copy: i })
  }
  return out
}

/** Rebar length = quantity × cut length, grouped by diameter. */
export function assumedRebarTotals(bars = [], members = [], _linkParts = [], coverMm = 0, laps = null, levels = {}) {
  const bySize = new Map()
  const add = ({ bar, size, where, perMember, times, cutting, basis, extra = "", memberIds = [], role = "main", kind = "", flight = "", assumed = false }) => {
    const lengthM = round((perMember * times * cutting.cuttingMm) / 1000, 3)
    const metres = (mm) => round((perMember * times * mm) / 1000, 3)
    const ranged = cutting.range ? { cutStatus: "ASSUMED", cutRangeMm: [cutting.range.minMm, cutting.range.maxMm], rangeM: [metres(cutting.range.minMm), metres(cutting.range.maxMm)] } : {}
    const formula = `${perMember} × ${times} × ${cutting.cuttingMm} / 1000`
    const crop = text(bar.crop) || "drawing"
    const note = `Source: ${crop}. Location: ${where}. Basis: ${basis}. Cut length: ${cutting.proof}.${extra ? ` ${extra}` : ""}`
    const total = bySize.get(size) || { size, lengthM: 0, bars: 0, assumed: false, proofs: [], marks: [], parts: [] }
    total.lengthM = round(total.lengthM + lengthM, 3)
    total.bars += perMember * times
    total.assumed = total.assumed || cutting.assumed || assumed
    total.proofs.push(`${bar.mark} @ ${where}: ${formula} = ${lengthM} m. ${note}`)
    total.marks.push(bar.mark)
    total.parts.push({ id: `${size}-${total.parts.length}`, label: `${bar.mark || size} @ ${where}`, formula, lengthM, note, mark: bar.mark, crop, where, basis, cutBasis: cutting.proof, cuttingMm: cutting.cuttingMm, perMember, times, memberIds, role, kind, flight, ...ranged })
    bySize.set(size, total)
  }
  const idOf = (m) => m.id || rowName(m)

  const valid = bars.filter((bar) => /^Y\d+$/.test(text(bar.diameter || bar.size).toUpperCase()))
  const entries = valid.map((bar) => ({ bar, matched: membersForBar(bar, members) }))
  const located = new Set(entries.filter((e) => e.matched.length).map((e) => markKey(e.bar)))
  // The most specific copy of a bar wins over a vaguer copy from an overlapping crop.
  entries.sort((a, b) => (a.matched.length || 99) - (b.matched.length || 99) || Number(hasExtent(b.bar)) - Number(hasExtent(a.bar)))
  const covered = new Set()
  const kept = []
  const stairBars = new Map()
  for (const e of entries) {
    const { bar, matched } = e
    if (!matched.length && located.has(markKey(bar))) continue
    if (matched.length && kindOfMember(matched[0]) === "staircase") {
      const list = stairBars.get(matched[0]) || []
      list.push(bar)
      stairBars.set(matched[0], list)
      continue
    }
    const keys = matched.length ? matched.map((m) => `${markKey(bar)}|${idOf(m)}`) : [`${markKey(bar)}|${text(bar.location || bar.member).toUpperCase()}`]
    if (keys.some((k) => covered.has(k))) continue
    keys.forEach((k) => covered.add(k))
    kept.push(e)
  }

  const segments = new Map()
  for (const m of members.filter((item) => kindOfMember(item) === "column")) {
    const mine = kept.filter((e) => e.matched.includes(m)).map((e) => e.bar)
    const map = columnSegments(mine.filter((b) => !isLink(b)), mine.filter(isLink), m, levels, laps)
    for (const [bar, seg] of map) segments.set(`${idOf(m)}|${markKey(bar)}`, seg)
  }

  for (const { bar, matched } of kept) {
    const size = text(bar.diameter || bar.size).toUpperCase()
    const link = isLink(bar)
    const total = isTotal(bar)
    // Columns of different sizes or heights get their own row, so each cut length fits its member.
    const groups = []
    for (const m of matched) {
      const sig = (x) => `${x.size}|${x.length_mm}|${x.width_mm}|${x.height_mm}|${JSON.stringify(segments.get(`${idOf(x)}|${markKey(bar)}`) || "")}`
      const g = groups.find((items) => total || sig(items[0]) === sig(m))
      if (g) g.push(m)
      else groups.push([m])
    }
    if (!groups.length) groups.push([])
    for (const g of groups) {
      const member = g[0] || {}
      const kind = g.length ? kindOfMember(member) : ""
      const layer = layerOf(bar)
      const where = `${g.length ? g.map(rowName).join(" and ") : text(bar.location || bar.member) || "drawing"}${layer ? `, ${layer}` : ""}`
      const guessed = num(bar.qty) ? null : assumedBarCount(bar, member)
      const perMember = num(bar.qty) || guessed.count
      const count = totalQty(g) || nosIn(bar.location) || 1
      const cutting = assumedBarCutting(bar, member, coverMm, { laps, segment: segments.get(`${idOf(member)}|${markKey(bar)}`) })
      add({
        bar, size, where, perMember, cutting,
        times: total ? 1 : count,
        basis: total ? "total basis, counted once" : `per ${kind || "member"} basis, ${perMember} × ${count} ${count === 1 ? kind || "member" : RC_KINDS[kind]?.many || "members"}`,
        extra: guessed?.proof || "",
        assumed: Boolean(guessed),
        memberIds: g.map(idOf),
        role: link ? "links" : "main",
        kind,
      })
    }
  }

  for (const [stair, list] of stairBars) {
    const F = num(stair.flightCount) || 1
    for (const p of stairBarPlans(dedupeStairBars(list, F), stair, coverMm, laps)) {
      const size = text(p.bar.diameter || p.bar.size).toUpperCase()
      const stairs = num(stair.qty) || 1
      const whole = isTotal(p.bar)
      const place = p.flight || (p.bar.copies > 1 ? `unnamed flight ${p.bar.copy + 1}` : "Staircase")
      add({
        bar: p.bar, size,
        where: [place, p.layer || (/^UB$/i.test(p.bar.role) ? "UB" : "")].filter(Boolean).join(", "),
        perMember: p.qty,
        times: whole ? 1 : p.flights * stairs,
        cutting: p.cut,
        basis: `${p.basis}${!whole && stairs > 1 ? `; × ${stairs} identical staircases` : ""}`,
        extra: p.why ? `Check: ${p.why}.` : "",
        assumed: Boolean(p.guessed) || p.flights > 1,
        memberIds: [idOf(stair)],
        role: p.role,
        kind: "staircase",
        flight: place,
      })
    }
  }
  for (const t of bySize.values()) {
    if (t.parts.some((p) => p.rangeM)) t.rangeM = [0, 1].map((i) => round(t.parts.reduce((s, p) => s + (p.rangeM ? p.rangeM[i] : p.lengthM), 0), 3))
  }
  return [...bySize.values()].sort((a, b) => diaMm(a.size) - diaMm(b.size))
}

/* ---------- Heights ---------- */

const levelNumber = (raw) => {
  const hit = text(raw).replace("±", "").match(/[+-]?\d+\.\d+/)
  return hit ? Number(hit[0]) : null
}
const near = (a, b) => Math.abs(a - b) <= Math.max(150, b * 0.05)

function levelNotes(levels = {}) {
  if (Array.isArray(levels?.notes) && levels.notes.length) return levels.notes
  const old = [["LOWER FOUNDATION LEVEL", levels?.lowerFoundation], ["UPPER FOUNDATION LEVEL", levels?.upperFoundation], ["LOWER COLUMN TOC LEVEL", levels?.lowerColumnToc], ["UPPER COLUMN TOC LEVEL", levels?.upperColumnToc]]
  return old.filter(([, v]) => v != null && Number.isFinite(Number(v))).map(([name, value]) => ({ name, value: Number(value) }))
}

/**
 * Check column heights against the levels on the drawing.
 * Returns conflicts (with a reconciled height) and informational checks.
 */
export function validateColumnHeights({ columns = [], bases = [], details = [], levels = {}, totalHeightMm = 0 } = {}) {
  const notes = levelNotes(levels)
  const found = notes.filter((n) => /found|footing/i.test(n.name))
  const tops = notes.filter((n) => !/found|footing|finished gr/i.test(n.name))
  const inGroup = (list, level) => list.filter((n) => level && levelOf(n.name) === level)
  const conflicts = new Map()
  const checks = []
  const heightOf = (c) => num(c.height_mm) || num(c.height_m) * 1000
  const key = (c) => `${c.mark}|${c.level || ""}`
  const overall = num(totalHeightMm) || (found.length && tops.length ? Math.round((Math.max(...tops.map((n) => n.value)) - Math.min(...found.map((n) => n.value))) * 1000) : 0)

  // Lower and Upper can name two parts of a split-level site instead of stacked storeys.
  const sideBySide = (rows) => {
    const names = rows.map((r) => r.level)
    if (names.every((n) => inGroup(found, n).length)) return true
    if (names.every((n) => /upper|lower/i.test(n)) && names.every((n) => bases.some((b) => b.level === n))) return true
    const own = details.filter((d) => sameMark(markOf(d.mark), markOf(rows[0].mark)))
    return names.every((n) => /upper|lower/i.test(n)) && own.length === rows.length && rows.every((r) => own.some((d) => num(d.qty) === num(r.qty))) && new Set(rows.map((r) => num(r.qty))).size === rows.length
  }

  const stacked = new Set()
  for (const mark of [...new Set(columns.map((c) => c.mark))]) {
    const rows = columns.filter((c) => c.mark === mark && c.level && heightOf(c))
    if (rows.length < 2) continue
    if (sideBySide(rows)) {
      checks.push({ ok: true, kind: "height", message: `${mark}: ${rows.map((r) => r.level).join(" and ")} are separate groups of columns on their own foundations, so their heights are checked one by one.` })
      continue
    }
    rows.forEach((r) => stacked.add(key(r)))
    const hs = rows.map(heightOf)
    const sum = hs.reduce((a, b) => a + b, 0)
    const rowTops = rows.map((r) => levelNumber(r.toc || r.levelValue))
    let total = overall
    if (!total && found.length && rowTops.every((v) => v != null)) total = Math.round((Math.max(...rowTops) - Math.min(...found.map((n) => n.value))) * 1000)
    const label = rows.map((r, i) => `${r.level} ${hs[i]}`).join(" + ")
    if (!total) {
      checks.push({ ok: true, kind: "height", message: `${mark}: ${label} = ${sum} mm. No levels were found to check this against.` })
      continue
    }
    if (near(sum, total)) {
      checks.push({ ok: true, kind: "height", message: `${mark}: ${label} = ${sum} mm reconciles with the ${total} mm level difference.` })
      continue
    }
    const doubled = hs.every((h) => near(h, total))
    rows.forEach((r, i) => {
      conflicts.set(key(r), {
        doubled,
        written: hs[i],
        reconciled: Math.round(doubled ? total / rows.length : (hs[i] * total) / sum),
        message: doubled
          ? `CONFLICT on ${mark}: possible double-counted height. ${rows.map((x, j) => `${x.level} ${hs[j]} mm`).join(" and ")} each equal the full ${total} mm height.`
          : `CONFLICT on ${mark}: ${label} = ${sum} mm does not reconcile with the ${total} mm level difference.`,
      })
    })
  }

  for (const c of columns) {
    const h = heightOf(c)
    if (!h || stacked.has(key(c))) continue
    const top = levelNumber(c.toc || c.levelValue)
    const groupFound = inGroup(found, c.level)
    const bottoms = (groupFound.length ? groupFound : found).map((n) => n.value)
    if (!bottoms.length) {
      const b = bases.filter((x) => !c.level || x.level === c.level).map((x) => levelNumber(x.levelValue)).filter((v) => v != null)
      bottoms.push(...new Set(b))
    }
    const groupTops = inGroup(tops, c.level)
    const candidates = top != null ? [top] : (groupTops.length ? groupTops : tops).map((n) => n.value)
    const spans = bottoms.flatMap((b) => candidates.map((t) => ({ b, t, mm: Math.round((t - b) * 1000) }))).filter((s) => s.mm > 0)
    if (!spans.length) continue
    const best = spans.sort((x, y) => Math.abs(x.mm - h) - Math.abs(y.mm - h))[0]
    const span = `${best.t.toFixed(3)} − (${best.b.toFixed(3)}) = ${best.mm} mm`
    if (near(h, best.mm)) checks.push({ ok: true, kind: "height", message: `${rowName(c)} height ${h} mm reconciles with levels ${span}.` })
    else if (top != null) {
      const alt = bottoms.flatMap((b) => (groupTops.length ? groupTops : tops).map((n) => ({ b, t: n.value, mm: Math.round((n.value - b) * 1000) }))).find((s) => near(h, s.mm))
      if (alt) checks.push({ ok: false, kind: "height", message: `Warning: ${rowName(c)} height ${h} mm reconciles with levels ${alt.t.toFixed(3)} − (${alt.b.toFixed(3)}) = ${alt.mm} mm, but the schedule level was read as ${top.toFixed(3)}.` })
      else conflicts.set(key(c), { doubled: false, written: h, reconciled: best.mm, message: `CONFLICT on ${rowName(c)}: height ${h} mm does not reconcile with levels ${span}.` })
    }
    // Without its own top level, a shorter column may simply stop at an unlabelled level.
    else if (h > best.mm) conflicts.set(key(c), { doubled: false, written: h, reconciled: best.mm, message: `CONFLICT on ${rowName(c)}: height ${h} mm does not reconcile with levels ${span}.` })
  }
  return { conflicts, checks }
}

/* ---------- Take-off ---------- */

const memberId = (kind, row, index) => `${kind}-${text(row.mark || index).toLowerCase()}-${text(row.level || "all").toLowerCase().replace(/\s+/g, "-")}`

const cropRef = (row = {}) => text(row.crop) || (row.source === "text_layer" ? "PDF text layer" : "") || (row.zone ? `crop "${row.zone}"` : row.source === "detail" ? "PDF text layer" : "")

const rollup = (rows) => (rows.some((r) => r.status === "CONFLICT") ? "CONFLICT" : rows.some((r) => r.status === "ASSUMED") ? "ASSUMED" : "CALCULATED")

const valueLabel = (v = {}) => [v.size, v.depth ? `${v.depth} deep` : "", v.count ? `${v.count} pcs` : ""].filter(Boolean).join(", ")

/** Independent check that every total equals the sum of its proof rows. */
export function validateRcSums(t) {
  const errors = []
  const check = (name, total, parts, unit, places = 3) => {
    const sum = sumOf(parts, places)
    if (Math.abs(sum - total) > 0.0005) errors.push({ message: `${name} ${total} ${unit} does not equal the sum of its rows (${sum} ${unit}).`, crop: "template" })
  }
  const members = t.members || []
  const memberParts = members.map((m) => ({ lengthM: round(m.dims.count * m.dims.lengthM * m.dims.widthM * m.dims.heightM, 3) }))
  check("Total concrete", t.concrete.volumeM3, memberParts, "m3")
  check("Total concrete", t.concrete.volumeM3, t.concrete.parts, "m3")
  for (const f of t.formworkGroups || []) check(f.label, f.areaM2, f.parts, "m2", 2)
  check("Total formwork", t.formwork.areaM2, (t.formworkGroups || []).map((f) => ({ lengthM: f.areaM2 })), "m2", 2)
  check("Total formwork", t.formwork.areaM2, t.formwork.parts, "m2", 2)
  for (const r of t.rebar || []) check(`${r.size} rebar`, r.lengthM, r.parts, "m")
  return errors
}

function stairFlights(st, bars) {
  const names = new Set([...(st.flights || []).map(flightOf), ...bars.map((b) => flightOf(b.flight))].filter((f) => /^Flight /.test(f)))
  if (names.size) return names.size
  if (num(st.flight_treads) && num(st.treads)) return Math.max(1, Math.round(st.treads / st.flight_treads))
  return num(st.flight_count) || 1
}

function computeRc(extracted = {}, edits = {}) {
  const rawColumns = Array.isArray(extracted.columns_rc) ? extracted.columns_rc : []
  const rawBases = Array.isArray(extracted.bases) ? extracted.bases : []
  const rawOthers = (Array.isArray(extracted.other_members) ? extracted.other_members : []).filter((m) => OTHER_RC_KINDS.includes(m.kind))
  const details = [...(extracted.details || []), ...(extracted.base_details || [])]
  const scheduled = [
    ...rawColumns.filter((r) => r.source === "schedule").map((r) => ({ ...r, kind: "column" })),
    ...rawBases.filter((r) => r.source === "schedule").map((r) => ({ ...r, kind: "base" })),
  ]
  const conflicts = (details.length ? findScheduleConflicts(scheduled, details) : (extracted.conflicts || []).filter((c) => c && typeof c === "object")).map((c) => ({ ...c }))
  const checks = crossCheckRcTotals({ columns: rawColumns, bases: rawBases, details })
  const heights = validateColumnHeights({ columns: rawColumns, bases: rawBases, details: extracted.details || [], levels: extracted.levels || {}, totalHeightMm: num(extracted.building_height_m) * 1000 })
  const fallbackChoice = edits._default?.choice === "detail" ? "detail" : "schedule"
  const usedIds = new Set()

  const resolve = (kind, raw, index, dims) => {
    let id = memberId(kind, raw, index)
    if (usedIds.has(id)) id = `${id}-${index}`
    usedIds.add(id)
    const edit = edits[id] || {}
    const assumed = []
    const conflict = kind === "base" || kind === "column" ? conflictFor(raw, conflicts) : null
    const chosen = edit.choice === "detail" || edit.choice === "schedule" ? edit.choice : fallbackChoice
    const alt = conflict?.values && chosen === "detail" ? conflict.values.detail : {}
    const [altL, altW] = alt.size ? alt.size.split("x").map(Number) : []
    const heightIssue = kind === "column" ? heights.conflicts.get(`${raw.mark}|${raw.level || ""}`) : null
    const heightChoice = heightIssue ? edit.heightChoice || (heightIssue.doubled ? "reconciled" : "written") : ""
    const pick = (field, found, fallback, label) => {
      const edited = num(edit[field])
      if (edited) return field === "count" ? edited : round(edited * 1000, 1)
      if (num(found)) return num(found)
      assumed.push(`${label} ${field === "count" ? fallback : `${fallback} mm`}`)
      return fallback
    }
    const count = pick("count", alt.count || raw.qty, 1, "count")
    const length = pick("lengthM", altL || dims[0], dims[3], "length")
    const width = pick("widthM", altW || dims[1], dims[4], "width")
    const height = pick("heightM", (heightChoice === "reconciled" && heightIssue.reconciled) || alt.depth || dims[2], dims[5], "height")
    const edited = ["count", "lengthM", "widthM", "heightM"].some((f) => num(edit[f]))
    if (conflict) {
      conflict.memberId = id
      conflict.chosen = chosen
      if (conflict.difference) conflict.message = `CONFLICT on ${rowName(raw)}: ${conflict.difference}. Calculated with the ${edited ? "edited" : chosen} value.`
    }
    const issue = heightIssue ? { ...heightIssue, chosen: heightChoice, message: `${heightIssue.message} Calculated with the ${num(edit.heightM) ? "edited" : heightChoice} height ${height} mm.` } : null
    return {
      ...raw,
      id,
      kind,
      qty: count,
      originalQty: num(raw.qty),
      length_mm: length,
      width_mm: width,
      depth_mm: kind === "base" ? height : 0,
      height_mm: kind === "base" ? 0 : height,
      size: kind === "column" ? `${length}x${width}` : "",
      dims: { count, lengthM: length / 1000, widthM: width / 1000, heightM: height / 1000 },
      assumed,
      conflict: conflict || null,
      heightIssue: issue,
      warnings: [],
      edited,
      crop: cropRef(raw),
      status: conflict || issue ? "CONFLICT" : assumed.length ? "ASSUMED" : "CALCULATED",
    }
  }

  const D = RC_DEFAULTS
  const bases = rawBases.map((raw, i) => resolve("base", raw, i, [raw.length_mm, raw.width_mm, raw.depth_mm, D.baseLengthMm, D.baseWidthMm, D.baseDepthMm]))
  const columns = rawColumns.map((raw, i) => {
    const s = sectionPair(raw.size)
    const height = num(raw.height_mm) || num(raw.height_m) * 1000
    const detail = details.find((d) => sameMark(markOf(d.mark), markOf(raw.mark)) && num(d.qty) === num(raw.qty))
    const own = details.filter((d) => sameMark(markOf(d.mark), markOf(raw.mark)))
    const drawnBars = raw.drawnBars || (detail || (own.length === 1 ? own[0] : null))?.drawnBars
    return resolve("column", { ...raw, detailQty: num(detail?.qty), ...(drawnBars ? { drawnBars } : {}) }, i, [s?.widthMm, s?.depthMm, height, D.columnSideMm, D.columnSideMm, num(extracted.floor_height_m) * 1000 || D.columnHeightMm])
  })
  const fallbacks = { beam: [D.beamLengthMm, D.beamWidthMm, D.beamDepthMm], slab: [D.slabLengthMm, D.slabWidthMm, D.slabDepthMm], wall: [D.wallLengthMm, D.wallThicknessMm, D.wallHeightMm] }
  const others = rawOthers.map((raw, i) => resolve(raw.kind, raw, i, [raw.length_mm, raw.width_mm, raw.height_mm, ...fallbacks[raw.kind]]))
  const st = extracted.stairs || {}
  const bars = [...(Array.isArray(extracted.bars) && extracted.bars.length ? extracted.bars : extracted.bar_marks || [])].map((bar) => ({
    ...bar,
    diameter: text(bar.diameter || bar.size).toUpperCase(),
    location: text(bar.location || bar.storey),
    crop: cropRef(bar),
  }))
  const stairBars = bars.filter((bar) => isStairText(bar.location) && !markOf(bar.location))
  const hasStair = num(st.count) || st.flights?.length || num(st.treads) || num(st.waist_mm) || stairBars.length
  const going = num(st.going_mm) || num(st.treads) * num(st.tread_mm)
  const flightCount = stairFlights(st, stairBars)
  const flightRisers = num(st.flight_risers) || num(st.risers) / flightCount
  const stairs = hasStair
    ? [resolve("staircase", { mark: "Staircase", level: "", qty: st.count, crop: st.crop, source: "detail" }, 0, [going, st.width_mm, st.waist_mm, D.stairGoingMm, D.stairWidthMm, D.stairWaistMm])].map((s) => ({
        ...s,
        going_mm: s.length_mm,
        waist_mm: s.height_mm,
        flightCount,
        flight_rise_mm: num(st.flight_rise_mm) || flightRisers * num(st.riser_mm) || num(st.rise_mm) / flightCount,
        landing_mm: num(st.landing_mm),
        overall_width_mm: num(st.overall_width_mm),
      }))
    : []

  for (const dia of extracted.text_diameters || []) {
    if (!bars.some((bar) => bar.diameter === dia)) bars.push({ mark: dia, diameter: dia, qty: 0, location: "drawing", crop: "PDF text layer" })
  }

  const members = [...bases, ...columns, ...others, ...stairs]
  const concrete = concreteForMembers(columns, bases, [...others, ...stairs])
  const formworkGroups = []
  for (const kind of Object.keys(RC_KINDS)) {
    const group = members.filter((m) => m.kind === kind)
    if (!group.length) continue
    const f = kind === "base" ? baseFormwork(group) : kind === "column" ? columnFormwork(group) : otherFormwork(group)
    formworkGroups.push({ ...f, kind, id: `formwork-${RC_KINDS[kind].id}`, label: `Formwork to ${RC_KINDS[kind].many}`, basis: FORMWORK_BASIS[kind], status: rollup(group) })
  }
  const formwork = {
    areaM2: sumOf(formworkGroups.map((f) => ({ lengthM: f.areaM2 })), 2),
    parts: formworkGroups.map((f) => ({ id: `total-${f.id}`, label: f.label, formula: `${f.areaM2}`, lengthM: f.areaM2, note: f.basis })),
    formula: formworkGroups.map((f) => f.areaM2).join(" + "),
    status: rollup(formworkGroups),
  }
  const concreteGroups = Object.keys(RC_KINDS)
    .map((kind) => ({ kind, label: `Concrete to ${RC_KINDS[kind].many}`, volumeM3: sumOf(concrete.parts.filter((p) => p.kind === kind)) }))
    .filter((g) => g.volumeM3 > 0)
  const concreteStatus = rollup(members)
  const rebar = assumedRebarTotals(bars, members, [], num(extracted.cover_mm), extracted.laps || null, extracted.levels || {})

  // Every member needs main reinforcement, or it is flagged.
  const reinforced = new Set(rebar.flatMap((r) => r.parts).filter((p) => p.role === "main").flatMap((p) => p.memberIds))
  const missingRebar = []
  for (const kind of ["column", "base", "beam", "slab", "staircase", "wall"]) {
    const lacking = members.filter((m) => m.kind === kind && !reinforced.has(m.id))
    if (!lacking.length) continue
    const title = `${RC_KINDS[kind].one} main bars not found`
    for (const m of lacking) {
      m.warnings.push(`${title} for ${rowName(m)}.`)
      m.status = "CONFLICT"
    }
    missingRebar.push({ ok: false, kind: "rebar", memberKind: kind, status: "CONFLICT", title, members: lacking.map(rowName), message: `CONFLICT: ${title} (${lacking.map(rowName).join(", ")}).` })
  }

  const memberCount = totalQty(members)
  const errors = []
  const crops = [...new Set(members.map((m) => m.crop).filter(Boolean))].join(", ") || (extracted.unread_zones || []).join(", ") || "all crops"
  if (memberCount > 0 && !(concrete.volumeM3 > 0)) errors.push({ message: `${memberCount} members were found but concrete is 0.`, crop: crops })
  if (memberCount > 0 && !(formwork.areaM2 > 0)) errors.push({ message: `${memberCount} members were found but formwork is 0.`, crop: crops })
  for (const m of members) {
    if (m.qty > 0 && !(m.dims.lengthM * m.dims.widthM * m.dims.heightM > 0)) errors.push({ message: `${rowName(m)} has a count but no quantity.`, crop: m.crop || crops })
  }
  for (const r of rebar) {
    if (r.bars > 0 && !(r.lengthM > 0)) errors.push({ message: `${r.size} bars were found but the length is 0.`, crop: crops })
  }
  for (const dia of extracted.text_diameters || []) {
    if (!rebar.some((r) => r.size === dia)) errors.push({ message: `${dia} is in the drawing text but missing from the rebar template.`, crop: "PDF text layer" })
  }
  if (!members.length && !rebar.length) errors.push({ message: "No bases, columns, stairs or rebar could be extracted.", crop: crops })

  const groupOf = (kind) => formworkGroups.find((f) => f.kind === kind) || { ...formworkResult([]), status: "CALCULATED" }
  const result = {
    bases,
    columns,
    others,
    stairs,
    members,
    baseCount: totalQty(bases),
    columnCount: totalQty(columns),
    concrete: { ...concrete, groups: concreteGroups, status: concreteStatus },
    formwork,
    formworkGroups,
    baseFormwork: groupOf("base"),
    columnFormwork: groupOf("column"),
    rebar: rebar.map((r) => ({ ...r, status: r.assumed ? "ASSUMED" : "CALCULATED" })),
    conflicts,
    heightConflicts: columns.filter((c) => c.heightIssue).map((c) => ({ memberId: c.id, ...c.heightIssue })),
    missingRebar,
    checks: [...missingRebar, ...checks, ...heights.checks],
    defaultChoice: fallbackChoice,
    errors,
  }
  result.errors.push(...validateRcSums(result))
  return result
}

function impactOn(t, id) {
  const of = (parts) => parts.filter((p) => p.memberId === id)
  const links = t.rebar.flatMap((r) => r.parts).filter((p) => p.role === "links" && p.memberIds.includes(id))
  const bars = t.rebar.flatMap((r) => r.parts).filter((p) => p.memberIds.includes(id))
  const share = (p) => p.lengthM / p.memberIds.length
  return {
    concreteM3: sumOf(of(t.concrete.parts)),
    formworkM2: sumOf(of(t.formworkGroups.flatMap((f) => f.parts)), 2),
    linkCutMm: links[0]?.cuttingMm || 0,
    linkM: round(links.reduce((s, p) => s + share(p), 0), 2),
    rebarM: round(bars.reduce((s, p) => s + share(p), 0), 2),
  }
}

const impactText = (i) => `${i.concreteM3} m3 concrete, ${i.formworkM2} m2 formwork${i.linkCutMm ? `, link cut ${i.linkCutMm} mm (${i.linkM} m of links)` : ""}`

/**
 * The full RC take-off. `edits` holds user changes per member id:
 * { count, lengthM, widthM, heightM, choice, heightChoice }, and `_default.choice`.
 */
export function calculateRcTakeoff(extracted = {}, edits = {}) {
  const t = computeRc(extracted, edits)
  const disputed = t.members.filter((m) => m.conflict?.values || m.heightIssue)
  if (!disputed.length) return t
  const variant = (field, value, clear) => {
    const next = { ...edits }
    for (const m of disputed) {
      const e = { ...(edits[m.id] || {}), [field]: value }
      for (const f of clear) delete e[f]
      next[m.id] = e
    }
    return computeRc(extracted, next)
  }
  if (disputed.some((m) => m.conflict?.values)) {
    const runs = { schedule: variant("choice", "schedule", ["count", "lengthM", "widthM"]), detail: variant("choice", "detail", ["count", "lengthM", "widthM"]) }
    for (const c of t.conflicts) {
      if (!c.values || !c.memberId) continue
      c.options = ["schedule", "detail"].map((v) => ({ field: "choice", value: v, label: `${v === "schedule" ? "Schedule" : "Detail"} ${valueLabel(c.values[v])}`, selected: c.chosen === v, ...impactOn(runs[v], c.memberId) }))
      c.message += ` ${c.options.map((o) => `${o.label}: ${impactText(o)}.`).join(" ")}`
    }
  }
  if (t.heightConflicts.length) {
    const runs = { written: variant("heightChoice", "written", ["heightM"]), reconciled: variant("heightChoice", "reconciled", ["heightM"]) }
    for (const c of t.columns.filter((m) => m.heightIssue)) {
      const h = c.heightIssue
      h.options = ["written", "reconciled"].map((v) => ({ field: "heightChoice", value: v, label: `${v === "written" ? "Written" : "Reconciled"} ${h[v]} mm`, selected: h.chosen === v, ...impactOn(runs[v], c.id) }))
      h.message += ` ${h.options.map((o) => `${o.label}: ${impactText(o)}.`).join(" ")}`
      Object.assign(t.heightConflicts.find((x) => x.memberId === c.id), h)
    }
  }
  return t
}

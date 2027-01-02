/** Merge tiled RC crop reads. Deduplicate by full bar mark, location and member, never by diameter alone. */

import { parseBarMark, parseStairNotes, splitBarCallouts, RC_UNREADABLE_SCHEDULE } from "./rcDrawingText.js"
import { RC_ZONES, tileAt, tileGrid, textForTile, zoneForText } from "./pdfTileGrid.js"
import {
  EXTENT_FIELDS,
  OTHER_RC_KINDS,
  RC_MISSING_ITEMS,
  crossCheckRcTotals,
  dedupeScheduleRows,
  findScheduleConflicts,
  flightOf,
  looksLikeScheduleTableRow,
  markOf,
  normalizeRcSize,
  normalizeScheduleRow,
  otherDims,
} from "./rcTakeoff.js"

export { flightOf }

/** Bumped when the reader starts extracting something older saved reads lack. */
export const RC_READ_VERSION = 3

const extentMm = (value) => {
  let v = numberIn(value)
  if (v > 0 && v < 20) v = Math.round(v * 1000)
  return v >= 100 && v <= 18000 ? v : 0
}
const levelIn = (value) => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  const hit = text(value).replace("±", "").match(/^[+-]?\d+(?:\.\d+)?/)
  return hit ? Number(hit[0]) : null
}

/** Where one bar group starts and stops, when the drawing shows it. */
function extentFields(raw, stair) {
  const out = {}
  const set = (key, value) => {
    if (value) out[key] = value
  }
  set("extent_mm", extentMm(raw.extent_mm ?? raw.extent))
  set("lap_mm", extentMm(raw.lap_mm ?? raw.lap))
  if (stair) {
    set("flight_extent_mm", extentMm(raw.flight_extent_mm ?? raw.flight_extent))
    set("landing_extent_mm", extentMm(raw.landing_extent_mm ?? raw.landing_extent))
    if (Number(raw.legs) === 2) out.legs = 2
    if (/^(top|bottom)$/i.test(text(raw.face))) out.face = text(raw.face).toLowerCase()
  } else {
    const [a, b] = [levelIn(raw.from_level), levelIn(raw.to_level)]
    if (a != null && b != null && a !== b) Object.assign(out, { from_level: a, to_level: b })
  }
  if (raw.extent_source === "measured" && Object.keys(out).length) out.extent_source = "measured"
  return out
}

const text = (value) => String(value ?? "").trim()
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : [])
const numberIn = (value) => Number((String(value ?? "").match(/\d+(?:\.\d+)?/) || [0])[0]) || 0
const isStair = (value) => /stair|flight|landing/i.test(text(value))
const isLinkBar = (bar) => /link|stirrup|binder/i.test(`${bar.role || ""} ${bar.mark || ""}`)
const otherKind = (value) => OTHER_RC_KINDS.find((k) => new RegExp(`\\b${k}`, "i").test(text(value))) || ""

/** Map "left", "right", "upper", "lower" to flight names from where the names sit on the plan. */
function flightAreas(textParse = {}) {
  const spots = (textParse.stairs?.flight_spots || []).filter((s) => flightOf(s.name))
  const map = { landing: "Landing", both: "All flights" }
  if (spots.length !== 2) return map
  const [a, b] = spots
  const sideways = Math.abs(a.x - b.x) >= Math.abs(a.y - b.y)
  const [first, second] = (sideways ? a.x < b.x : a.y < b.y) ? [a, b] : [b, a]
  map[sideways ? "left" : "upper"] = flightOf(first.name)
  map[sideways ? "right" : "lower"] = flightOf(second.name)
  return map
}

/** One canonical place for a bar or member, so differently worded copies match. */
function placeOf(location, member = "") {
  const mark = markOf(location) || markOf(member)
  if (mark) return mark.toUpperCase()
  if (isStair(location) || isStair(member)) return "STAIRCASE"
  return ""
}

const qualifierOf = (location) => {
  const value = text(location)
  return (value.match(/(\d+)\s*Nos/i) || [])[1] || (value.match(/upper|lower/i) || [""])[0].toUpperCase()
}

const markKey = (bar) => text(bar.mark).toUpperCase().replace(/\s+/g, "")

const barKey = (bar = {}) => {
  const place = placeOf(bar.location, bar.member)
  const where = place ? qualifierOf(bar.location) : text(bar.location).toUpperCase()
  return `${markKey(bar)}|${where}|${place || text(bar.member).toUpperCase()}`
}

export function normalizeCropBar(raw = {}, zone = "", crop = "") {
  const mark = text(raw.full_mark || raw.mark || raw.bar_mark)
  const parsed = parseBarMark(mark)
  const diameter = text(raw.diameter || raw.size || parsed?.diameter).toUpperCase().replace(/\s+/g, "").replace(/^Y?(\d+)(MM)?$/, "Y$1")
  if (!mark && !diameter) return null
  const spacing = parsed?.spacing_mm || numberIn(raw.spacing || raw.spacing_mm)
  let cutting = numberIn(raw.length ?? raw.cutting_mm)
  if (cutting > 0 && cutting < 20) cutting = Math.round(cutting * 1000)
  const location = text(raw.location || raw.member || zone)
  const stair = placeOf(location, raw.member) === "STAIRCASE"
  const bar = {
    mark: mark || `${parsed?.qty || ""}${diameter}`.trim(),
    diameter: /^Y\d{1,2}$/.test(diameter) ? diameter : parsed?.diameter || "",
    spacing_mm: spacing,
    qty: parsed?.qty || numberIn(raw.quantity ?? raw.qty ?? raw.count),
    cutting_mm: cutting >= 100 && cutting <= 18000 && cutting !== spacing ? cutting : 0,
    role: parsed?.role || text(raw.role) || (/link|stirrup|binder/i.test(mark) ? "LINKS" : ""),
    location,
    member: text(raw.member) || markOf(location) || (isStair(location) ? "Staircase" : ""),
    zone: text(zone),
    crop: text(crop || raw.crop),
    source: text(raw.source) || "crop",
  }
  if (stair) bar.flight = flightOf(raw.flight) || flightOf(location)
  if (/total/i.test(text(raw.basis)) || /\btotal\b/i.test(mark)) bar.basis = "total"
  if (numberIn(raw.segment)) bar.segment = numberIn(raw.segment)
  Object.assign(bar, extentFields(raw, stair))
  if (raw.focus) bar.focus = raw.focus
  return bar
}

const barsFrom = (raw, zone, crop) => {
  const parts = splitBarCallouts(text(raw.full_mark || raw.mark || raw.bar_mark))
  if (parts.length < 2) return [normalizeCropBar(raw, zone, crop)].filter(Boolean)
  return parts.map((p) => normalizeCropBar({ ...raw, full_mark: p, diameter: "", size: "", quantity: null, spacing: null }, zone, crop)).filter(Boolean)
}

export function normalizeCropMember(raw = {}, zone = "", crop = "") {
  const label = `${text(raw.type || raw.kind)} ${text(raw.mark)}`
  const kind = /stair/i.test(label) ? "staircase" : otherKind(raw.type || raw.kind) || (/base|footing|pad/i.test(label) ? "base" : /column/i.test(label) ? "column" : "")
  if (!kind) return null
  let mark = markOf(raw.mark) || markOf(raw.location)
  if (OTHER_RC_KINDS.includes(kind)) {
    if (/elsewhere|refer|see /i.test(`${label} ${raw.location || ""} ${raw.dimensions || ""}`)) return null
    mark = mark || text(raw.mark).toUpperCase()
  }
  const dims = typeof raw.dimensions === "object" && raw.dimensions
    ? Object.entries(raw.dimensions).map(([k, v]) => (OTHER_RC_KINDS.includes(kind) ? `${k} ${v}` : v)).join(OTHER_RC_KINDS.includes(kind) ? ", " : "x")
    : text(raw.dimensions)
  const qty = numberIn(raw.count ?? raw.qty) || numberIn((`${raw.mark} ${raw.location}`.match(/(\d+)\s*Nos/i) || [])[1])
  return { kind, mark: kind === "staircase" ? "Staircase" : mark, title: text(raw.mark), dimensions: dims, qty, location: text(raw.location), zone: text(zone), crop }
}

function dedupeMembers(members) {
  const map = new Map()
  for (const m of members) {
    if (!m.mark) continue
    const key = `${m.kind}|${m.mark.toUpperCase()}|${qualifierOf(`${m.title} ${m.location}`) || m.qty}`
    const prev = map.get(key)
    if (!prev) map.set(key, m)
    else map.set(key, { ...prev, qty: prev.qty || m.qty, dimensions: prev.dimensions || m.dimensions })
  }
  return [...map.values()]
}

export function cropZone(crop = {}) {
  const named = text(crop.zone).toLowerCase()
  const hint = text(crop.zoneHint).toLowerCase()
  if (hint === "schedules" || /schedule/.test(named)) return "schedules"
  if (named === "title block" && hint) return hint
  if (RC_ZONES.includes(named)) return named
  return hint || named || "details"
}

export function cropLabel(index, zone) {
  const n = Number(index)
  return Number.isInteger(n) && index !== null && index !== "" && index !== undefined ? `Crop ${n + 1} of 6 (${zone})` : `Crop (${zone})`
}

export function unreadItems(crop = {}) {
  const value = crop.unreadable ?? crop.unreadable_text
  if (Array.isArray(value)) return value.map((item) => text(typeof item === "object" ? JSON.stringify(item) : item)).filter(Boolean)
  return value ? [typeof value === "string" ? value : "whole crop"] : []
}

export function scheduleRowsFromCrop(crop = {}, textDetails = []) {
  const zone = cropZone(crop)
  const crop_ = cropLabel(crop.tileIndex, zone)
  const rows = list(crop.schedules)
    .filter((raw) => looksLikeScheduleTableRow(raw, zone))
    .map((raw) => ({ raw, row: normalizeScheduleRow({ ...raw, crop: crop_ }, zone) }))
    .filter(({ row }) => row)
  const titles = [...list(crop.members).map((m) => normalizeCropMember(m)).filter(Boolean), ...textDetails.map((d) => ({ mark: markOf(d.mark), qty: d.qty }))]
  // Plain rows that only repeat the detail titles are not a schedule table.
  const echoes = (kind) => {
    const group = rows.filter(({ row }) => row.kind === kind)
    return (
      crop.zoneHint !== "schedules" &&
      group.length > 0 &&
      group.every(({ raw, row }) => !looksLikeScheduleTableRow(raw) && titles.some((m) => m.mark === row.mark && m.qty === row.qty))
    )
  }
  const dropped = new Set(["base", "column"].filter(echoes))
  return rows.map(({ row }) => row).filter((row) => !dropped.has(row.kind))
}

const copyExtents = (to, from) => {
  if (!to || EXTENT_FIELDS.some((k) => k !== "lap_mm" && k !== "face" && to[k] != null)) return
  for (const k of EXTENT_FIELDS) if (from[k] != null && to[k] == null) to[k] = from[k]
}

/** `measured` holds bar extents scaled from the PDF lines: { columns: { title: {...} }, stairs: [bar] }. */
export function mergeRcCropReads({ textParse = {}, crops = [], page = null, measured = null } = {}) {
  const tiles = page?.width ? tileGrid(page.width, page.height) : []
  const zoneByIndex = new Map(crops.map((crop) => [Number(crop.tileIndex), cropZone(crop)]))
  const textCrop = (item) => {
    const tile = tiles.length && item.x != null ? tileAt(item.x, item.y, tiles) : null
    if (!tile) return "PDF text layer"
    return `${cropLabel(tile.index, zoneByIndex.get(tile.index) || zoneForText(textForTile(page.items, tile)) || "details")}, PDF text`
  }

  const bars = []
  const seen = new Map()
  const addBar = (bar) => {
    if (!bar?.diameter) return
    const place = placeOf(bar.location, bar.member)
    if (place === "STAIRCASE") {
      // Stair bars are deduplicated together, by mark + flight + layer, in the calculator.
      bars.push(bar)
      return
    }
    const key = barKey(bar)
    if (seen.has(key)) {
      const prev = seen.get(key)
      if (!prev.cutting_mm && bar.cutting_mm) prev.cutting_mm = bar.cutting_mm
      if (!prev.segment && bar.segment) prev.segment = bar.segment
      copyExtents(prev, bar)
      return
    }
    if (bar.source !== "text_layer") {
      const mark = markKey(bar)
      // When the text layer holds this member's bars of the same kind, trust the text layer.
      const kindKey = (b) => `${b.diameter}|${isLinkBar(b) ? "LINKS" : b.role}`
      if (place && bars.some((o) => o.source === "text_layer" && placeOf(o.location, o.member) === place && kindKey(o) === kindKey(bar))) {
        copyExtents(bars.find((o) => markKey(o) === mark && placeOf(o.location, o.member) === place), bar)
        return
      }
      // The text layer is exact. A vaguer crop copy of the same mark is the same bar.
      const covered = bars.some(
        (other) =>
          markKey(other) === mark &&
          (!place || (placeOf(other.location, other.member) === place && (!qualifierOf(bar.location) || !qualifierOf(other.location)))),
      )
      if (covered) return
    }
    seen.set(key, bar)
    bars.push(bar)
  }
  for (const bar of textParse.bars || []) addBar(normalizeCropBar(bar, bar.location, textCrop(bar)))

  const areas = flightAreas(textParse)
  const schedules = []
  const rawMembers = []
  const cropBars = []
  const unread = []
  let geminiCalls = 0
  for (const crop of crops) {
    geminiCalls += Number(crop?.gemini_calls) || 0
    const zone = cropZone(crop)
    const ref = cropLabel(crop.tileIndex, zone)
    const confidence = Number(crop?.confidence)
    const items = unreadItems(crop)
    if (items.length) unread.push(`${ref}: ${items.join(", ")}`)
    else if (Number.isFinite(confidence) && confidence > 0 && confidence < 0.45) unread.push(`${ref}: low confidence`)
    for (const schedule of list(crop?.schedules)) schedules.push({ ...schedule, zone })
    for (const member of list(crop?.members || crop?.concrete_members)) {
      const m = normalizeCropMember(member, zone, ref)
      if (m) rawMembers.push(m)
    }
    const here = list(crop?.bars).flatMap((raw) => barsFrom({ ...raw, flight: raw.flight || areas[text(raw.area).toLowerCase()] || "" }, zone, ref))
    // The same stair label written twice in one read is two groups.
    for (const bar of here) {
      if (placeOf(bar.location, bar.member) === "STAIRCASE" && !bar.flight) {
        bar.repeats = here.filter((o) => markKey(o) === markKey(bar) && o.focus === bar.focus && placeOf(o.location, o.member) === "STAIRCASE").length
      }
      cropBars.push(bar)
    }
  }
  // A focused read of a column replaces the general read of that column's main bars.
  const focusedColumns = new Set(cropBars.filter((b) => b.focus === "columns" && !isLinkBar(b)).map((b) => placeOf(b.location, b.member)).filter(Boolean))
  for (const bar of cropBars) {
    if (!bar.focus && !isLinkBar(bar) && focusedColumns.has(placeOf(bar.location, bar.member))) continue
    if (bar.focus === "columns" && isLinkBar(bar)) continue
    addBar(bar)
  }
  // Measured stair extents only annotate bars that were read.
  for (const raw of list(measured?.stairs)) {
    const flight = areas[text(raw.area)] || ""
    const probe = normalizeCropBar({ ...raw, flight, location: "Staircase", extent_source: "measured" })
    if (!probe) continue
    const same = bars.filter((b) => placeOf(b.location, b.member) === "STAIRCASE" && markKey(b) === markKey(probe))
    if (!same.length) continue
    const target = same.find((b) => b.flight === flight && b.focus) || same.find((b) => b.flight === flight)
    if (target) copyExtents(target, probe)
    else bars.push({ ...probe, crop: same[0].crop, zone: same[0].zone, focus: "measured" })
  }
  const members = dedupeMembers(rawMembers)

  const textDetails = [...(textParse.columns || []), ...(textParse.bases || [])]
  let scheduleRows = dedupeScheduleRows(crops.flatMap((crop) => scheduleRowsFromCrop(crop, textDetails)))
  for (const [index, zone] of zoneByIndex) {
    if (zone === "schedules" && !scheduleRows.some((r) => r.crop === cropLabel(index, zone))) {
      const better = text(crops.find((c) => Number(c.tileIndex) === index)?.zoneHint) || "details"
      zoneByIndex.set(index, better)
      for (const item of [...bars, ...rawMembers]) if (item.crop) item.crop = item.crop.replace(cropLabel(index, zone), cropLabel(index, better))
    }
  }
  // An unlevelled copy of a mark that the table splits by level is a stray.
  scheduleRows = scheduleRows.filter((row) => row.level || !scheduleRows.some((o) => o.kind === row.kind && o.mark === row.mark && o.level))
  const columnSchedule = scheduleRows.filter((row) => row.kind === "column")
  const baseSchedule = scheduleRows.filter((row) => row.kind === "base")
  for (const row of scheduleRows) {
    if (!row.main_bars) continue
    if (bars.some((b) => !isLinkBar(b) && placeOf(b.location, b.member) === row.mark.toUpperCase() && b.source !== "schedule")) continue
    for (const bar of barsFrom({ full_mark: row.main_bars, location: `${row.mark} ${row.level}`.trim(), role: "main", source: "schedule" }, row.zone, row.crop)) {
      if (!markOf(row.mark)) bar.member = row.mark
      addBar(bar)
    }
  }

  const details = (textParse.columns || []).map((c) => ({ ...c, crop: textCrop(c), ...(measured?.columns?.[c.location] ? { drawnBars: measured.columns[c.location] } : {}) }))
  const baseDetails = (textParse.bases || []).map((b) => ({ ...b, crop: textCrop(b) }))
  const known = new Set([...details, ...baseDetails].map((d) => markOf(d.mark)))
  for (const m of members) {
    if ((m.kind !== "base" && m.kind !== "column") || known.has(m.mark)) continue
    const size = normalizeRcSize(m.dimensions) || normalizeRcSize(m.title)
    if (!size && !m.qty) continue
    const location = `${m.kind.toUpperCase()} ${m.mark}${size ? ` (${size})` : ""}${m.qty ? ` ${m.qty} Nos.` : ""}${/upper|lower/i.test(m.location) ? ` ${m.location}` : ""}`
    if (m.kind === "column") details.push({ mark: m.mark, size, qty: m.qty, location, crop: m.crop, fromCrop: true })
    else {
      const [length_mm = 0, width_mm = 0, depth_mm = 0] = size ? size.split("x").map(Number) : []
      baseDetails.push({ mark: m.mark, length_mm, width_mm, depth_mm, qty: m.qty, location, crop: m.crop, fromCrop: true })
    }
  }
  // Crop members that merely repeat a schedule row are not independent details.
  const repeatsSchedule = (d, rows) => d.fromCrop && rows.some((r) => r.mark === d.mark && r.qty === d.qty)
  const checkDetails = details.filter((d) => !repeatsSchedule(d, columnSchedule))
  const checkBases = baseDetails.filter((d) => !repeatsSchedule(d, baseSchedule))

  const conflicts = findScheduleConflicts([...columnSchedule, ...baseSchedule], [...checkDetails, ...checkBases])
  const checks = crossCheckRcTotals({ columns: columnSchedule, bases: baseSchedule, details: [...checkDetails, ...checkBases] })

  const otherMembers = []
  for (const kind of OTHER_RC_KINDS) {
    const scheduled = scheduleRows.filter((r) => r.kind === kind)
    if (scheduled.length) {
      otherMembers.push(...scheduled.map((r) => ({ kind, mark: r.mark, level: r.level, qty: r.qty, length_mm: r.length_mm, width_mm: r.width_mm, height_mm: r.height_mm, source: "schedule", crop: r.crop })))
      continue
    }
    const found = [...(textParse.others || []).filter((o) => o.kind === kind).map((o) => ({ ...o, mark: markOf(o.mark) || o.mark, crop: textCrop(o) })), ...members.filter((m) => m.kind === kind)]
    for (const o of found) {
      if (otherMembers.some((x) => x.kind === kind && x.mark === o.mark)) continue
      const size = normalizeRcSize(o.dimensions)
      const [a = 0, b = 0, c = 0] = size ? size.split("x").map(Number) : []
      otherMembers.push({ kind, mark: o.mark, level: "", qty: o.qty, ...otherDims(kind, { a, b, c, label: o.dimensions }), source: "detail", crop: o.crop })
    }
  }

  const barsFor = (mark) => bars.filter((bar) => placeOf(bar.location, bar.member) === markOf(mark).toUpperCase()).map((bar) => bar.mark).join(", ")
  const columns = columnSchedule.length
    ? columnSchedule.map((column) => ({
        mark: column.mark,
        level: column.level,
        size: column.size,
        qty: column.qty,
        height_mm: column.height_mm,
        height_m: column.height_mm ? column.height_mm / 1000 : null,
        toc: column.levelValue,
        source: "schedule",
        zone: column.zone,
        crop: column.crop,
        location: `${column.mark}${column.level ? ` ${column.level}` : ""}`,
        bars: barsFor(column.mark),
      }))
    : details.map((column) => ({
        mark: markOf(column.mark) || column.mark,
        level: "",
        size: column.size,
        qty: column.qty,
        height_mm: 0,
        height_m: null,
        source: "detail",
        crop: column.crop,
        location: column.location,
        bars: barsFor(column.mark),
      }))

  const bases = baseSchedule.length
    ? baseSchedule.map((base) => ({
        mark: base.mark,
        level: base.level,
        length_mm: base.length_mm,
        width_mm: base.width_mm,
        depth_mm: base.depth_mm,
        qty: base.qty,
        levelValue: base.levelValue,
        source: "schedule",
        zone: base.zone,
        crop: base.crop,
        location: `${base.mark}${base.level ? ` ${base.level}` : ""}`,
      }))
    : baseDetails.map((base) => ({ ...base, mark: markOf(base.mark) || base.mark, level: "", source: "detail" }))

  const stairs = { ...(textParse.stairs || {}) }
  const stairMembers = rawMembers.filter((m) => m.kind === "staircase").sort((a, b) => b.qty - a.qty)
  if (stairMembers[0]) {
    const notes = parseStairNotes(stairMembers.map((m) => m.dimensions).join(", "))
    for (const [key, value] of Object.entries(notes)) if (!stairs[key] && value) stairs[key] = value
    if (!stairs.count && stairMembers[0].qty) stairs.count = stairMembers[0].qty
    if (!stairs.flights?.length) stairs.flights = [...new Set(stairMembers.map((m) => flightOf(m.title)).filter((f) => /^Flight /.test(f)))]
    stairs.crop = stairMembers[0].crop
  }

  const scheduleUnread = !columnSchedule.length && !baseSchedule.length
  const missing = [...RC_MISSING_ITEMS]
  if (scheduleUnread) missing.unshift(RC_UNREADABLE_SCHEDULE)

  const bar_marks = bars.map((bar, index) => ({
    storey: bar.location || bar.zone || "RC",
    mark: bar.mark || String(index + 1),
    size: bar.diameter,
    role: bar.role || bar.diameter,
    qty: bar.qty,
    cutting_mm: bar.cutting_mm || 0,
    spacing_mm: bar.spacing_mm || 0,
    location: bar.location,
    unit_weight: null,
  }))

  const notes = [
    scheduleUnread ? RC_UNREADABLE_SCHEDULE : `RC detail sheet read from ${crops.length || 0} crops and the PDF text layer.`,
    ...conflicts.map((item) => item.message),
    ...checks.map((item) => item.message),
  ].join(" ")

  return {
    drawing_type: "rc_columns",
    source: "rc_tile_read",
    rc_version: RC_READ_VERSION,
    drawing_number: textParse.drawingNumber || "",
    bars,
    bar_marks,
    schedules,
    column_schedule: columnSchedule,
    base_schedule: baseSchedule,
    columns_rc: columns,
    bases,
    other_members: otherMembers,
    laps: textParse.laps || null,
    details: columnSchedule.length ? checkDetails : details,
    base_details: baseSchedule.length ? checkBases : baseDetails,
    text_diameters: textParse.diameters || [],
    cover_mm: textParse.cover_mm || null,
    stairs,
    levels: textParse.levels || {},
    members,
    conflicts,
    checks,
    missing: [...new Set(missing)],
    notes,
    gemini_calls: geminiCalls,
    unread_zones: unread,
  }
}

/** True for an RC read made from tiled crops, including older copies whose source was overwritten. */
export function isRcDetailRead(extracted) {
  if (!extracted) return false
  if (extracted.source === "rc_tile_read" || Array.isArray(extracted.column_schedule)) return true
  return Array.isArray(extracted.missing) && RC_MISSING_ITEMS.every((item) => extracted.missing.includes(item))
}

/** An older remembered RC read that lost its column and base schedules. It has to be read again. */
export function isStrippedRcRead(extracted) {
  return isRcDetailRead(extracted) && !Array.isArray(extracted.column_schedule)
}

/** An RC read saved before the current reader, for example without column main bars. */
export function isOutdatedRcRead(extracted) {
  return isRcDetailRead(extracted) && (!Array.isArray(extracted.text_diameters) || !(Number(extracted.rc_version) >= RC_READ_VERSION))
}

/** True when a whole-sheet read describes reinforced concrete, whatever type it was given. */
export function isRcWholeSheetRead(extracted = {}) {
  const type = text(extracted?.drawing_type || extracted?.drawingType)
  if (/gate|burglar/i.test(type)) return false
  if (/^rc|rebar|reinforc|column_layout/i.test(type)) return true
  const evidence = list(extracted?.bar_marks).length + list(extracted?.rebar).length + list(extracted?.columns_rc).length
  if (!evidence) return false
  const steel = list(extracted?.members).filter((m) => m.kind !== "feature").length
  return evidence > steel
}

/** Convert a whole-sheet read into the RC engine's input. */
export function rcReadFromGeneric(extracted = {}) {
  const floorMm = (Number(extracted.floor_height_m) || Number(extracted.building?.height_m) || 0) * 1000
  const crop = "Whole sheet"
  const columns = list(extracted.columns_rc || extracted.rc_columns).map((c, i) => ({
    mark: markOf(c.mark) || text(c.mark) || `C${i + 1}`,
    level: text(c.level || c.storey),
    size: normalizeRcSize(c.size),
    qty: numberIn(c.qty),
    height_mm: numberIn(c.height_mm) || numberIn(c.height_m) * 1000 || floorMm,
    source: "detail",
    crop,
  }))
  const bars = list(extracted.bar_marks)
    .map((b) => {
      const parsed = parseBarMark(b.mark)
      const location = text(b.location || b.storey)
      return normalizeCropBar(
        { ...b, full_mark: parsed ? b.mark : `${b.qty || ""}${b.size || ""}-${b.mark || ""}`, quantity: b.qty, length: b.cutting_mm, location: location || "drawing" },
        location,
        crop,
      )
    })
    .filter((b) => b?.diameter)
  for (const c of list(extracted.columns_rc)) {
    const parsed = parseBarMark(c.bars)
    if (parsed && !bars.some((b) => !isLinkBar(b) && placeOf(b.location) === markOf(c.mark).toUpperCase())) {
      bars.push(normalizeCropBar({ full_mark: c.bars, location: markOf(c.mark) }, "", crop))
    }
  }
  return {
    ...extracted,
    columns_rc: columns,
    bases: list(extracted.bases).map((b) => ({ ...b, crop })),
    bars,
    details: [],
    conflicts: [],
    checks: [],
  }
}

/** Which focused rebar reads a whole crop needs when no close-up covers them. */
export function rebarReadsFor(crop = {}) {
  const bars = list(crop.bars)
  const members = list(crop.members)
  const reads = []
  if (cropZone(crop) === "bases" || members.some((m) => /base|footing/i.test(m.type))) reads.push("bases")
  if (cropZone(crop) === "columns" || members.some((m) => /column/i.test(m.type)) || bars.some((b) => /column/i.test(b.location))) reads.push("columns")
  if (bars.some((b) => isStair(b.location))) reads.push("staircase")
  return reads
}

const SCHEMA = `{
  "zone": "schedules"|"bases"|"columns"|"staircase"|"details"|"title block",
  "schedules": [{ "type": "base"|"column"|"beam"|"slab"|"wall", "mark": string, "count": number|null, "size": string|null, "height": number|null, "depth": number|null, "level": string|null, "main_bars": string|null }],
  "members": [{ "type": "base"|"column"|"staircase"|"beam"|"slab"|"wall", "mark": string, "count": number|null, "dimensions": string|null, "location": string|null }],
  "bars": [{ "full_mark": string, "diameter": string, "quantity": number|null, "spacing": number|null, "length": number|null, "location": string }],
  "confidence": number,
  "unreadable": [string]
}`

const RULES = `Return ONLY valid JSON in exactly this shape. No markdown, no totals, no weights, no prices, and no calculation.
${SCHEMA}

Rules:
- zone: the main content of this crop.
- schedules: one entry per row of a BASE SCHEDULE or COLUMN SCHEDULE table only (or a beam, slab or wall schedule table). Never put detail titles here.
- schedules.mark: the full row mark including any level words written with it, for example "C1 LOWER" or "B2 UPPER". Keep such rows separate.
- schedules.count: the "No. off" figure. size: plan size in mm such as "230x230". height: column height in mm (beam length for beams). depth: base depth in mm.
- schedules.level: the level written in that row, such as "+3.200 SFL". schedules.main_bars: the main reinforcement written in that row, such as "4Y16".
- members: members named in detail titles. mark is only the mark, such as "C1". dimensions copies the written size. For a staircase, copy the written notes such as risers, treads and waist into dimensions. For a beam, slab or wall, label each dimension, such as "length 4000, width 230, depth 450".
- bars.full_mark: the callout exactly as written, for example "8Y16-01-200-B1". diameter like "Y16". quantity is the leading number. spacing is the centres in mm.
- bars.length: only a cut length that is explicitly written for that bar, in mm. Otherwise null.
- bars.location: the member the bar belongs to, copying its detail title when visible, for example "COLUMN C1 (230 SQ.) 6 Nos.", "BASE B1" or "Staircase".
- confidence: 0 to 1.
- unreadable: name each table, label or value you can see but cannot read. Use [] when everything is readable.
- Use null for anything not written. Never invent a value and never use 0 for an unknown value.`

export function scheduleReadPrompt(zoneHint = "", zoneText = "") {
  return `This crop of a reinforced concrete drawing may contain schedule tables. Look for BOTH a BASE SCHEDULE table and a COLUMN SCHEDULE table and read every row of each. Ignore column elevations and detail titles. If there is no table, return an empty schedules list.

Zone hint: ${zoneHint || "schedules"}
Extracted PDF text for this crop:
${zoneText || "(no selectable text in this crop)"}

${RULES}
Set zone to "schedules".`
}

export function cropReadPrompt(zoneHint = "", zoneText = "") {
  return `This is one crop of a reinforced concrete drawing, not a structural steel drawing. Read THIS crop only.

Zone hint: ${zoneHint || "unknown"}
Extracted PDF text for this crop:
${zoneText || "(no selectable text in this crop)"}

${RULES}
If this crop contains a schedule table, set zone to "schedules" and read its rows.`
}

/** Asks where each stair callout is written, so its leader can be followed to the drawn bar. */
export function stairLabelPrompt() {
  return `This image shows staircase reinforcement. Locate every reinforcement callout, such as "8Y12-05-175-T1".
Return ONLY valid JSON: { "labels": [{ "full_mark": string, "point": [y, x] }] }
- full_mark: the callout exactly as written. When two callouts are stacked, return two entries. If the same callout is written in two places, list both.
- point: the centre of that callout's text, as [y, x] normalised from 0 to 1000, with [0, 0] at the top left of the image.
- Ignore bare bar-mark numbers such as "05".`
}

/** A focused read for the reinforcement that a general read tends to miss. */
export function rebarReadPrompt(kind, { owner = "", flights = [] } = {}) {
  const end = "No totals and no calculation. Use null for anything not written. Never invent a value. If there are no such callouts, return empty lists."
  if (kind === "bases") {
    return `${owner ? `This close-up shows the reinforcement detail titled "${owner}". List every reinforcement callout that belongs to that base` : "This is part of a reinforced concrete drawing. List every reinforcement callout on the base or footing details"}, such as "8Y16-01-200-B1". Look on every side of the base, including just above the title. Bases usually have one callout for each direction, such as B1 and B2. When two callouts are stacked, return two entries.
Return ONLY valid JSON: { "bars": [{ "full_mark": string, "length": number|null${owner ? "" : ', "location": string'} }], "unreadable": [string] }
${owner ? "" : '- location: the base the callout belongs to, such as "BASE B1".'}
- length: only an explicitly written cut length in mm.
${end}`
  }
  if (kind === "staircase") {
    return `This is part of a reinforced concrete drawing showing staircase reinforcement. List every reinforcement callout, such as "8Y12-05-175-B1".
${flights.length ? `The flights on this drawing are: ${flights.join(", ")}.` : ""}
Return ONLY valid JSON: { "bars": [{ "full_mark": string, "length": number|null, "flight": string|null, "area": "left"|"right"|"upper"|"lower"|"landing"|"both"|null, "basis": "each"|"total" }], "unreadable": [string] }
- One callout per entry. When two callouts are stacked, return two entries.
- If the same callout is written in two places, list it twice.
- flight: the flight name only when that name is written in this image beside the bars. Otherwise null.
- area: where in this image the bars that the callout points to are drawn. "left" or "right" for one of two side-by-side flights, "upper" or "lower" for one of two flights drawn one above the other, "landing" for bars drawn inside the landing, "both" when one callout covers both flights. Use null when there is only one flight or you cannot tell.
- basis: "total" only when the drawing says the quantity covers all staircases or all flights together. Otherwise "each".
- length: only an explicitly written cut length in mm.
- Ignore bare bar-mark numbers such as "05".
${end}`
  }
  const scope = owner
    ? `This close-up shows ONE column elevation titled "${owner}". Read only the callouts whose leaders touch that column. Ignore callouts at the edges that belong to neighbouring columns. Check the very top of the column too.`
    : "This is part of a reinforced concrete drawing. Go through each column elevation from left to right."
  return `${scope}
List every longitudinal (main) reinforcement callout, from the bottom of the column all the way to its top. These are short labels such as "4Y16-02", "2Y12-04" or "6Y20". When two callouts are stacked on one leader, return two entries. Ignore links and stirrups, and ignore bare bar-mark numbers.
Return ONLY valid JSON: { "bars": [{ "full_mark": string, "segment": number, "length": number|null${owner ? "" : ', "location": string'} }], "unreadable": [string] }
- segment: 1 for the lowest callout on the column, 2 for the next one up, and so on. Callouts stacked together on one leader share the same segment.
- length: only an explicitly written cut length in mm.
${owner ? "" : '- location: the full title of the column the callout belongs to, such as "COLUMN C1 (230 SQ.) 6 Nos.".'}
${end}`
}

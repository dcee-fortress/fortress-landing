/** Read RC detail labels from the PDF text layer. Gemini still reads the crops. */

const textOf = (item) => String(item?.text || item?.str || "").trim()

export const RC_UNREADABLE_SCHEDULE =
  "Schedule area unreadable, upload cropped schedule or bending schedule."

const STANDARD_DIAMETERS = new Set([8, 10, 12, 16, 20, 25, 32])

/** Every standard Y bar diameter written in a piece of text. */
export function rebarDiametersIn(text = "") {
  const found = new Set()
  for (const hit of String(text || "").matchAll(/(?:^|[^A-Za-z])Y(8|10|12|16|20|25|32)(?![\d.])/g)) {
    found.add(Number(hit[1]))
  }
  return [...found].filter((dia) => STANDARD_DIAMETERS.has(dia)).sort((a, b) => a - b).map((dia) => `Y${dia}`)
}

export function looksLikeRcDetailDrawing(text = "") {
  const blob = String(text || "")
  if (/(base|footing|pad|column)s?\s+schedule|schedule\s+of\s+(bases|columns|footings)|base,\s*column|staircase details|staircase reinforcement|reinforcement details|r\.?c\.?\s+(details|column|base)/i.test(blob)) {
    return true
  }
  const marks = blob.match(/\d+\s*Y\s*\d{1,2}\s*[-–@]/gi) || []
  const links = /\b(links|stirrups|binders)\b/i.test(blob)
  const diameters = rebarDiametersIn(blob)
  if (!marks.length && !diameters.length) return false
  if (marks.length >= 2 || (links && (marks.length || diameters.length))) return true
  // A steel GA may mention one bar size for holding-down or slab notes.
  const steel = (blob.match(/\b(rafters?|purlins?|girts?|portal|truss(es)?|haunch|universal beam|IPE|PFC|RHS|SHS)\b/gi) || []).length
  if (steel >= 3) return false
  return diameters.length > 0 && /base|footing|column|slab|beam|stair|reinforc|concrete|rebar|c\/c|@\s*\d{2,3}/i.test(blob)
}

export function parseBarMark(raw = "") {
  const value = String(raw || "").toUpperCase()
  const hit = value.match(/(\d+)\s*Y\s*(\d{1,2})\s*[-–]\s*(\d+)\s*[-–]\s*(\d+)(?:\s*[-–]\s*([A-Z0-9]+))?/)
  if (hit) {
    return {
      mark: String(raw).trim(),
      qty: Number(hit[1]) || 0,
      diameter: `Y${hit[2]}`,
      barMark: hit[3],
      spacing_mm: Number(hit[4]) || 0,
      role: hit[5] || "",
    }
  }
  // Shorter callouts: 4Y16-02, 6Y16, 4 No. Y16, 4-Y16, Y12-200, Y12 @ 200 c/c.
  const short = value.match(/(?:^|[^\dA-Z])(?:(\d{1,3})\s*(?:NOS?\.?|[-–/])?)?\s*Y\s*(8|10|12|16|20|25|32)(?!\d)(?:\s*[-–]\s*(\d{1,3}))?(?:\s*(?:@|AT)\s*(\d{2,3}))?/)
  if (!short) return null
  const qty = Number(short[1]) || 0
  const third = Number(short[3]) || 0
  let spacing = Number(short[4]) || 0
  let barMark = short[3] || ""
  if (!qty && !spacing && third >= 75) {
    spacing = third
    barMark = ""
  }
  if (!qty && !spacing) return null
  return {
    mark: String(raw).trim(),
    qty,
    diameter: `Y${short[2]}`,
    barMark,
    spacing_mm: spacing,
    role: /LINK|STIRRUP|BINDER/.test(value) ? "LINKS" : (value.slice(short.index + short[0].length).match(/^\s*[-–]?\s*([TB][12])\b/) || [])[1] || "",
  }
}

/** Every separate callout in one label, such as "4Y12-03 / 4Y16-02". */
export function splitBarCallouts(raw = "") {
  const value = String(raw || "").trim()
  const starts = [...value.matchAll(/(?:^|[^\dA-Za-z])(\d{1,3}\s*Y\s*\d{1,2})/gi)].map((hit) => hit.index + hit[0].length - hit[1].length)
  if (starts.length < 2) return [value]
  return starts.map((start, i) => value.slice(start, starts[i + 1] ?? value.length).replace(/[\s,;/+&]+(?:and)?[\s,;/+&]*$/i, "").trim())
}

/** Extents written after a callout: "FROM -1.200 TO +3.000", "EXTENT 2400", "1200 INTO FLIGHT 600 INTO LANDING", "LAP 600". */
export function parseBarExtent(raw = "") {
  const v = String(raw || "")
  const out = {}
  const lv = "([+\\-±]?\\d+\\.\\d{1,3})"
  const levels = v.match(new RegExp(`${lv}\\s*(?:m)?\\s*(?:TO|–|—)\\s*(?:LEVEL\\s*)?${lv}`, "i"))
  if (levels) {
    out.from_level = Number(levels[1].replace("±", ""))
    out.to_level = Number(levels[2].replace("±", ""))
  }
  const extent = firstNumber(v, /(?:EXTENT|EXTENDS?|ZONE)\s*[=:]?\s*(\d{3,5})/i)
  if (extent) out.extent_mm = extent
  const flight = firstNumber(v, /(\d{3,4})\s*(?:mm)?\s*(?:INTO|OVER|ALONG|ON)\s*(?:THE\s*)?FLIGHT/i)
  const landing = firstNumber(v, /(\d{3,4})\s*(?:mm)?\s*(?:INTO|OVER|ALONG|ON)\s*(?:THE\s*)?LANDING/i)
  if (flight) out.flight_extent_mm = flight
  if (landing) out.landing_extent_mm = landing
  const lap = firstNumber(v, /(?:LAP|ANCHORAGE)\s*[=:]?\s*(\d{3,4})/i)
  if (lap) out.lap_mm = lap
  return out
}

function nearestLabel(item, labels, maxDist = 220) {
  let best = null
  let bestDist = maxDist
  for (const label of labels) {
    const dist = Math.hypot((Number(item.x) || 0) - (Number(label.x) || 0), (Number(item.y) || 0) - (Number(label.y) || 0))
    if (dist < bestDist) {
      best = label
      bestDist = dist
    }
  }
  return best
}

function columnForBar(item, columns) {
  let best = null
  let bestDx = 160
  for (const column of columns) {
    const dx = Math.abs((Number(item.x) || 0) - (Number(column.x) || 0))
    if (dx < bestDx) {
      best = column
      bestDx = dx
    }
  }
  return best || nearestLabel(item, columns)
}

const firstNumber = (blob, pattern) => Number((blob.match(pattern) || [])[1]) || 0

const largest = (blob, pattern) => Math.max(0, ...[...blob.matchAll(pattern)].map((hit) => Number(hit[1]) || 0))
const smallest = (blob, pattern) => {
  const all = [...blob.matchAll(pattern)].map((hit) => Number(hit[1]) || 0).filter(Boolean)
  return all.length ? Math.min(...all) : 0
}

export function parseStairNotes(blob = "") {
  const value = String(blob || "")
  // The overall note gives the total; per-flight notes give fewer treads.
  const treads = largest(value, /(\d+)\s*(?:No\.?s?\.?\s*)?TREADS/gi)
  const tread = firstNumber(value, /TREADS?\s*@\s*(\d+(?:\.\d+)?)/i) || firstNumber(value, /(?:GOING|TREAD)\s*[=:]\s*(\d{3})/i)
  const risers = largest(value, /(\d+)\s*(?:No\.?s?\.?\s*)?RISERS/gi)
  const flightTreads = smallest(value, /(\d+)\s*(?:No\.?s?\.?\s*)?TREADS/gi)
  const flightRisers = smallest(value, /(\d+)\s*(?:No\.?s?\.?\s*)?RISERS/gi)
  return {
    waist_mm: firstNumber(value, /WAIST\s*(?:THICKNESS)?\s*[=:]?\s*(\d{3})/i) || firstNumber(value, /(\d{3})\s*(?:mm)?\s*(?:THK\s*)?WAIST/i),
    risers,
    riser_mm: firstNumber(value, /RISERS?\s*[@=:]\s*(\d{3}(?:\.\d+)?)/i),
    treads,
    tread_mm: tread,
    going_mm: treads * tread,
    flight_treads: flightTreads < treads ? flightTreads : 0,
    flight_risers: flightRisers < risers ? flightRisers : 0,
    landing_mm: firstNumber(value, /LANDING\s*(?:LENGTH|DEPTH|WIDTH)?\s*[=:]?\s*(\d{3,4})/i),
    width_mm: firstNumber(value, /(?:STAIR(?:CASE)?|FLIGHT)\s*WIDTH\s*[=:]?\s*(\d{3,4})/i),
    count:
      firstNumber(value, /STAIR(?:CASE)?[^\d]{0,20}(?:\d+\s*)?LAYOUT\s*\(?\s*(\d+)\s*Nos/i) ||
      firstNumber(value, /LAYOUT\s*\((\d+)\s*Nos\)/i) ||
      firstNumber(value, /STAIR(?:CASE)?\s*\(?\s*(\d+)\s*Nos/i),
  }
}

/**
 * Read flight width from a dimension chain beside the stair plan, such as
 * "1300  200  1300" under an overall "2800".
 */
function stairPlanWidths(rows, stairs) {
  const labels = rows.filter((item) => /^(FLIGHT\s*[A-Z0-9]|STAIR(CASE)?)$/i.test(item.text))
  if (!labels.length) return {}
  const dims = rows.filter(
    (item) => /^\d{3,4}$/.test(item.text) && labels.some((l) => Math.hypot(l.x - item.x, l.y - item.y) < 320),
  )
  for (const total of dims) {
    const chain = dims.filter((d) => d !== total && Math.abs(d.y - total.y) < 45 && Math.abs(d.x - total.x) < 160)
    const anchor = chain.find((d) => Math.abs(d.y - total.y) > 8)
    const line = chain.filter((d) => anchor && Math.abs(d.y - anchor.y) < 10).map((d) => Number(d.text))
    if (line.length < 2 || line.reduce((a, b) => a + b, 0) !== Number(total.text)) continue
    const wide = line.filter((v) => v >= 700 && v <= 3000 && v !== stairs.going_mm)
    if (wide.length >= 2 && wide.every((v) => v === wide[0])) return { width_mm: wide[0], overall_width_mm: Number(total.text) }
  }
  return {}
}

/** Every "NAME LEVEL = +1.234" written on the sheet. */
function parseLevelNotes(rows) {
  const notes = []
  for (const item of rows) {
    const hit = item.text.match(/([A-Z0-9 .]*?(?:LEVEL|LVL|F\.?F\.?L|S\.?F\.?L|T\.?O\.?C)[A-Z .]*?)\s*[=:]\s*([+\-±]?\s*\d+\.\d+)/i)
    if (!hit) continue
    notes.push({ name: hit[1].trim(), value: Number(hit[2].replace(/[±\s]/g, "")) })
  }
  return notes
}

export function parseRcTextItems(items = []) {
  const rows = (items || [])
    .map((item) => ({
      text: textOf(item),
      x: Number(item.x) || 0,
      y: Number(item.y) || 0,
    }))
    .filter((item) => item.text)
  const blob = rows.map((item) => item.text).join(" ")
  const columns = []
  const bases = []
  const countNear = (item) => {
    const inline = item.text.match(/(\d+)\s*(?:Nos|No\.|off)\b/i)
    if (inline) return Number(inline[1])
    const near = rows.find(
      (other) => Math.hypot(other.x - item.x, other.y - item.y) < 80 && /^\(?\d+\s*Nos\.?\)?$/i.test(other.text),
    )
    return firstNumber(near?.text || "", /(\d+)/)
  }
  for (const item of rows) {
    const column =
      item.text.match(/COLUMN\s+([A-Z]{0,2}\d+[A-Z]?)\s*\(([^)]+)\)\s*\(?(\d+)\s*Nos/i) ||
      item.text.match(/COLUMN\s+(C\d+[A-Z]?)\s*[(,-]?\s*(\d{3}\s*(?:[x×]\s*\d{3}|SQ\.?))/i)
    if (column && !columns.some((row) => row.location === item.text)) {
      columns.push({
        mark: column[1].toUpperCase(),
        size: column[2].replace(/\s+/g, " ").trim(),
        qty: Number(column[3]) || countNear(item),
        x: item.x,
        y: item.y,
        location: item.text,
      })
    }
    const base = item.text.match(/(?:BASE|FOOTING|PAD)\s+([A-Z]{1,2}\d+[A-Z]?)\s*[(,-]?\s*(\d{3,4})\s*[x×]\s*(\d{3,4})(?:\s*[x×]\s*(\d{3,4}))?/i)
    if (base && !bases.some((row) => row.location === item.text)) {
      bases.push({
        mark: base[1].toUpperCase(),
        length_mm: Number(base[2]) || 0,
        width_mm: Number(base[3]) || 0,
        depth_mm: Number(base[4]) || 0,
        qty: countNear(item),
        x: item.x,
        y: item.y,
        location: item.text,
      })
    }
  }
  const stairLabels = rows
    .filter((item) => /STAIR|FLIGHT/i.test(item.text) && !/BASE|COLUMN/i.test(item.text))
    .map((item) => ({ ...item, mark: "Staircase", location: "Staircase" }))
  const others = []
  for (const item of rows) {
    const hit = item.text.match(/\b(BEAM|SLAB|WALL)\s+([A-Z]{1,3}\d+[A-Z]?)\b/i)
    if (!hit || /refer|see |detailed with/i.test(item.text)) continue
    const mark = hit[2].toUpperCase()
    if (others.some((o) => o.mark === mark)) continue
    others.push({ kind: hit[1].toLowerCase(), mark, dimensions: item.text, qty: countNear(item), x: item.x, y: item.y, location: item.text })
  }
  const bars = []
  for (const item of rows) {
    for (const callout of splitBarCallouts(item.text)) {
      const parsed = parseBarMark(callout)
      if (!parsed) continue
      const column = columnForBar(item, columns)
      const other = nearestLabel(item, [...bases, ...others, ...stairLabels], 260)
      // Column elevations are tall, so a column title below the bar wins unless another detail is closer.
      const columnBelow = column && column.y >= item.y - 20 && Math.abs(column.x - item.x) < 160
      const owner = columnBelow ? column : other || column
      const flight = owner?.mark === "Staircase" ? (owner.text.match(/FLIGHT\s*([A-Z0-9])\b/i) || [])[1] : ""
      bars.push({
        ...parsed,
        ...parseBarExtent(callout),
        location: owner?.location || owner?.mark || "drawing",
        member: owner?.mark || "",
        ...(flight ? { flight: `Flight ${flight.toUpperCase()}` } : {}),
        ...(/total|all flights/i.test(item.text) ? { basis: "total" } : {}),
        x: item.x,
        y: item.y,
        source: "text_layer",
      })
    }
  }
  // Number each column's link zones from the bottom up.
  for (const c of columns) {
    bars
      .filter((b) => b.location === c.location && /link|stirrup|binder/i.test(`${b.role} ${b.mark}`))
      .sort((a, b) => b.y - a.y)
      .forEach((b, i) => (b.segment = i + 1))
  }
  const stairs = {
    flights: [...new Set(rows.filter((item) => /FLIGHT\s*[A-Z0-9]\b/i.test(item.text)).map((item) => item.text))],
    flight_spots: rows.filter((item) => /^FLIGHT\s*[A-Z0-9]$/i.test(item.text)).map((item) => ({ name: item.text, x: item.x, y: item.y })),
    ...parseStairNotes(blob),
  }
  if (!stairs.width_mm) Object.assign(stairs, stairPlanWidths(rows, stairs))
  const levels = {
    lowerFoundation: Number((blob.match(/LOWER FOUNDATION LEVEL\s*=\s*([+-]?\d+(?:\.\d+)?)/i) || [])[1]),
    upperFoundation: Number((blob.match(/UPPER FOUNDATION LEVEL\s*=\s*([+-]?\d+(?:\.\d+)?)/i) || [])[1]),
    lowerColumnToc: Number((blob.match(/LOWER COLUMN TOC LEVEL\s*=\s*([+-]?\d+(?:\.\d+)?)/i) || [])[1]),
    upperColumnToc: Number((blob.match(/UPPER COLUMN TOC LEVEL\s*=\s*([+-]?\d+(?:\.\d+)?)/i) || [])[1]),
    notes: parseLevelNotes(rows),
  }
  const lapFactor = firstNumber(blob, /(?:LAP|ANCHORAGE)[^\d]{0,25}(\d{2})\s*(?:[x×]\s*)?(?:d\b|dia)/i) || firstNumber(blob, /(\d{2})\s*(?:[x×]\s*)?(?:d|dia\w*)\s*(?:LAP|ANCHORAGE)/i)
  const lapMm = lapFactor ? 0 : firstNumber(blob, /LAP(?:S|\s*LENGTH)?\s*(?:OF|[=:])?\s*(\d{3,4})\s*mm/i)
  return {
    drawingNumber: (blob.match(/\b\d{2,4}\/SL\/\d+\b/i) || [""])[0],
    bars,
    columns,
    bases,
    others,
    stairs,
    levels,
    laps: lapFactor || lapMm ? { factor: lapFactor, mm: lapMm } : null,
    cover_mm: firstNumber(blob, /COVER\s*(?:TO\s+\w+)?\s*[=:-]?\s*(\d{2})\s*mm/i) || firstNumber(blob, /(\d{2})\s*mm\s+(?:CONCRETE\s+)?COVER/i),
    diameters: [...new Set([...bars.map((bar) => bar.diameter), ...rebarDiametersIn(blob)])],
    hasSchedules: /(base|column|footing)s?\s+schedule/i.test(blob),
    text: blob,
  }
}

/**
 * Close-up regions for reinforcement labels that are too small to read in a full crop:
 * one per column elevation and one per staircase reinforcement layout.
 */
export function rcCloseupRegions(page = {}, parsed = parseRcTextItems(page.items || [])) {
  const W = Number(page.width) || 0
  const H = Number(page.height) || 0
  if (!W || !H) return []
  const clamp = (x0, y0, x1, y1) => {
    const x = Math.max(0, x0)
    const y = Math.max(0, y0)
    return { x, y, width: Math.min(W, x1) - x, height: Math.min(H, y1) - y }
  }
  const regions = []
  const columns = [...(parsed.columns || [])].sort((a, b) => a.x - b.x)
  for (const c of columns) {
    const above = columns.filter((o) => o !== c && Math.abs(o.x - c.x) < 100 && o.y < c.y - 100)
    const side = columns.filter((o) => o !== c && Math.abs(o.x - c.x) >= 100 && Math.abs(o.y - c.y) < 500)
    const left = Math.min(200, ...side.filter((o) => o.x < c.x).map((o) => c.x - o.x))
    const right = Math.min(200, ...side.filter((o) => o.x > c.x).map((o) => o.x - c.x))
    const [x0, x1] = [c.x - left * 0.3, c.x + right * 0.75]
    // Start just above the highest text in this strip, which is usually the top dimension.
    const strip = (page.items || []).filter((i) => i.x >= x0 && i.x <= x1 && i.y < c.y && i.y > c.y - 1150 && !/base|footing|copyright/i.test(textOf(i)))
    const highest = strip.length > 3 ? Math.min(...strip.map((i) => i.y)) - 90 : c.y - 1150
    const top = above.length ? Math.max(...above.map((o) => o.y)) + 30 : Math.max(H * 0.04, Math.min(highest, c.y - 500))
    regions.push({ kind: "columns", owner: c.location, ...clamp(x0, top, x1, c.y + 25) })
  }
  for (const b of (parsed.bases || []).slice(0, 4)) {
    regions.push({ kind: "bases", owner: b.location, ...clamp(b.x - 140, b.y - 320, b.x + 280, b.y + 50) })
  }
  const items = page.items || []
  const layouts = items.filter((i) => /stair\w*\s+reinf|reinf\w*\s+(?:to|of|for)\s+stair|stair\w*.*\breinf/i.test(textOf(i)))
  const stairTitles = layouts.length ? layouts : items.filter((i) => /flight\s*\w{0,2}\s*[-:]?\s*reinf/i.test(textOf(i)))
  for (const s of stairTitles.slice(0, 3)) {
    regions.push({ kind: "staircase", owner: textOf(s), ...clamp(s.x - 300, s.y - 640, s.x + 480, s.y + 40) })
  }
  return regions.filter((r) => r.width > 50 && r.height > 50).slice(0, 14)
}


export function parseRcTextPages(pages = []) {
  return parseRcTextItems((pages || []).flat())
}

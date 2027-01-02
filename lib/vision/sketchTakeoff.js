/**
 * Sketch pipeline, deterministic side. It merges vision readings, holds
 * uncertain rows for confirmation and calculates only from locked rows.
 * It never adds a member of its own.
 */
import { STEEL_LIBRARY } from "../materialLibraries.js"

export const SKETCH_VERSION = 2
export const LOW_CONFIDENCE = 0.7

const text = (value) => String(value ?? "").trim()
const list = (value) => (Array.isArray(value) ? value : [])
const round = (value, places = 3) => Math.round((Number(value) || 0) * 10 ** places) / 10 ** places
const cap = (value) => (value ? value[0].toUpperCase() + value.slice(1) : "")
const sum = (values) => round(values.reduce((total, value) => total + (Number(value) || 0), 0))
const unique = (values) => [...new Set(values.filter(Boolean))]
const same = (a, b) => Math.abs(a - b) < 0.0005
const words = (value) => text(value).toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim()
const positive = (value) => {
  const n = Number(value)
  return value !== "" && value != null && Number.isFinite(n) && n > 0 ? n : 0
}

/** Overlapping 2 × 2 tiles as [x, y, width, height] fractions of the full image. */
export const SKETCH_TILES = [
  { id: "t1", name: "Crop 1 (top left)", rect: [0, 0, 0.6, 0.6] },
  { id: "t2", name: "Crop 2 (top right)", rect: [0.4, 0, 0.6, 0.6] },
  { id: "t3", name: "Crop 3 (bottom left)", rect: [0, 0.4, 0.6, 0.6] },
  { id: "t4", name: "Crop 4 (bottom right)", rect: [0.4, 0.4, 0.6, 0.6] },
]

export const isSketchExtraction = (extracted) => Boolean(extracted?.sketch && Array.isArray(extracted.sketch.sections))
export const isCurrentSketch = (sketch) => sketch?.version === SKETCH_VERSION && sketch.drawingType === "SKETCH"

function confidenceOf(value) {
  const n = Number(value)
  if (value == null || value === "" || !Number.isFinite(n)) return 0.5
  return round(Math.min(1, Math.max(0, n > 1 ? n / 100 : n)), 2)
}

/** Metres from a written dimension such as "4900", "2m", "100 mm". */
export function dimensionMetres(value) {
  const raw = text(value).toLowerCase().replace(/(\d),(\d{3})\b/g, "$1$2").replace(/(\d),(\d)/, "$1.$2")
  const hit = raw.match(/(\d+(?:\.\d+)?)\s*(mm|cm|metres?|meters?|mtrs?|m)?\b/)
  if (!hit) return 0
  const n = Number(hit[1])
  if (!(n > 0)) return 0
  const unit = hit[2] || ""
  if (unit === "mm") return round(n / 1000)
  if (unit === "cm") return round(n / 100)
  if (unit) return round(n)
  return round(n >= 100 ? n / 1000 : n)
}

const dimsOf = (value) =>
  (Array.isArray(value) ? value : text(value) ? [value] : [])
    .flatMap((d) => text(d).split(/\s*\+\s*/))
    .map((d) => ({ written: d, m: dimensionMetres(d) }))
    .filter((d) => d.m > 0)

/* ---------- Position ---------- */

/** Gemini box [ymin, xmin, ymax, xmax] in a view becomes [x, y, w, h] on the full image. */
function toFull(box, view) {
  if (!Array.isArray(box) || box.length !== 4 || box.some((v) => !Number.isFinite(Number(v)))) return null
  const [y0, x0, y1, x1] = box.map((v) => Math.min(1, Math.max(0, Number(v) / 1000)))
  if (x1 <= x0 || y1 <= y0) return null
  const [rx, ry, rw, rh] = view.rect
  return [rx + x0 * rw, ry + y0 * rh, (x1 - x0) * rw, (y1 - y0) * rh].map((v) => round(v))
}
const centre = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2]
const distance = (a, b) => {
  if (!a || !b) return Infinity
  const [ax, ay] = centre(a)
  const [bx, by] = centre(b)
  return Math.hypot(ax - bx, ay - by)
}
const inside = (box, rect) => {
  if (!box) return false
  const [x, y] = centre(box)
  return x >= rect[0] && x <= rect[0] + rect[2] && y >= rect[1] && y <= rect[1] + rect[3]
}
const cropRef = (view, box) => ({ id: view.id, name: view.name, box: box || (view.tile ? view.rect : null) })

/* ---------- Sections ---------- */

const FAMILIES = [
  ["I Beam", "I Beams", /\b[i1l][\s-]*(beam|section|joist)s?\b|\bibeam|\bub\s*\d|\bub\b|\bipe|\brsj\b|universal beam/i],
  ["H Beam", "H Beams", /\bh[\s-]*(beam|section|column)s?\b|\bhbeam|\buc\s*\d|\buc\b|\bhe[ab]\s*\d|universal column/i],
  ["Channel", "Channels", /chan+el|\bpfc|\blc\s*\d|lipped/i],
  ["Angle", "Angles", /\bangles?\b|\bl\s*\d{2,3}\s*[x×]/i],
  ["Tube", "Tubes", /\btub(e|es|ing)\b|\b[sr]hs|hollow|box section/i],
  ["Pipe", "Pipes", /\bpipes?\b|\bchs\b/i],
  ["Flat bar", "Flat bars", /flat\s*(bar|iron)/i],
  ["Round bar", "Round bars", /round\s*(bar|iron)/i],
  ["Square bar", "Square bars", /square\s*bar/i],
]
const ROLES = [
  ["Cleat", /cleat/i],
  ["Plate", /plate|gusset/i],
  ["Bolt", /bolt|anchor/i],
  ["Girt", /girt/i],
  ["Purlin", /purlin/i],
  ["Brace", /brac(e|es|ing)/i],
  ["Column", /column|stanchion/i],
  ["Rafter", /rafter/i],
]
const UNNAMED = "Steel section"
const PIECE_ROLES = ["Cleat", "Plate", "Bolt"]
const FEATURE = /\b(holes?|openings?|pit|void|floor|wall|concrete|ground|slab)\b/i

function sizeIn(value) {
  const clean = text(value).replace(/(\d)\s*(?:mm)?\s*[x×*]\s*(?=\d)/gi, "$1x")
  const hit = clean.match(/\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)+/)
  if (hit) return hit[0]
  const single = clean.match(/\b(?:ub|uc|pfc|ipe|heb|hea|chs|m)\s*\d{2,3}\b/i) || clean.match(/\d+(?:\.\d+)?\s*mm/i)
  return single ? single[0].replace(/\s+/g, "") : ""
}
const nums = (value) => (text(value).match(/\d+(?:\.\d+)?/g) || []).map(Number)
const sizeKey = (size) => {
  const n = nums(size)
  return [...n.slice(0, 2).sort((a, b) => b - a), ...n.slice(2)].join("x")
}
const familyOf = (value) => FAMILIES.find(([, , re]) => re.test(value)) || null
const roleOf = (value) => (ROLES.find(([, re]) => re.test(value)) || [""])[0]

export const materialName = (type) => (FAMILIES.find(([t]) => t.toLowerCase() === text(type).toLowerCase()) || [0, text(type)])[1]

/** Canonical section type for typed or read text. */
export function canonicalType(value) {
  const t = text(value)
  return familyOf(t)?.[0] || cap(t)
}

/** Read a section from the visible label text only. */
function parseSection(entry) {
  const label = text(entry?.label).replace(/\s+/g, " ")
  if (!label) return null
  const family = familyOf(label)
  const role = roleOf(label)
  const size = sizeIn(label)
  if (FEATURE.test(label) && !family) return { label, reject: "Not a steel member" }
  if (family && !PIECE_ROLES.includes(role)) return { label, type: family[0], size }
  if (role && size) return { label, type: role, size }
  if (role) return { label, reject: "No section type or size written" }
  if (size && nums(size).length >= 2) return { label, type: UNNAMED, size }
  return { label, reject: "No recognised section type" }
}

const compatible = (a, b) => a.type === b.type && (!a.size || !b.size || sizeKey(a.size) === sizeKey(b.size))

/** Pass 1: merge readings of the same section across the full image and tiles. */
export function confirmSketchSections(pass1 = []) {
  const groups = []
  const flagged = []
  const flag = (item, reason, crop) => {
    const key = words(item)
    if (key && !flagged.some((f) => words(f.item) === key)) flagged.push({ item: cap(item), reason, status: "FLAGGED", crop })
  }
  const seen = []
  for (const { view, read } of pass1) {
    for (const entry of list(read?.sections)) {
      const parsed = parseSection(entry)
      if (!parsed) continue
      const box = toFull(entry.box, view)
      if (parsed.reject) {
        if (!view.tile && !FEATURE.test(parsed.label)) flag(parsed.label, parsed.reject, cropRef(view, box))
        continue
      }
      seen.push({ ...parsed, hint: familyOf(text(entry.type))?.[0] || "", view, box, confidence: confidenceOf(entry.confidence), cutOff: Boolean(entry.cutOff) })
    }
    if (!view.tile) {
      for (const other of list(read?.otherLabels)) {
        const label = text(other?.label ?? other)
        if (!label || familyOf(label) || FEATURE.test(label)) continue
        flag(label, "No section type or size written", cropRef(view, toFull(other?.box, view)))
      }
    }
  }
  // A size written on its own line beside an unsized profile name is part of that label.
  for (const s of seen) {
    if (s.type !== UNNAMED || seen.some((o) => o.type !== UNNAMED && sizeKey(o.size) === sizeKey(s.size))) continue
    const near = seen
      .filter((o) => o.type !== UNNAMED && !o.size && o.view === s.view && distance(o.box, s.box) < 0.15 && (!s.hint || s.hint === o.type))
      .sort((a, b) => distance(a.box, s.box) - distance(b.box, s.box))[0]
    if (near) Object.assign(near, { size: s.size, label: `${near.label} ${s.label}` })
  }
  // Sized readings first, so a bare repeat joins its sized section.
  const named = seen.filter((s) => s.type !== UNNAMED)
  const ordered = [...named.filter((s) => !s.view.tile && s.size), ...named.filter((s) => !s.view.tile && !s.size), ...named.filter((s) => s.view.tile), ...seen.filter((s) => s.type === UNNAMED)]
  for (const s of ordered) {
    // A size read without its profile word belongs to the named section of that size.
    if (s.type === UNNAMED && groups.some((g) => g.type !== UNNAMED && sizeKey(g.size) === sizeKey(s.size))) continue
    let group = groups.find((g) => compatible(g, s))
    if (!group && s.view.tile) {
      // A different size read at the same spot in a crop is a disagreement, not a new section.
      const near = groups.find((g) => g.type === s.type && g.spots.some((p) => distance(p, s.box) < 0.15))
      if (near) {
        if (!s.cutOff && s.confidence >= LOW_CONFIDENCE) near.conflicts.push(s.label)
        continue
      }
      if (s.cutOff) continue
    }
    if (!group) {
      group = { type: s.type, size: s.size, label: s.label, crop: cropRef(s.view, s.box), confidence: s.confidence, views: [], spots: [], conflicts: [], fromFull: !s.view.tile }
      groups.push(group)
    }
    if (!group.size && s.size) Object.assign(group, { size: s.size, label: s.label, crop: cropRef(s.view, s.box) })
    else if (s.view.tile && group.crop.id === "full" && s.box && !s.cutOff && sizeKey(s.size) === sizeKey(group.size)) group.crop = cropRef(s.view, s.box)
    if (!group.views.includes(s.view.id)) {
      if (group.views.length) group.confidence = round(Math.min(1, Math.max(group.confidence, s.confidence) + 0.05), 2)
      group.views.push(s.view.id)
    }
    if (s.box) group.spots.push(s.box)
  }
  const sections = []
  for (const g of groups) {
    let confidence = g.confidence
    let note = ""
    if (!g.fromFull) {
      if (g.confidence < 0.5) {
        flag(g.label, "Unclear label seen only in one crop", g.crop)
        continue
      }
      confidence = Math.min(confidence, 0.6)
      note = "Label found only in a crop"
    }
    if (g.conflicts.length) {
      confidence = Math.min(confidence, 0.6)
      note = `A crop read this label as "${g.conflicts[0]}"`
    }
    if (g.type === UNNAMED) {
      confidence = Math.min(confidence, 0.6)
      note = "Section type is not named"
    }
    sections.push({ id: `S${sections.length + 1}`, type: g.type, size: g.size || null, label: g.label, crop: g.crop, confidence, note })
  }
  return { sections, flagged }
}

/* ---------- Members ---------- */

const INNER = /\b(inner|inside|internal|intermediate|middle|mid|centre|center|central)\b/i

function wholeLength(dims) {
  // An overall dimension listed beside its own parts counts once.
  if (dims.length >= 3) {
    for (let i = 0; i < dims.length; i += 1) {
      if (same(sum(dims.filter((_, j) => j !== i).map((d) => d.m)), dims[i].m)) return { each: dims[i].m, used: [dims[i]], parts: [] }
    }
  }
  return { each: sum(dims.map((d) => d.m)), used: dims, parts: dims.length > 1 ? dims.map((d) => d.m) : [] }
}

function basisOf(member, hasLength, dims, written) {
  if (!hasLength) return "none"
  const basis = text(member.basis).toLowerCase()
  const position = text(member.position).toLowerCase()
  if (written.length && dims.some((d) => !written.some((w) => same(w, d.m)))) return "inferred"
  if (basis === "written") return "written"
  const inner = position === "inner" || (INNER.test(text(member.where)) && position !== "support" && position !== "outer_side")
  if (inner) return "inferred"
  if (basis === "opposite_side" && position === "outer_side") return basis
  if (basis === "same_supports" && position === "support") return basis
  return "inferred"
}

const TOTAL_WORD = /total|tot\b|overall|sum|running|lin|altogether|all\b|=/i
const unitOf = (written) => (/mm/i.test(written) || (!/[a-z]/i.test(written) && nums(written)[0] >= 100) ? "mm" : "m")

const isProven = (o) => ["written", "opposite_side", "same_supports"].includes(o.basis)

function observe(pass2, sections) {
  // Bare numbers equal to a section size are profile dimensions, not lengths.
  const profile = new Set(sections.flatMap((s) => nums(s.size)))
  const isProfile = (d) => /^\d{2}$/.test(d.written) && Number(d.written) >= 20 && profile.has(Number(d.written))
  const written = pass2.flatMap(({ read }) => list(read?.dimensions).flatMap((d) => dimsOf(d).filter((x) => !isProfile(x)).map((x) => x.m)))
  const out = []
  const dropped = []
  for (const { view, read } of pass2) {
    for (const m of list(read?.members)) {
      if (!m) continue
      const ref = text(m.section)
      const section = sections.find((s) => s.id === ref) || sections.find((s) => words(s.label) === words(ref))
      const where = cap(text(m.where).replace(/_/g, " ")) || "Member"
      const box = toFull(m.box, view)
      const crop = cropRef(view, box)
      if (!section) {
        if (!view.tile) dropped.push({ item: where, reason: "Not one of the confirmed section types", status: "FLAGGED", crop })
        continue
      }
      const role = roleOf(where)
      const dims = dimsOf(m.length).filter((d) => !isProfile(d))
      let total = dimsOf(m.totalLength)[0] || null
      const quantity = Math.round(positive(m.quantity))
      const piece = PIECE_ROLES.includes(section.type)
      const doubts = []
      if (total && !TOTAL_WORD.test(total.written)) {
        const each = wholeLength(dims).each
        // The overall dimension of one member is sometimes returned as a group total.
        if (each && same(total.m, each)) total = null
        else doubts.push(`Check that ${total.written} is a total length`)
      }
      let basis = piece ? (quantity ? "written" : "none") : basisOf(m, dims.length > 0 || Boolean(total), total ? [total] : dims, written)
      // A guarded role that the label never names needs its own written dimension.
      if (role && !ROLES.find(([r]) => r === role)[1].test(section.label)) {
        if (PIECE_ROLES.includes(role)) {
          if (!view.tile) dropped.push({ item: where, reason: "Not labelled on the sketch", status: "FLAGGED", crop })
          continue
        }
        if (["Girt", "Purlin", "Brace", "Rafter"].includes(role) && basis !== "none" && (basis !== "written" || text(m.position) === "diagonal")) basis = "inferred"
      }
      const base = { section, where, position: text(m.position), quantity, basis, view, box, crop, doubts, confidence: confidenceOf(m.confidence) }
      if (piece) {
        out.push({ ...base, each: null, total: null, proof: section.label, parts: [], marks: [] })
        continue
      }
      if (total) {
        out.push({ ...base, each: null, total: total.m, proof: total.written, parts: [], marks: [] })
        continue
      }
      const marks = unique(list(m.marks).map(text))
      if (marks.length > 1 && marks.length === dims.length) {
        dims.forEach((d, i) => out.push({ ...base, each: d.m, total: null, proof: d.written, parts: [], marks: [marks[i]] }))
        continue
      }
      const { each, used, parts } = wholeLength(dims)
      if (used.length > 1 && (new Set(used.map((d) => unitOf(d.written))).size > 1 || new Set(used.map((d) => d.m)).size < used.length)) {
        doubts.push(`Check that ${used.map((d) => d.written).join(" + ")} is one member`)
      }
      out.push({ ...base, each: each || null, total: null, proof: used.map((d) => d.written).join(" + "), parts, marks })
    }
  }
  for (const o of out) {
    if (o.total && o.doubts.length && o.quantity > 1 && out.some((k) => k.section === o.section && k.each && same(k.each, o.total))) {
      Object.assign(o, { each: o.total, total: null, doubts: [] })
    }
  }
  return { out, dropped }
}

const lengthOf = (o) => o.total ?? o.each ?? 0
const sameLength = (a, b) => a.section === b.section && Boolean(a.total) === Boolean(b.total) && same(lengthOf(a), lengthOf(b))

/** Drop repeats inside one view and segments already covered by a whole member or a written total. */
function cleanView(items) {
  const kept = []
  for (const o of items) {
    const repeat = kept.find((k) => sameLength(k, o) && k.quantity === o.quantity && (distance(k.box, o.box) < 0.05 || (!k.box && !o.box && words(k.where) === words(o.where))))
    if (!repeat) kept.push(o)
  }
  return kept.filter((o) => {
    if (!o.each) return true
    const peers = kept.filter((k) => k !== o && k.section === o.section && isProven(k))
    if (peers.some((k) => k.total)) return false
    if (o.marks.length) return true
    return !peers.some((k) => k.parts.some((p) => same(p, o.each)) && (words(k.where) === words(o.where) || distance(k.box, o.box) < 0.2))
  })
}

/** Remove segments listed separately beside the overall dimension they add up to. */
function dropCoveredSegments(items) {
  const drop = new Set()
  for (const whole of items) {
    if (!whole.each || whole.marks.length) continue
    const smaller = items.filter((o) => o !== whole && o.section === whole.section && o.each && o.each < whole.each && !o.marks.length && words(o.where) === words(whole.where))
    if (smaller.length >= 2 && same(sum(smaller.map((o) => o.each)), whole.each)) smaller.forEach((o) => drop.add(o))
  }
  return items.filter((o) => !drop.has(o))
}

/** Deduplicate by section type, length, quantity and nearby position. The full image leads. */
export function dedupeMembers(observations) {
  const byView = new Map()
  for (const o of observations) byView.set(o.view.id, [...(byView.get(o.view.id) || []), o])
  const primary = dropCoveredSegments(cleanView(byView.get("full") || [])).map((o) => ({ ...o, support: 0, notes: [...(o.doubts || [])], confidence: o.doubts?.length ? Math.min(o.confidence, 0.5) : o.confidence }))
  const extra = []
  for (const [id, items] of byView) {
    if (id === "full") continue
    for (const o of dropCoveredSegments(cleanView(items))) {
      const candidates = primary.filter((p) => sameLength(p, o))
      const match =
        candidates.find((p) => p.quantity === o.quantity && distance(p.box, o.box) < 0.25) ||
        candidates.find((p) => distance(p.box, o.box) < 0.25 || inside(p.box, o.view.rect)) ||
        // A crop sees only part of a group, and one written dimension can serve the whole group.
        candidates[0]
      if (match) {
        if (isProven(o) === isProven(match)) {
          match.support += 1
          if (o.box && match.crop.id === "full" && isProven(o)) match.crop = o.crop
        }
        continue
      }
      if (!isProven(o) || (!lengthOf(o) && !PIECE_ROLES.includes(o.section.type))) continue
      if (primary.some((p) => p.section === o.section && isProven(p) && (p.total || p.parts.some((v) => same(v, o.each || 0))))) continue
      if (extra.some((e) => sameLength(e, o))) continue
      extra.push({ ...o, support: 0, confidence: Math.min(o.confidence, 0.5), notes: ["Found only in a crop", ...(o.doubts || [])] })
    }
  }
  // Crops often see only the segments of a member whose overall length the full image read.
  const covered = new Set()
  for (const whole of primary) {
    if (!whole.each || !isProven(whole)) continue
    const parts = extra.filter((e) => e.section === whole.section && e.each && e.each < whole.each && !e.marks.length && !covered.has(e))
    const chain = chainAddingTo(parts, whole.each)
    if (!chain) continue
    chain.forEach((e) => covered.add(e))
    whole.support += 1
  }
  return [...primary, ...extra.filter((e) => !covered.has(e))]
}

function chainAddingTo(parts, target) {
  const pool = parts.slice(0, 8)
  for (let mask = 1; mask < 1 << pool.length; mask += 1) {
    const pick = pool.filter((_, i) => mask & (1 << i))
    if (pick.length >= 2 && same(sum(pick.map((e) => e.each)), target)) return pick
  }
  return null
}

const BASIS_NOTE = { opposite_side: "same as the opposite outer side", same_supports: "same height for identical supports" }

/** Build the extraction that waits for, or passes, confirmation. */
export function assembleSketchExtraction(pass1 = [], pass2 = []) {
  const { sections, flagged } = confirmSketchSections(pass1)
  const { out, dropped } = observe(pass2, sections)
  const merged = dedupeMembers(out)
  const rows = []
  const flags = [...flagged, ...dropped]
  const flag = (f) => {
    if (!flags.some((x) => words(x.item) === words(f.item))) flags.push(f)
  }
  const tiled = pass2.length > 1

  for (const o of merged) {
    const piece = PIECE_ROLES.includes(o.section.type)
    const common = { sectionType: o.section.type, sectionSize: o.section.size, crop: o.crop }
    if (o.basis === "none") {
      flag({ item: o.where, reason: piece ? "No quantity written" : "No written dimension", status: "FLAGGED", ...common })
      continue
    }
    if (o.basis === "inferred") {
      flag({
        item: o.where,
        reason: "Length is inferred, with no dimension of its own",
        status: "ASSUMED",
        quantity: o.quantity || null,
        lengthEachM: o.each,
        totalLengthM: o.total ?? (o.quantity ? round(o.each * o.quantity) : null),
        proofLabel: `${o.section.label}; ${o.proof}`,
        ...common,
      })
      continue
    }
    const notes = [...o.notes, o.section.note].filter(Boolean)
    let confidence = Math.min(o.confidence, o.section.confidence)
    if (tiled && o.view.id === "full") {
      if (o.support) confidence = round(Math.min(1, Math.max(confidence, Math.min(o.section.confidence, o.confidence + 0.05))), 2)
      else if (confidence < 0.85) {
        confidence = Math.min(confidence, 0.65)
        notes.push("Not confirmed in any crop")
      }
    }
    if (!o.quantity && !o.total) {
      confidence = Math.min(confidence, 0.5)
      notes.push("Quantity unclear")
    }
    if (confidence < LOW_CONFIDENCE && !notes.length) notes.push("Low reading confidence")
    const proof = piece ? o.section.label : `${o.section.label}; ${o.proof}${BASIS_NOTE[o.basis] ? ` (${BASIS_NOTE[o.basis]})` : ""}`
    const hit = rows.find((r) => r.sectionId === o.section.id && !r.direct && !o.total && same(r.lengthEachM || 0, o.each || 0) && r.quantity && o.quantity)
    if (hit) {
      hit.quantity += o.quantity
      hit.where = unique([...hit.where.split(", "), o.where]).join(", ")
      hit.marks = unique([...hit.marks, ...o.marks])
      hit.confidence = Math.min(hit.confidence, confidence)
      hit.note = unique([hit.note, ...notes]).join(". ")
      continue
    }
    rows.push({
      id: `r${rows.length + 1}`,
      sectionId: o.section.id,
      ...common,
      where: o.where,
      support: o.position === "support",
      marks: o.marks,
      quantity: o.quantity || null,
      lengthEachM: o.each,
      totalLengthM: o.total,
      direct: Boolean(o.total),
      piece,
      proofLabel: proof,
      confidence,
      note: unique(notes).join(". "),
      status: o.section.note.startsWith("A crop read") ? "CONFLICT" : "CALCULATED",
    })
  }
  for (const s of sections) {
    if (!rows.some((r) => r.sectionId === s.id)) flag({ item: s.label, reason: "No proven length found", status: "FLAGGED", sectionType: s.type, sectionSize: s.size, crop: s.crop })
  }
  const needsReview = !rows.length || rows.some((r) => r.confidence < LOW_CONFIDENCE)
  return {
    version: SKETCH_VERSION,
    drawingType: "SKETCH",
    sections,
    rows,
    flagged: flags,
    locked: !needsReview,
    confirmedBy: needsReview ? "" : "auto",
  }
}

/** Where a second reading disagrees, hold those rows for the user. Nothing is added or changed. */
export function crossCheckSketch(sketch, other) {
  if (!other?.rows?.length) return sketch
  const describe = (r) => (r.piece ? `${r.quantity} pcs` : r.direct ? `${r.totalLengthM} m total` : `${r.quantity} × ${r.lengthEachM} m`)
  const sameRow = (a, b) => a.sectionId === b.sectionId && a.direct === b.direct && same(a.lengthEachM || 0, b.lengthEachM || 0)
  const flagged = [...sketch.flagged]
  const unmatched = other.rows.filter((o) => !sketch.rows.some((r) => sameRow(r, o)))
  let held = false
  const rows = sketch.rows.map((r) => {
    const o = other.rows.find((x) => sameRow(r, x))
    let note = ""
    if (!o) note = "A second reading did not find this member"
    else if (!same(rowTotal(o), rowTotal(r))) note = `A second reading found ${describe(o)}`
    else {
      const missed = unmatched.find((x) => x.sectionId === r.sectionId)
      if (missed) note = `A second reading also found ${describe(missed)}`
    }
    if (!note) return r
    held = true
    return { ...r, confidence: Math.min(r.confidence, 0.6), note: unique([r.note, note]).join(". "), status: "CONFLICT" }
  })
  for (const o of unmatched) {
    flagged.push({ item: `${o.where} (${o.sectionType})`, reason: "Seen only in a second reading", status: "CONFLICT", quantity: o.quantity, lengthEachM: o.lengthEachM, totalLengthM: o.piece ? null : rowTotal(o), proofLabel: o.proofLabel, sectionType: o.sectionType, sectionSize: o.sectionSize, crop: o.crop })
  }
  if (!held && !unmatched.length) return sketch
  return { ...sketch, rows, flagged, locked: false, confirmedBy: "" }
}

/** Send every row to the confirmation screen. */
export function holdSketchForReview(sketch, note) {
  return {
    ...sketch,
    locked: false,
    confirmedBy: "",
    rows: sketch.rows.map((r) => ({ ...r, confidence: Math.min(r.confidence, 0.6), note: unique([r.note, note]).join(". ") })),
  }
}

/* ---------- Confirmation ---------- */

export const rowTotal = (row) => {
  if (row.piece) return positive(row.quantity)
  if (row.direct) return round(positive(row.totalLengthM))
  return round(positive(row.quantity) * positive(row.lengthEachM))
}

/** Lock the rows the user confirmed. Only these rows are calculated. */
export function lockSketchExtraction(sketch, editedRows) {
  const errors = []
  const sections = []
  const rows = []
  // A size typed on one row of a section applies to its unsized rows.
  const typedSize = new Map(editedRows.filter((r) => text(r.sectionSize)).map((r) => [canonicalType(r.sectionType), text(r.sectionSize)]))
  editedRows.forEach((row, i) => {
    const type = canonicalType(row.sectionType)
    const size = text(row.sectionSize) || typedSize.get(type) || null
    const piece = PIECE_ROLES.includes(roleOf(type)) && !familyOf(type)
    const quantity = Math.round(positive(row.quantity))
    const each = round(positive(row.lengthEachM))
    const direct = !piece && (row.direct || !(quantity && each)) && positive(row.totalLengthM) > 0
    const label = `Row ${i + 1}`
    if (!type) return errors.push(`${label}: enter a section type.`)
    if (piece && !quantity) return errors.push(`${label}: enter a quantity.`)
    if (!piece && !direct && !(quantity && each)) return errors.push(`${label}: enter quantity and length each, or a total length.`)
    let section = sections.find((s) => s.type.toLowerCase() === type.toLowerCase() && sizeKey(s.size) === sizeKey(size))
    const original = sketch.sections.find((s) => s.id === row.sectionId)
    if (!section) {
      section = { id: `S${sections.length + 1}`, type, size, label: original?.label || type, crop: original?.crop || null, confidence: 1, note: "" }
      sections.push(section)
    }
    const before = sketch.rows.find((r) => r.id === row.id)
    const changed = !before || before.sectionType !== type || (before.sectionSize || null) !== size || (before.quantity || 0) !== quantity || (before.lengthEachM || 0) !== (direct || piece ? 0 : each) || (direct && before.totalLengthM !== round(row.totalLengthM))
    rows.push({
      id: `r${rows.length + 1}`,
      sectionId: section.id,
      sectionType: section.type,
      sectionSize: section.size,
      where: before?.where || text(row.fromFlag) || "Added by you",
      support: Boolean(before?.support),
      marks: before?.marks || [],
      quantity: quantity || null,
      lengthEachM: piece || direct ? null : each,
      totalLengthM: direct ? round(row.totalLengthM) : null,
      direct,
      piece,
      proofLabel: changed ? (before ? `${before.proofLabel} (corrected by you)`.replace(/( \(corrected by you\))+/, " (corrected by you)") : "Entered by you") : before.proofLabel,
      crop: before?.crop || row.crop || null,
      confidence: 1,
      note: "",
      status: "CALCULATED",
      userConfirmed: true,
    })
  })
  if (!editedRows.length) errors.push("Add at least one row.")
  if (errors.length) return { errors, sketch }
  const used = new Set(editedRows.map((r) => r.fromFlag).filter(Boolean))
  return {
    errors,
    sketch: { ...sketch, sections, rows, flagged: sketch.flagged.filter((f) => !used.has(f.item)), locked: true, confirmedBy: "user" },
  }
}

/* ---------- Weight ---------- */

const LIBRARY_FAMILY = { "I Beam": /I-Beams/, "H Beam": /I-Beams/, Channel: /Channels/, Angle: /Angle/, Tube: /Hollow/, Pipe: /Hollow/ }

/** Unit weight only from a stated kg/m, one exact library match, or a fully dimensioned section. */
export function sketchUnitWeight(type, size) {
  const none = { kgPerM: 0, source: "", libraryId: "" }
  const s = text(size)
  if (!s) return none
  const stated = s.match(/(\d+(?:\.\d+)?)\s*kg\s*\/\s*m/i)
  if (stated) return { kgPerM: Number(stated[1]), source: "Written in the section size", libraryId: "" }
  const n = nums(s)
  if (PIECE_ROLES.includes(type)) {
    if (type !== "Bolt" && n.length === 3) return { kgPerM: round((n[0] * n[1] * n[2] * 7850) / 1e9, 2), source: "Calculated from plate size", libraryId: "" }
    return none
  }
  const family = LIBRARY_FAMILY[type]
  if (family && n.length >= 2) {
    const hits = STEEL_LIBRARY.filter((item) => {
      if (!family.test(item.category)) return false
      const dims = item.name.replace(/\(.*?\)/g, "").replace(/\s*[x×]\s*/g, "x").match(/\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)+/)
      return dims && sizeKey(dims[0]) === sizeKey(s)
    })
    if (hits.length === 1) return { kgPerM: hits[0].unitWeight, source: `Library: ${hits[0].name.replace(/\s*\(.*$/, "")}`, libraryId: hits[0].id }
  }
  const kg = (area) => ({ kgPerM: round(area * 0.00785, 2), source: "Calculated from section size", libraryId: "" })
  if (n.length === 3 && n[2] < Math.min(n[0], n[1])) {
    const [a, b, t] = n
    if (type === "Angle") return kg((a + b - t) * t)
    if (type === "Tube") return kg(2 * (a + b - 2 * t) * t)
    if ((type === "I Beam" || type === "H Beam" || type === "Channel") && a >= 100 && t >= 8) return { kgPerM: t, source: "Mass stated in the section size", libraryId: "" }
  }
  if (type === "Flat bar" && n.length === 2) return kg(n[0] * n[1])
  if (type === "Round bar" && n.length === 1) return kg((Math.PI * n[0] * n[0]) / 4)
  if (type === "Square bar" && n.length === 1) return kg(n[0] * n[0])
  return none
}

/* ---------- Calculation and validation ---------- */

const keyOf = (m) => `${text(m.sectionType).toLowerCase()}|${sizeKey(m.sectionSize)}`

/** Hard validation. Any message here blocks the take-off. */
export function validateSketchOutput(output, sections = []) {
  const errors = []
  const members = list(output?.members)
  if (members.length > sections.length) errors.push(`${members.length} material rows exceed the ${sections.length} confirmed section labels.`)
  const allowed = new Set(sections.map((s) => keyOf({ sectionType: s.type, sectionSize: s.size })))
  const seen = new Set()
  for (const m of members) {
    const key = keyOf(m)
    const name = m.sectionType
    if (!allowed.has(key)) errors.push(`${name} is not a confirmed section type.`)
    if (seen.has(key)) errors.push(`${name} appears more than once.`)
    seen.add(key)
    if (!text(m.proofLabel)) errors.push(`${name} has no proof.`)
    const parts = list(m.parts)
    if (m.piece) {
      if (!(m.quantity > 0)) errors.push(`${name} has no quantity.`)
      continue
    }
    if (!(m.totalLengthM > 0)) errors.push(`${name} has zero length.`)
    const lengths = new Set()
    for (const p of parts) {
      if (!(p.totalLengthM > 0)) errors.push(`${name} has a zero-length member.`)
      if (!text(p.proofLabel)) errors.push(`${name} has a member without proof.`)
      const k = p.lengthEachM == null ? "direct" : round(p.lengthEachM)
      if (lengths.has(k)) errors.push(`${name} has duplicate rows of ${p.lengthEachM ?? "direct"} m.`)
      lengths.add(k)
      if (p.lengthEachM != null && Math.abs(p.quantity * p.lengthEachM - p.totalLengthM) > 0.005) errors.push(`${name} member total does not equal quantity × length.`)
    }
    const total = sum(parts.map((p) => p.totalLengthM))
    if (Math.abs(total - (Number(m.totalLengthM) || 0)) > 0.005) errors.push(`${name} total ${m.totalLengthM} m does not equal its members (${total} m).`)
  }
  return errors
}

/** Calculate the output from locked rows only. */
export function calculateSketch(sketch) {
  if (!isCurrentSketch(sketch)) return { drawingType: "SKETCH", members: [], flagged: [], errors: ["This sketch was read by an older version. Upload it again."] }
  const flagged = [...list(sketch.flagged)]
  if (!sketch.locked) return { drawingType: "SKETCH", members: [], flagged, errors: [], pending: true }
  const groups = new Map()
  for (const row of list(sketch.rows)) {
    const section = sketch.sections.find((s) => s.id === row.sectionId)
    const total = rowTotal(row)
    const proven = text(row.proofLabel) && (row.crop?.id || row.userConfirmed)
    if (!section || !proven || !(total > 0) || row.status === "ASSUMED") {
      flagged.push({ item: row.where || row.sectionType || "Member", reason: !section ? "Not a confirmed section type" : !proven ? "No proof" : !(total > 0) ? "Zero length" : "Assumed", status: row.status === "ASSUMED" ? "ASSUMED" : "FLAGGED", crop: row.crop || null })
      continue
    }
    const key = keyOf({ sectionType: section.type, sectionSize: section.size })
    if (!groups.has(key)) groups.set(key, { section, piece: Boolean(row.piece), support: false, parts: [] })
    const g = groups.get(key)
    g.support ||= Boolean(row.support)
    const each = row.piece || row.direct ? null : round(row.lengthEachM)
    const part = g.parts.find((p) => p.lengthEachM === each)
    if (part) {
      part.quantity = (part.quantity || 0) + (row.quantity || 0) || null
      part.totalLengthM = row.piece ? null : round(part.totalLengthM + total)
      part.where = unique([part.where, row.where]).join(", ")
      part.proofLabel = unique([part.proofLabel, row.proofLabel]).join(" | ")
      part.confidence = Math.min(part.confidence, row.confidence)
      if (row.status === "CONFLICT") part.status = "CONFLICT"
    } else {
      g.parts.push({ where: [list(row.marks).join(", "), row.where].filter(Boolean).join(" "), quantity: row.quantity || null, lengthEachM: each, totalLengthM: row.piece ? null : total, proofLabel: row.proofLabel, crop: row.crop || null, confidence: row.confidence, status: row.status === "CONFLICT" ? "CONFLICT" : "CALCULATED" })
    }
  }
  const all = [...groups.values()]
  const rank = (g) => (g.piece ? 2 : g.support ? 0 : 1)
  all.sort((a, b) => rank(a) - rank(b))
  const members = all.map(({ section, piece, parts }) => {
    const one = parts.length === 1 ? parts[0] : null
    const shared = all.filter((g) => g.section.type === section.type).length > 1
    const weight = sketchUnitWeight(section.type, section.size)
    return {
      sectionType: section.type,
      sectionSize: section.size || null,
      quantity: one ? one.quantity : piece ? parts[0].quantity : null,
      lengthEachM: one ? one.lengthEachM : null,
      totalLengthM: piece ? null : sum(parts.map((p) => p.totalLengthM)),
      proofLabel: unique([section.label, ...parts.map((p) => p.proofLabel.replace(`${section.label}; `, ""))]).join("; "),
      confidence: Math.min(...parts.map((p) => p.confidence)),
      status: parts.some((p) => p.status === "CONFLICT") ? "CONFLICT" : "CALCULATED",
      material: shared && section.size ? `${materialName(section.type)} ${section.size}` : materialName(section.type),
      piece,
      crop: section.crop || parts[0].crop,
      unitWeight: weight.kgPerM || null,
      unitWeightSource: weight.source,
      libraryId: weight.libraryId,
      parts,
    }
  })
  const output = { drawingType: "SKETCH", members, flagged }
  const distinct = [...new Map(sketch.sections.map((s) => [keyOf({ sectionType: s.type, sectionSize: s.size }), s])).values()]
  const errors = validateSketchOutput(output, distinct)
  return errors.length ? { ...output, members: [], errors } : { ...output, errors }
}

/* ---------- Text ---------- */

export const sketchAmount = (value, piece = false) => (piece ? `${round(value, 2)} pcs` : `${(Number(value) || 0).toFixed(2)} m`)
export const partWorking = (p, piece = false) =>
  piece ? sketchAmount(p.quantity, true) : p.lengthEachM == null ? `${sketchAmount(p.totalLengthM)} total` : `${p.quantity} × ${sketchAmount(p.lengthEachM)} = ${sketchAmount(p.totalLengthM)}`

export function formatSketchTakeoff(sketch) {
  const out = calculateSketch(sketch)
  if (out.pending) return "Sketch reading is waiting for your confirmation."
  if (out.errors.length) return ["Sketch take-off rejected:", ...out.errors].join("\n")
  const lines = ["Sketch take-off", "", "Materials:"]
  for (const m of out.members) {
    const amount = m.piece ? m.quantity : m.totalLengthM
    const weight = m.unitWeight ? ` × ${m.unitWeight} ${m.piece ? "kg each" : "kg/m"} = ${(amount * m.unitWeight).toFixed(2)} kg` : " (unit weight needed)"
    lines.push(`• ${m.material}: ${sketchAmount(amount, m.piece)}${weight}`)
  }
  lines.push("", "Members:")
  for (const m of out.members) for (const p of m.parts) lines.push(`• ${m.material}, ${p.where}: ${partWorking(p, m.piece)}`)
  if (out.flagged.length) {
    lines.push("", "FLAGGED / ASSUMED:")
    for (const f of out.flagged) lines.push(`• ${f.item}: ${f.reason}.`)
  }
  return lines.join("\n")
}

/** Wrap the sketch extraction for the fabrication session. No RC or steel schedule fields are filled. */
export function sketchExtraction(sketch) {
  return {
    drawing_type: "sketch",
    source: "sketch_read",
    building: { length_m: null, width_m: null, height_m: null, name: null },
    gate: null,
    labels: sketch.sections.map((s) => s.label),
    members: [],
    missing: [],
    sketch,
    notes: "",
  }
}

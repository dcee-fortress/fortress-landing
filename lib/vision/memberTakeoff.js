/** Ordered steel-member take-off. Vision lists what is drawn; this module does the arithmetic. */

import { calculateSketch, formatSketchTakeoff, isSketchExtraction } from "./sketchTakeoff.js"

export const DRAWING_READER_VERSION = 23
export const NO_CLEAR_MEASUREMENT = "No clear measurement"

const round = (value) => Math.round((Number(value) || 0) * 1000) / 1000
const text = (value) => String(value ?? "").trim()

const UNCLEAR = /^(?:none|null|n\/?a|unknown|unclear|not (?:shown|given|specified|clear)|no clear|unspecified|tbd|-+|\?+)$/i

function clearSize(value) {
  const size = text(value)
  if (!size || UNCLEAR.test(size) || /no clear|not (?:shown|specified|given|clear)|unknown|unclear/i.test(size)) return ""
  const clean = size.replace(/\s*[x×*]\s*/gi, "x")
  const pair = clean.match(/^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/)
  if (pair && Number(pair[1]) < Number(pair[2])) return `${pair[2]}x${pair[1]}`
  return clean
}

const capitalise = (value) => value.charAt(0).toUpperCase() + value.slice(1)

/** Lengths written in millimetres (2400) become metres. */
function metres(value) {
  if (value == null || value === "") return 0
  const raw = String(value).trim().toLowerCase()
  const number = Number.parseFloat(raw.replace(/,/g, ""))
  if (!Number.isFinite(number) || number <= 0) return 0
  if (/mm$/.test(raw)) return round(number / 1000)
  if (!/m$/.test(raw) && number >= 100) return round(number / 1000)
  return round(number)
}

function segmentsOf(run) {
  const list = Array.isArray(run?.segments_m) ? run.segments_m : run?.length_m != null ? [run.length_m] : []
  return list.map(metres).filter((value) => value > 0)
}

function isBracing(name) {
  return /brac/i.test(name)
}

function isFeature(member) {
  return member?.kind === "feature" || /\b(hole|opening|pit|void)\b/i.test(text(member?.name))
}

function sectionDepth(size) {
  const numbers = String(size || "").match(/\d+(?:\.\d+)?/g)?.map(Number) || []
  return numbers.length ? Math.max(...numbers) : 0
}

function suggestionFor(member, members) {
  const sized = members.filter((item) => item.size && !item.feature && item !== member)
  const frame = sized.map((item) => `${item.size} ${item.name}`).join(" and ")
  let advice = member.suggestion
  if (!advice && isBracing(member.name) && sized.length) {
    const depth = Math.max(...sized.map((item) => sectionDepth(item.size)))
    const angle = depth <= 80 ? "25x25x3" : depth <= 120 ? "40x40x4" : depth <= 200 ? "50x50x5" : "75x75x6"
    advice = `Use ${angle} angle iron.`
  }
  if (!advice) return ""
  if (!frame || sized.some((item) => advice.includes(item.size))) return advice
  return `For a steel structure with ${frame}: ${advice}`
}

export function buildMemberTakeoff(extracted = {}) {
  if (isSketchExtraction(extracted)) {
    const out = calculateSketch(extracted.sketch)
    return {
      labels: extracted.sketch.sections.map((s) => s.label),
      suggestions: [],
      sketch: extracted.sketch,
      members: out.members.map((m) => ({
        name: m.material,
        size: m.sectionSize || "",
        total: m.piece ? m.quantity : m.totalLengthM,
        runs: [],
      })),
    }
  }
  const source = Array.isArray(extracted?.members) ? extracted.members : []
  const members = []
  for (const raw of source) {
    const name = capitalise(text(raw?.name))
    if (!name) continue
    const feature = isFeature(raw)
    const rawRuns = feature || (isBracing(name) && !clearSize(raw.size)) ? [] : Array.isArray(raw.runs) ? raw.runs : []
    const runs = []
    rawRuns.forEach((run, index) => {
      const where = text(run?.where) || `Run ${index + 1}`
      let segments = segmentsOf(run)
      let copiedFrom = ""
      const parallel = text(run?.parallel_to)
      if (!segments.length && parallel) {
        const match =
          runs.find((item) => item.where.toLowerCase() === parallel.toLowerCase()) ||
          rawRuns
            .filter((item) => text(item?.where).toLowerCase() === parallel.toLowerCase())
            .map((item) => ({ where: text(item.where), segments: segmentsOf(item) }))[0]
        if (match?.segments?.length) {
          segments = [...match.segments]
          copiedFrom = match.where
        }
      }
      if (!segments.length) return
      const count = Math.max(1, Math.round(Number(run?.count) || 1))
      const each = round(segments.reduce((sum, value) => sum + value, 0))
      runs.push({ where, segments, count, each, total: round(each * count), copiedFrom })
    })
    const total = round(runs.reduce((sum, run) => sum + run.total, 0))
    const pieces = runs.reduce((sum, run) => sum + run.segments.length * run.count, 0)
    members.push({
      name,
      mark: text(raw.mark),
      size: clearSize(raw.size) || text(raw.size),
      orientation: text(raw.orientation).toLowerCase(),
      feature,
      note: text(raw.note),
      suggestion: text(raw.suggestion),
      assumed: Boolean(raw.assumed) || /assum/i.test(text(raw.status)),
      status: text(raw.status),
      basis: text(raw.basis) || text(raw.note),
      assumption: text(raw.assumption),
      qty: Number(raw.qty) || 0,
      runs,
      pieces,
      total,
    })
  }
  if (!members.some((member) => member.total > 0)) return null

  const labels = [...new Set(members.map((member) => member.name))]
  for (const label of (Array.isArray(extracted.labels) ? extracted.labels : []).map(text).filter(Boolean)) {
    const lower = label.toLowerCase()
    if (!labels.some((known) => lower.includes(known.toLowerCase()) || known.toLowerCase().includes(lower))) {
      labels.push(capitalise(label))
    }
  }
  const suggestions = members
    .filter((member) => !member.feature && !member.size)
    .map((member) => {
      const advice = suggestionFor(member, members)
      return advice ? { name: member.name, advice } : null
    })
    .filter(Boolean)

  return { labels, members, suggestions }
}

function runFormula(run) {
  const each = run.segments.length > 1 ? `(${run.segments.join(" + ")})` : String(run.each)
  return run.count > 1 ? `${run.count} × ${each} = ${run.total} m` : `${run.segments.join(" + ")}${run.segments.length > 1 ? ` = ${run.total} m` : " m"}`
}

export function memberLabel(member) {
  return `${member.name} ${member.size || `(${NO_CLEAR_MEASUREMENT.toLowerCase()})`}`
}

/** Keep the take-off in step with lengths the user edited on the schedule. */
export function syncMemberTakeoff(takeoff, schedule = []) {
  if (takeoff?.sketch) return takeoff
  if (!takeoff?.members?.length) return takeoff || null
  const rows = new Map((schedule || []).filter((row) => row.memberIndex != null).map((row) => [row.memberIndex, row]))
  return {
    ...takeoff,
    members: takeoff.members.map((member, index) => {
      const row = rows.get(index)
      if (!row) return member
      const total = round(row.meters)
      if (Math.abs(total - member.total) < 0.0005) return member
      return {
        ...member,
        total,
        runs: [{ where: "Edited length", segments: [total], count: 1, each: total, total, copiedFrom: "" }],
      }
    }),
  }
}

export function memberTakeoffToExtraction(takeoff) {
  if (takeoff?.sketch) return { labels: takeoff.labels, members: [], sketch: takeoff.sketch }
  if (!takeoff?.members?.length) return {}
  return {
    labels: takeoff.labels,
    members: takeoff.members.map((member) => ({
      name: member.name,
      size: member.size || null,
      kind: member.feature ? "feature" : "steel",
      orientation: member.orientation,
      note: member.note,
      suggestion: member.suggestion,
      runs: member.runs.map((run) => ({
        where: run.where,
        segments_m: run.copiedFrom ? [] : run.segments,
        count: run.count,
        parallel_to: run.copiedFrom || null,
      })),
    })),
  }
}

export function runFormulaText(run) {
  return runFormula(run)
}

export function formatMemberTakeoff(takeoff, { suggestions = true } = {}) {
  if (takeoff?.sketch) return formatSketchTakeoff(takeoff.sketch)
  if (!takeoff?.members?.length) return ""
  const lines = ["1. Text on the drawing:", takeoff.labels.join(", "), "", "2. Size of each member:"]
  for (const member of takeoff.members) {
    lines.push(`• ${member.name}: ${member.size || NO_CLEAR_MEASUREMENT}`)
  }
  lines.push("", "3. Lengths on the structure:")
  for (const member of takeoff.members) {
    lines.push(`${memberLabel(member)}${member.orientation && !member.feature ? ` · ${member.orientation}` : ""}`)
    if (member.note) lines.push(`  ${member.note}`)
    if (!member.runs.length) {
      lines.push(member.feature ? `  • ${NO_CLEAR_MEASUREMENT} found for its length.` : `  • ${NO_CLEAR_MEASUREMENT} for its length.`)
      continue
    }
    for (const run of member.runs) {
      const copied = run.copiedFrom ? ` (same length as ${run.copiedFrom})` : ""
      lines.push(`  • ${run.where}${copied}: ${runFormula(run)}`)
    }
    const sum = member.runs.length > 1 ? `${member.runs.map((run) => run.total).join(" + ")} = ` : ""
    lines.push(`  Total ${member.name} = ${sum}${member.total} m`)
  }
  const advice = suggestions ? formatMemberSuggestions(takeoff) : ""
  if (advice) lines.push("", advice)
  return lines.join("\n")
}

export function formatMemberSuggestions(takeoff) {
  if (!takeoff?.suggestions?.length) return ""
  return ["Suggestion:", ...takeoff.suggestions.map((item) => `• ${item.name}: ${item.advice}`)].join("\n")
}

/** Approximate steel mass per metre when the section name does not state it. */
export function steelKgPerMetre(name = "", size = "") {
  const label = `${name} ${size}`.toLowerCase()
  const dims = (String(size).match(/\d+(?:\.\d+)?/g) || []).map(Number)
  if (dims.length < 2) return 0
  const [a, b, c] = dims
  const steel = 0.00785
  const kg = (area) => Math.round(area * steel * 100) / 100
  if (/angle|\bl\s*\d/.test(label)) {
    const t = c || Math.max(3, Math.round(a / 10))
    return kg((a + b - t) * t)
  }
  if (/tube|shs|rhs|pipe|hollow/.test(label)) {
    const t = c || 2
    return kg(2 * (a + b - 2 * t) * t)
  }
  if (c) return c
  const depth = Math.max(a, b)
  const width = Math.min(a, b)
  if (/channel|pfc|\bc\s*\d/.test(label)) {
    const t = Math.max(2, depth / 14)
    return kg((depth + 2 * width - 2 * t) * t)
  }
  if (/beam|\bi\b|\bh\s*\d|\bub\b|\buc\b/.test(label)) {
    const flange = Math.max(3, depth / 14)
    const web = Math.max(2.5, depth / 20)
    return kg(2 * width * flange + (depth - 2 * flange) * web)
  }
  return 0
}

/** Turn a steel GA / warehouse drawing read into flagged costing rows. Fortress does the arithmetic. */

import { pdfTextPagesFromBytes } from "./pdfBendingText.js"
import { figureStatus, matchSteelLibrary, savedLibraryItem } from "../materialLibraries.js"
import { buildMemberTakeoff, runFormulaText, steelKgPerMetre } from "./memberTakeoff.js"

const round = (value, places = 3) => {
  const factor = 10 ** places
  return Math.round((Number(value) || 0) * factor) / factor
}

const textOf = (item) => String(item?.text || item?.str || "").trim()

const ITEM_ROLES = [
  { test: /column|stanchion|\bc1\b/i, role: "Column", mark: "C1", orientation: "vertical" },
  { test: /rafter/i, role: "Rafter", mark: "R1", orientation: "horizontal" },
  { test: /purlin/i, role: "Purlin", mark: "P1", orientation: "horizontal" },
  { test: /eaves/i, role: "Eaves beam", mark: "E1", orientation: "horizontal" },
  { test: /vertical\s*brace/i, role: "Vertical brace", mark: "VB", orientation: "vertical" },
  { test: /brac/i, role: "Bracing", mark: "K1", orientation: "diagonal" },
  { test: /haunch/i, role: "Haunch", mark: "H1", orientation: "other" },
  { test: /girt/i, role: "Girt", mark: "G1", orientation: "horizontal" },
]

const SIZE_RE =
  /(\d+\s*[x×]\s*\d+(?:\s*[x×]\s*\d+(?:\.\d+)?)?(?:\s*kg\/m)?|pfc\s*\d+\s*[x×]\s*\d+|c(?:flc)?\s*\d+\s*[x×]\s*\d+\s*[x×]\s*\d+\s*[x×]\s*\d+(?:\.\d+)?|\d+\s*mm.?[øØx×]\s*\d+(?:\.\d+)?\s*mm\s*chs|chs|50x50x5l?)/i

function pageItems(page) {
  return (page || [])
    .map((item) => ({ text: textOf(item), x: Number(item.x) || 0, y: Number(item.y) || 0 }))
    .filter((item) => item.text)
}

function roleFor(label) {
  return ITEM_ROLES.find((item) => item.test.test(label)) || null
}

function looksLikeSize(text) {
  if (/setting out|details|layout|section x/i.test(text)) return false
  return SIZE_RE.test(text) || /pfc\s*\d|cflc|chs|kg\/m/i.test(text)
}

export function memberTableFromTextPages(pages) {
  const items = (pages || []).flatMap(pageItems)
  const labels = items.filter((item) => roleFor(item.text) && /column|rafter|purlin|eaves|brace|bracing|haunch|girt/i.test(item.text))
  const sizes = items.filter((item) => looksLikeSize(item.text) && !roleFor(item.text))
  const members = []
  for (const label of labels) {
    const role = roleFor(label.text)
    if (!role) continue
    const preferred = {
      Column: /152x89x16|ub\s*152/i,
      Haunch: /152x89x16|haunch/i,
      Rafter: /pfc\s*\d+/i,
      Purlin: /cflc|c\s*75|lc\s*75|purlin/i,
      "Eaves beam": /chs|76\s*[x×mm]/i,
      Bracing: /50\s*[x×]\s*50\s*[x×]\s*5/i,
      "Vertical brace": /50\s*[x×]\s*50\s*[x×]\s*5/i,
      Girt: /lc\s*100|c\s*100|girt/i,
    }[role.role]
    const size =
      (preferred && sizes.find((item) => preferred.test(item.text))) ||
      sizes
        .filter((item) => Math.abs(item.x - label.x) <= 45)
        .sort((a, b) => Math.abs(a.x - label.x) - Math.abs(b.x - label.x) || Math.abs(a.y - label.y) - Math.abs(b.y - label.y))[0] ||
      sizes
        .slice()
        .sort((a, b) => Math.hypot(a.x - label.x, a.y - label.y) - Math.hypot(b.x - label.x, b.y - label.y))[0]
    members.push({
      name: role.role,
      mark: role.mark,
      size: size?.text || null,
      orientation: role.orientation,
      label: label.text,
    })
  }
  const unique = []
  for (const member of members) {
    if (!unique.some((row) => row.role === member.name || row.name === member.name)) unique.push(member)
  }
  const plateNote = items.find((item) => /base plate/i.test(item.text))
  const plateBits = items.filter((item) => /^(250|230|12mm base plate|12)$/i.test(item.text) || /12mm base plate/i.test(item.text))
  const boltNote = items.find((item) => /m16/i.test(item.text) && /expansion|bolt/i.test(item.text))
  const columnMarks = items.filter((item) => /^C1$/i.test(item.text)).length
  const bracingCount = items.filter((item) => /50\s*[x×]\s*50\s*[x×]\s*5.*brac|brac.*50\s*[x×]\s*50\s*[x×]\s*5/i.test(item.text)).length
  const figuredMm = [...new Set(items.map((item) => item.text).filter((text) => /^\d{4,5}$/.test(text)))]
  const figuredHeightsMm = [
    ...new Set(
      items
        .filter((item) => /^\d{4}$/.test(item.text) && Number(item.text) >= 2000 && Number(item.text) <= 3600)
        .filter((item) =>
          items.some(
            (other) =>
              Math.hypot(other.x - item.x, other.y - item.y) < 180 &&
              /column|stanchion|152x89|±\s*\d/i.test(other.text),
          ),
        )
        .map((item) => item.text),
    ),
  ]
  return {
    members: unique,
    columnMarks,
    bracingCount,
    figuredHeightsMm,
    figuredGridsMm: figuredMm.filter((text) => Number(text) >= 1000),
    plate: plateNote
      ? {
          size: plateBits.some((item) => item.text === "250") && plateBits.some((item) => item.text === "230")
            ? "250x230x12"
            : plateNote.text,
          thickness_mm: 12,
        }
      : null,
    bolts: boltNote
      ? {
          size: "M16",
          grade: /4\.8/.test(boltNote.text) ? "4.8" : "",
          perPlate: Number((boltNote.text.match(/(\d+)\s*M16/i) || [])[1]) || 4,
          note: boltNote.text,
        }
      : null,
    labels: [...new Set(items.map((item) => item.text).filter((text) => text.length > 2 && text.length < 60))],
  }
}

export async function steelGaFromPdfBytes(bytes) {
  const pages = await pdfTextPagesFromBytes(bytes)
  return memberTableFromTextPages(pages)
}

export function mergeGaMembersIntoExtraction(extracted = {}, ga = {}) {
  const next = { ...extracted, members: [...(extracted.members || [])] }
  const labels = new Set([...(next.labels || []), ...(ga.labels || [])])
  for (const member of ga.members || []) {
    labels.add(member.label || member.name)
    const exists = next.members.some((row) => {
      const hay = `${row.name || ""} ${row.size || ""}`.toLowerCase()
      return hay.includes(String(member.name || "").toLowerCase()) || (member.mark && hay.includes(String(member.mark).toLowerCase()))
    })
    if (!exists) {
      next.members.push({
        name: member.mark ? `${member.mark} ${member.name}` : member.name,
        size: member.size,
        kind: "steel",
        orientation: member.orientation,
        note: "Listed on the drawing member table.",
        suggestion: "",
        assumed: true,
        status: "ASSUMED",
        basis: `${member.label || member.name} is written on the drawing${member.size ? ` as ${member.size}` : ""}.`,
        runs: [],
      })
    } else {
      next.members = next.members.map((row) => {
        const hay = `${row.name || ""}`.toLowerCase()
        if (!hay.includes(String(member.name || "").toLowerCase()) && !(member.mark && hay.includes(String(member.mark).toLowerCase()))) {
          return row
        }
        return {
          ...row,
          size: row.size || member.size,
          mark: row.mark || member.mark,
        }
      })
    }
  }
  if (ga.columnMarks >= 4) {
    next.members = next.members.map((row) => {
      if (!/column|stanchion|c1/i.test(`${row.name || ""} ${row.mark || ""}`)) return row
      const qty = Number(row.qty) || 0
      return qty >= ga.columnMarks ? row : { ...row, qty: ga.columnMarks, assumed: row.assumed || !(row.runs || []).length }
    })
  }
  if (ga.plate) {
    const plateBasis = `Base plate detail ${ga.plate.size}${ga.columnMarks ? ` × ${ga.columnMarks} C1 marks` : ""}.`
    if (!(next.plates || []).length) {
      next.plates = [
        {
          mark: "BP",
          size: ga.plate.size,
          qty: ga.columnMarks || 0,
          thickness_mm: ga.plate.thickness_mm,
          assumed: !(ga.columnMarks > 0),
          basis: plateBasis,
        },
      ]
    } else {
      next.plates = next.plates.map((plate) => ({
        ...plate,
        mark: plate.mark && !/base plate/i.test(plate.mark) ? plate.mark : "BP",
        size: /\d+\s*[x×]\s*\d+/.test(plate.size || "") ? plate.size : ga.plate.size,
        qty: Math.max(Number(plate.qty) || 0, ga.columnMarks || 0),
        thickness_mm: plate.thickness_mm || ga.plate.thickness_mm,
        basis: plate.basis || plateBasis,
      }))
    }
  }
  if (ga.bolts) {
    const plates = Number(next.plates?.[0]?.qty) || ga.columnMarks || 0
    const boltBasis = `${ga.bolts.note}. ${plates} plates × ${ga.bolts.perPlate || 4}.`
    if (!(next.bolts || []).length) {
      next.bolts = [
        {
          grade: ga.bolts.grade,
          size: ga.bolts.size,
          note: ga.bolts.note,
          qty: plates * (ga.bolts.perPlate || 4),
          assumed: false,
          basis: boltBasis,
        },
      ]
    } else {
      next.bolts = next.bolts.map((bolt) => ({
        ...bolt,
        grade: bolt.grade || ga.bolts.grade,
        size: bolt.size || ga.bolts.size,
        note: /expansion/i.test(ga.bolts.note || "") ? ga.bolts.note : bolt.note || ga.bolts.note,
        qty: Math.max(Number(bolt.qty) || 0, plates * (ga.bolts.perPlate || 4)),
        assumed: false,
        basis: bolt.basis && /expansion|m16/i.test(bolt.basis) ? bolt.basis : boltBasis,
      }))
    }
  }
  if ((ga.figuredHeightsMm || []).length) {
    next.members = next.members.map((row) => {
      if (!/column|stanchion|c1/i.test(`${row.name || ""} ${row.mark || ""}`)) return row
      const heights = ga.figuredHeightsMm.join(", ")
      const basis = row.basis || row.note || ""
      return {
        ...row,
        assumed: true,
        status: "ASSUMED",
        basis: /height/i.test(basis) ? basis : `${basis ? `${basis}. ` : ""}Figured column heights on the drawing: ${heights} mm.`.trim(),
      }
    })
  }
  next.labels = [...labels]
  next.gaFigures = {
    columnMarks: ga.columnMarks || next.gaFigures?.columnMarks || 0,
    bracingCount: ga.bracingCount || next.gaFigures?.bracingCount || 0,
    figuredHeightsMm: (ga.figuredHeightsMm || []).length ? ga.figuredHeightsMm : next.gaFigures?.figuredHeightsMm || [],
    figuredGridsMm: (ga.figuredGridsMm || []).length ? ga.figuredGridsMm : next.gaFigures?.figuredGridsMm || [],
  }
  const hasRealFigures =
    (next.gaFigures.columnMarks || 0) >= 4 ||
    (next.gaFigures.figuredHeightsMm || []).length > 0 ||
    (next.gaFigures.figuredGridsMm || []).length > 0
  if (hasRealFigures) {
    next.members = next.members.map((row) => {
      const assumedByFortress =
        /Fortress used its own assumption/i.test(`${row.assumption || ""} ${row.basis || ""}`) ||
        (row.runs || []).some((run) => /^Assumed/i.test(String(run.where || "")))
      if (!assumedByFortress) return row
      return { ...row, runs: [], assumption: "", total: 0 }
    })
  }
  next.missing = [
    ...new Set([
      ...(next.missing || []),
      ...(ga.members || [])
        .filter((member) => /haunch|vertical brace/i.test(member.name))
        .map((member) => `${member.name} length assumed`),
      "roof overhangs",
    ]),
  ]
  return assumeMissingGaLengths(next)
}

function memberHasLength(member = {}) {
  const runs = Array.isArray(member.runs) ? member.runs : []
  return runs.some((run) => (Array.isArray(run.segments_m) ? run.segments_m : []).some((value) => Number(value) > 0) || Number(run.length_m) > 0)
}

function assumeMissingGaLengths(extracted = {}) {
  const figures = extracted.gaFigures || {}
  const heightsM = (figures.figuredHeightsMm || []).map((value) => Number(value) / 1000).filter((value) => value > 0)
  const gridsM = (figures.figuredGridsMm || []).map((value) => Number(value) / 1000).filter((value) => value >= 1)
  const avgHeight = heightsM.length ? round(heightsM.reduce((sum, value) => sum + value, 0) / heightsM.length, 3) : 3
  const longestGrid = gridsM.length ? Math.max(...gridsM) : 6
  const bay = gridsM.filter((value) => value < 10).sort((a, b) => b - a)[0] || longestGrid
  const members = (extracted.members || []).map((member) => {
    if (member.feature || member.kind === "feature" || memberHasLength(member)) return member
    const name = member.name || "Member"
    if (/column|stanchion|c1/i.test(`${name} ${member.mark || ""}`)) {
      const qty = Number(member.qty) || figures.columnMarks || 1
      const each = avgHeight
      const total = round(qty * each, 3)
      const assumption = `The measurement on ${name} was not clear enough. Fortress used its own assumption that each of the ${qty} columns takes the average of the figured heights ${heightsM.join(", ") || each} m, which is ${each} m, so ${qty} × ${each} = ${total} m.`
      return {
        ...member,
        qty,
        assumed: true,
        status: "ASSUMED",
        assumption,
        basis: assumption,
        runs: [{ where: "Assumed average column height", segments_m: [each], count: qty, parallel_to: null }],
      }
    }
    if (/brac/i.test(name) && !/vertical/i.test(name)) {
      const qty = figures.bracingCount || 2
      const each = round(Math.hypot(bay, avgHeight), 3)
      const total = round(qty * each, 3)
      const assumption = `The measurement on ${name} was not clear enough. Fortress used its own assumption that ${qty} roof braces each follow the diagonal of a ${bay} m bay and a ${avgHeight} m height, so each brace is ${each} m and ${qty} × ${each} = ${total} m.`
      return {
        ...member,
        qty,
        assumed: true,
        status: "ASSUMED",
        assumption,
        basis: assumption,
        runs: [{ where: "Assumed bracing diagonal", segments_m: [each], count: qty, parallel_to: null }],
      }
    }
    if (/haunch/i.test(name)) {
      const qty = Number(member.qty) || figures.columnMarks || 1
      const each = 1.5
      const total = round(qty * each, 3)
      const assumption = `The measurement on ${name} was not clear enough. Fortress used its own assumption that one haunch sits at each of the ${qty} columns and each haunch is 1.50 m long, so ${qty} × 1.50 = ${total} m.`
      return {
        ...member,
        qty,
        assumed: true,
        status: "ASSUMED",
        assumption,
        basis: assumption,
        runs: [{ where: "Assumed haunch length", segments_m: [each], count: qty, parallel_to: null }],
      }
    }
    if (/vertical/i.test(name)) {
      const qty = 4
      const each = avgHeight
      const total = round(qty * each, 3)
      const assumption = `The measurement on ${name} was not clear enough. Fortress used its own assumption that 4 vertical braces take the average column height ${each} m, so 4 × ${each} = ${total} m.`
      return {
        ...member,
        qty,
        assumed: true,
        status: "ASSUMED",
        assumption,
        basis: assumption,
        runs: [{ where: "Assumed vertical brace height", segments_m: [each], count: qty, parallel_to: null }],
      }
    }
    const qty = Number(member.qty) || 1
    const each = longestGrid
    const total = round(qty * each, 3)
    const doubled = /doubled/i.test(`${member.size || ""} ${member.note || ""} ${member.basis || ""}`)
    const costed = doubled ? round(total * 2, 3) : total
    const assumption = doubled
      ? `The measurement on ${name} was not clear enough. Fortress used its own assumption that this member follows the longest figured grid ${each} m, and the drawing says doubled, so ${qty} × ${each} × 2 = ${costed} m.`
      : `The measurement on ${name} was not clear enough. Fortress used its own assumption that this member follows the longest figured grid ${each} m, so ${qty} × ${each} = ${total} m.`
    return {
      ...member,
      qty,
      assumed: true,
      status: "ASSUMED",
      assumption,
      basis: assumption,
      runs: [{ where: "Assumed from longest figured grid", segments_m: [each], count: qty, parallel_to: null }],
    }
  })
  const withAssumptions = { ...extracted, members }
  return writeUnclearColumnAssumption(withAssumptions)
}

function memberLengthM(member = {}) {
  if (Number(member.total) > 0) return Number(member.total)
  const runs = Array.isArray(member.runs) ? member.runs : []
  return runs.reduce((sum, run) => {
    if (Number(run?.total) > 0) return sum + Number(run.total)
    const segments = Array.isArray(run?.segments_m) ? run.segments_m : run?.length_m != null ? [run.length_m] : []
    const each = segments.reduce((inner, value) => inner + (Number(value) || 0), 0)
    return sum + each * Math.max(1, Number(run?.count) || 1)
  }, 0)
}

function writeUnclearColumnAssumption(extracted = {}) {
  const figures = extracted.gaFigures || {}
  const heightsM = (figures.figuredHeightsMm || []).map((value) => Number(value) / 1000).filter((value) => value > 0)
  if (!heightsM.length) return extracted
  const avgHeight = round(heightsM.reduce((sum, value) => sum + value, 0) / heightsM.length, 3)
  const members = (extracted.members || []).map((member) => {
    if (!/column|stanchion|c1/i.test(`${member.name || ""} ${member.mark || ""}`)) return member
    const qty = Number(member.qty) || figures.columnMarks || 1
    const total = round(memberLengthM(member) || qty * avgHeight, 3)
    const each = qty > 0 ? round(total / qty, 3) : avgHeight
    const assumption = `The measurement on column stanchion (C1) was not clear enough. Fortress used its own assumption that each of the ${qty} columns takes the average of the figured heights ${heightsM.join(", ")} m, which is ${avgHeight} m, so ${qty} × ${each} = ${total} m.`
    return {
      ...member,
      qty,
      assumed: true,
      status: "ASSUMED",
      assumption,
      basis: assumption,
    }
  })
  return { ...extracted, members }
}

export function figuredGaPrompt(ga = {}) {
  const members = (ga.members || [])
    .map((member) => `${member.label || member.name}${member.size ? ` ${member.size}` : ""}`)
    .join("; ")
  const bits = [
    members ? `Member table: ${members}.` : "",
    ga.columnMarks ? `${ga.columnMarks} C1 marks are written on the plan.` : "",
    (ga.figuredHeightsMm || []).length ? `Figured heights: ${ga.figuredHeightsMm.join(", ")} mm.` : "",
    (ga.figuredGridsMm || []).length ? `Figured grid dimensions: ${ga.figuredGridsMm.join(", ")} mm.` : "",
    ga.plate ? `Base plate ${ga.plate.size}.` : "",
    ga.bolts ? ga.bolts.note : "",
    "Use those figured dimensions for costing lengths. Mark inferred lengths assumed true. Count doubled members twice. Keep haunches and vertical braces even if length is missing.",
  ]
  return bits.filter(Boolean).join(" ")
}

function plateKgEach(size = "", thicknessMm = null) {
  const nums = String(size).match(/\d+(?:\.\d+)?/g)?.map(Number) || []
  const thickness = thicknessMm || nums[2] || 0
  if (nums.length >= 2 && thickness > 0) {
    return round((nums[0] / 1000) * (nums[1] / 1000) * (thickness / 1000) * 7850, 2)
  }
  return 0
}

function rowStatus({ assumed, estimated, calculated, missingLength }) {
  return figureStatus({
    assumed: Boolean(assumed || missingLength),
    estimated: Boolean(estimated),
    calculated: Boolean(calculated),
    confirmed: !assumed && !estimated && !missingLength,
  })
}

function priceRowFromLibrary(library, fallbackKg) {
  return {
    libraryId: library?.id || "",
    unitWeight: library?.unitWeight || fallbackKg || 0,
    priceMin: library?.priceMin || 0,
    priceMax: library?.priceMax || 0,
    average_price: library?.average_price || 0,
    priceUnit: library?.priceUnit || "m",
    estimated: Boolean(library?.estimated),
    source: library ? `Zimbabwe structural steel library: ${library.name}` : "Drawing section, library match not found",
  }
}

export function steelScheduleFromExtraction(extracted = {}, pricing = {}) {
  if (
    Array.isArray(extracted?.steel_schedule) &&
    extracted.steel_schedule.length >= 4 &&
    /printed steel schedule/i.test(extracted.notes || "")
  ) {
    return extracted.steel_schedule
  }
  const takeoff = buildMemberTakeoff(extracted)
  const rows = []
  const members = takeoff?.members?.length ? takeoff.members : extracted.members || []
  members.forEach((member, index) => {
    if (member.feature || member.kind === "feature") return
    const name = member.name || `Member ${index + 1}`
    const size = member.size || ""
    const match = matchSteelLibrary(size, name)
    const library = match.item ? savedLibraryItem(match.item.id, pricing, "steel") : null
    const priced = priceRowFromLibrary(library, steelKgPerMetre(name, size))
    const runs = Array.isArray(member.runs) ? member.runs : []
    const runTotal = (run) => {
      if (Number(run?.total) > 0) return Number(run.total)
      const segments = Array.isArray(run?.segments_m) ? run.segments_m : run?.length_m != null ? [run.length_m] : []
      const each = segments.reduce((sum, value) => sum + (Number(value) || 0), 0)
      return each * Math.max(1, Number(run?.count) || 1)
    }
    const totalLengthM = round(member.total || runs.reduce((sum, run) => sum + runTotal(run), 0), 3)
    const qty = Number(member.qty) || runs.reduce((sum, run) => sum + (Number(run.count) || 1), 0) || 0
    const doubled = /doubled/i.test(`${size} ${member.note || ""} ${member.basis || ""}`)
    const alreadyDoubled = /both members|×\s*2|x\s*2|doubled counted/i.test(`${member.basis || ""} ${member.note || ""} ${runs.map((run) => run.where).join(" ")}`)
    const costedLengthM = doubled && totalLengthM > 0 && !alreadyDoubled ? round(totalLengthM * 2, 3) : totalLengthM
    const assumed = true
    const missingLength = !(costedLengthM > 0)
    const unitWeight = priced.unitWeight
    const proof = runs.length
      ? `${runs.map((run) => `${run.where}: ${runFormulaText(run)}`).join(" + ")}${doubled && !alreadyDoubled ? " · drawing says doubled, both members counted" : ""}`
      : missingLength
        ? "No figured length was confirmed for this member."
        : `${costedLengthM} m`
    rows.push({
      id: `ga-${index}-${String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      mark: member.mark || "",
      member: name,
      section: size || "No clear size",
      sectionUsed: match.assumedLabel || library?.name || size || name,
      qty: doubled && qty > 0 && !alreadyDoubled ? qty * 2 : qty,
      lengthEachM: qty > 0 && costedLengthM > 0 ? round(costedLengthM / (doubled && qty > 0 && !alreadyDoubled ? qty * 2 : qty), 3) : null,
      totalLengthM: costedLengthM,
      kind: "linear",
      unitWeight,
      weightEach: qty > 0 ? round((costedLengthM * unitWeight) / qty, 2) : 0,
      totalWeight: round(costedLengthM * unitWeight, 2),
      ...priced,
      unitWeight,
      status: rowStatus({ assumed, estimated: priced.estimated, missingLength }),
      assumed,
      basis:
        member.assumption ||
        member.basis ||
        member.note ||
        (runs.length ? runs.map((run) => `${run.where}: ${runFormulaText(run)}`).join("; ") : "Listed on the drawing.") +
          (match.assumedLabel ? ` ${match.assumedLabel}.` : ""),
      assumption: member.assumption || "",
      proof: member.assumption || proof,
      source: priced.source,
      doubled,
    })
  })
  ;(extracted.plates || []).forEach((plate, index) => {
    const size = plate.size || "Base plate"
    const match = matchSteelLibrary(size, "plate")
    const plateLibrary = /12/.test(size) ? savedLibraryItem("plate12", pricing, "steel") : /10/.test(size) ? savedLibraryItem("plate10", pricing, "steel") : null
    const library = match.item ? savedLibraryItem(match.item.id, pricing, "steel") : plateLibrary
    const kgEach = plateKgEach(size, plate.thickness_mm) || library?.unitWeight || 0
    const qty = Number(plate.qty) || 0
    const priced = priceRowFromLibrary(library, kgEach)
    rows.push({
      id: `ga-plate-${index}`,
      mark: plate.mark || "BP",
      member: "Base plate",
      section: size,
      sectionUsed: library?.name || size,
      qty,
      lengthEachM: null,
      totalLengthM: 0,
      kind: "plate",
      unitWeight: kgEach,
      weightEach: kgEach,
      totalWeight: round(qty * kgEach, 2),
      ...priced,
      unitWeight: kgEach,
      priceUnit: library?.priceUnit || "each",
      status: rowStatus({ assumed: Boolean(plate.assumed), estimated: priced.estimated, calculated: kgEach > 0 }),
      assumed: Boolean(plate.assumed),
      basis: plate.basis || `${qty} × ${size}`,
      proof: `${qty} plates × ${kgEach} kg each`,
      source: priced.source,
    })
  })
  ;(extracted.bolts || []).forEach((bolt, index) => {
    const size = `${bolt.size || ""} ${bolt.grade || ""}`.trim()
    const match = matchSteelLibrary(/expansion/i.test(`${bolt.grade} ${bolt.size} ${bolt.note || ""}`) ? "M16 expansion" : size, "bolt")
    const library =
      match.item ||
      (/expansion/i.test(`${bolt.note || ""} ${bolt.grade || ""} ${extracted.notes || ""}`) ? savedLibraryItem("anchor16", pricing, "steel") : null)
    const saved = library?.id ? savedLibraryItem(library.id, pricing, "steel") : library
    const qty = Number(bolt.qty) || 0
    const priced = priceRowFromLibrary(saved, saved?.unitWeight || 0)
    rows.push({
      id: `ga-bolt-${index}`,
      mark: "AB",
      member: /expansion/i.test(`${bolt.note || ""} ${saved?.name || ""}`) ? "Expansion bolt" : "Bolt",
      section: size || saved?.name || "Bolt",
      sectionUsed: saved?.name || size,
      qty,
      lengthEachM: null,
      totalLengthM: 0,
      kind: "bolt",
      unitWeight: priced.unitWeight,
      weightEach: priced.unitWeight,
      totalWeight: round(qty * priced.unitWeight, 2),
      ...priced,
      status: rowStatus({ assumed: Boolean(bolt.assumed), estimated: priced.estimated, calculated: qty > 0 }),
      assumed: Boolean(bolt.assumed),
      basis: bolt.basis || `${qty} × ${size}`,
      proof: bolt.basis || `${qty} bolts`,
      source: priced.source,
    })
  })
  return rows
}

export function steelGaExtraction(extracted = {}, pricing = {}) {
  const assumed = assumeMissingGaLengths(extracted)
  const steel_schedule = steelScheduleFromExtraction(assumed, pricing)
  return {
    ...assumed,
    drawing_type: assumed.drawing_type || assumed.drawingType || "steel_structure",
    source: "ga_read",
    steel_schedule,
    members: assumed.members || [],
    missing: assumed.missing || [],
    notes: extracted.notes || "Read from the steel drawing. Assumed and estimated figures are flagged.",
  }
}

export function steelTakeoffNeedsGeminiLengths(extracted = {}) {
  const members = Array.isArray(extracted?.members) ? extracted.members : []
  const steel = members.filter((member) => member && member.kind !== "feature")
  if (steel.length < 2) return true
  const withLength = steel.filter((member) => {
    const runs = Array.isArray(member.runs) ? member.runs : []
    return runs.some((run) => (Array.isArray(run.segments_m) ? run.segments_m : []).some((value) => Number(value) > 0) || Number(run.length_m) > 0)
  })
  return withLength.length < Math.min(3, steel.length)
}

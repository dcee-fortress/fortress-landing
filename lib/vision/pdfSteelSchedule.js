/** Read a printed steel member schedule from a PDF text layer. */

import { pdfTextPagesFromBytes } from "./pdfBendingText.js"
import { figureStatus, matchSteelLibrary, savedLibraryItem } from "../materialLibraries.js"

const textOf = (item) => String(item?.text || item?.str || "").trim()

const round = (value, places = 3) => {
  const factor = 10 ** places
  return Math.round((Number(value) || 0) * factor) / factor
}

function mmToM(raw) {
  const cleaned = String(raw || "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/max/i, "")
  if (!cleaned || cleaned === "-" || cleaned === "–") return null
  const number = Number(cleaned)
  if (!Number.isFinite(number) || number <= 0) return null
  return number >= 20 ? round(number / 1000, 3) : round(number, 3)
}

function pageItems(page) {
  return (page || [])
    .map((item) => ({ text: textOf(item), x: Number(item.x), y: Number(item.y) }))
    .filter((item) => item.text)
}

function columnValue(row, headers, name) {
  return row
    .filter((item) => {
      const nearest = Object.entries(headers).sort((a, b) => Math.abs(item.x - a[1]) - Math.abs(item.x - b[1]))[0]
      return nearest?.[0] === name
    })
    .sort((a, b) => a.x - b.x)
    .map((item) => item.text)
    .join(" ")
    .trim()
}

function parseQty(raw) {
  const text = String(raw || "").trim()
  if (/^\d+\s*\+\s*\d+$/.test(text)) return text.split("+").map((part) => Number(part.trim()))
  const number = Number(text)
  return Number.isFinite(number) && number > 0 ? [number] : []
}

function parseLengths(raw) {
  const text = String(raw || "").trim()
  if (!text || text === "-" || text === "–") return []
  return text.split("/").map((part) => mmToM(part)).filter((value) => value != null)
}

export function steelScheduleFromTextPages(pages) {
  const rows = []
  let notes = ""
  for (const page of pages || []) {
    const items = pageItems(page)
    const title = items.find((item) => /^STEEL SCHEDULE$/i.test(item.text))
    if (!title) continue
    const header = items.filter((item) => Math.abs(item.y - (title.y - 19)) < 8 || /^(Mark|Member|Section|No\.|Length)$/i.test(item.text))
    const markX = header.find((item) => item.text === "Mark")?.x ?? title.x
    const memberX = header.find((item) => item.text === "Member")?.x ?? markX + 23
    const sectionX = header.find((item) => item.text === "Section")?.x ?? memberX + 59
    const qtyX = header.find((item) => item.text === "No.")?.x ?? sectionX + 66
    const lengthX = header.find((item) => item.text === "Length")?.x ?? qtyX + 22
    const band = items.filter((item) => item.x >= markX - 8 && item.x <= lengthX + 70 && item.y < title.y - 8)
    const ys = [...new Set(band.map((item) => Math.round(item.y)))].sort((a, b) => b - a)
    for (const y of ys) {
      const row = band.filter((item) => Math.abs(item.y - y) <= 3)
      const headers = { mark: markX, member: memberX, section: sectionX, qty: qtyX, length: lengthX }
      const mark = columnValue(row, headers, "mark")
      if (!/^[A-Z]{1,3}\d*$/i.test(mark) || /^(Mark|No)$/i.test(mark)) continue
      const member = columnValue(row, headers, "member")
      const section = columnValue(row, headers, "section")
      const qtyRaw = columnValue(row, headers, "qty")
      const lengthRaw = columnValue(row, headers, "length")
      if (!member || !section) continue
      const qtys = parseQty(qtyRaw)
      const lengths = parseLengths(lengthRaw)
      const maxLength = /max/i.test(lengthRaw)
      if (qtys.length > 1 && lengths.length === qtys.length) {
        const labels = /jamb/i.test(member) ? ["Door jamb", "Door head"] : qtys.map((_, index) => `${member} ${index + 1}`)
        qtys.forEach((qty, index) => {
          rows.push({
            mark,
            member: labels[index] || member,
            section,
            qty,
            lengthEachM: lengths[index],
            maxLength,
            kind: "linear",
          })
        })
        continue
      }
      const plate = /plate|\bpl\b/i.test(`${member} ${section}`)
      const bolt = /bolt|holding/i.test(`${member} ${section}`)
      rows.push({
        mark,
        member,
        section,
        qty: qtys[0] || 0,
        lengthEachM: lengths[0] ?? null,
        maxLength,
        kind: plate ? "plate" : bolt ? "bolt" : "linear",
      })
    }
    const noteTitle = items.find((item) => /^STEEL NOTES$/i.test(item.text))
    if (noteTitle) {
      notes = items
        .filter((item) => item.x >= noteTitle.x - 8 && item.y < noteTitle.y && item.y > noteTitle.y - 90)
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((item) => item.text)
        .join(" ")
    }
  }
  return { rows, notes }
}

function qtyFor(rows, test) {
  return rows.filter((row) => test(row)).reduce((sum, row) => sum + (Number(row.qty) || 0), 0)
}

export function connectionBoltsFromNotes(rows, notes = "") {
  const extra = []
  const text = String(notes || "")
  const rafterBolts = text.match(/rafters?\s+bolted[^.]{0,40}?(\d+)\s*M16/i)
  const eavesBolts = text.match(/eaves beams?[^.]{0,40}?(\d+)\s*M16/i)
  const cleatBolts = text.match(/(\d+)\s*M12[\s\S]{0,40}each end/i)
  let m16 = 0
  if (rafterBolts) m16 += qtyFor(rows, (row) => /rafter/i.test(row.member)) * 2 * Number(rafterBolts[1])
  if (eavesBolts) m16 += qtyFor(rows, (row) => /eaves/i.test(row.member)) * 2 * Number(eavesBolts[1])
  if (m16 > 0) {
    extra.push({
      mark: "CB16",
      member: "Connection bolt",
      section: "M16 8.8",
      qty: m16,
      lengthEachM: null,
      kind: "bolt",
      estimated: true,
    })
  }
  if (cleatBolts) {
    const cleats = qtyFor(rows, (row) => /cleat/i.test(row.member))
    const m12 = cleats * Number(cleatBolts[1])
    if (m12 > 0) {
      extra.push({
        mark: "CB12",
        member: "Connection bolt",
        section: "M12 4.6",
        qty: m12,
        lengthEachM: null,
        kind: "bolt",
        estimated: true,
      })
    }
  }
  return extra
}

export function pricedSteelSchedule(parsed, pricing = {}) {
  const source = [...(parsed?.rows || []), ...connectionBoltsFromNotes(parsed?.rows || [], parsed?.notes || "")]
  return source.map((row, index) => {
    const match = matchSteelLibrary(row.section, row.member)
    const library = match.item ? savedLibraryItem(match.item.id, pricing, "steel") : null
    const qty = Number(row.qty) || 0
    const lengthEachM = row.lengthEachM
    const totalLengthM = lengthEachM != null ? round(qty * lengthEachM, 3) : 0
    const unitWeight = library?.unitWeight || 0
    const weightEach = row.kind === "linear" && lengthEachM != null ? round(lengthEachM * unitWeight, 2) : round(unitWeight, 2)
    const totalWeight = row.kind === "linear" ? round(totalLengthM * unitWeight, 2) : round(qty * unitWeight, 2)
    const status = figureStatus({
      assumed: Boolean(match.assumed),
      estimated: Boolean(row.estimated || library?.estimated),
      maxLength: Boolean(row.maxLength),
      calculated: row.kind === "plate" && /cap/i.test(row.member),
      confirmed: !match.assumed && !row.estimated,
    })
    return {
      ...row,
      id: `steel-${row.mark}-${index}`,
      sectionUsed: match.assumedLabel || library?.name || row.section,
      libraryId: library?.id || "",
      unitWeight,
      weightEach,
      totalLengthM,
      totalWeight,
      priceMin: library?.priceMin || 0,
      priceMax: library?.priceMax || 0,
      average_price: library?.average_price || 0,
      priceUnit: library?.priceUnit || (row.kind === "linear" ? "m" : "each"),
      status,
      assumed: Boolean(match.assumed),
    }
  })
}

export async function steelScheduleFromPdfBytes(bytes, pricing = {}) {
  const pages = await pdfTextPagesFromBytes(bytes)
  const parsed = steelScheduleFromTextPages(pages)
  if (parsed.rows.length < 4) return { rows: [], notes: parsed.notes, priced: [] }
  return { ...parsed, priced: pricedSteelSchedule(parsed, pricing) }
}

export function steelScheduleExtraction(parsed, pricing = {}) {
  const priced = parsed.priced?.length ? parsed.priced : pricedSteelSchedule(parsed, pricing)
  return {
    drawing_type: "steel_structure",
    source: "schedule_read",
    steel_schedule: priced,
    notes: parsed.notes || "Read from the printed steel schedule.",
    labels: priced.map((row) => `${row.mark} ${row.member}`),
    members: priced
      .filter((row) => row.kind === "linear" && row.totalLengthM > 0)
      .map((row) => ({
        name: `${row.mark} ${row.member}`,
        size: row.section,
        kind: "steel",
        orientation: /column/i.test(row.member) ? "vertical" : /brace/i.test(row.member) ? "diagonal" : "horizontal",
        note: row.status,
        suggestion: "",
        runs: [{ where: row.member, segments_m: [row.lengthEachM], count: row.qty, parallel_to: null }],
      })),
    missing: priced.filter((row) => row.assumed).map((row) => `${row.mark} section assumed`),
    conflicts: [],
    gemini_calls: 0,
  }
}

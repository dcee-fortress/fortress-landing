/** Bar bending schedule formulas. Length and weight are calculated from the printed quantity and cutting length. */

const UNIT_WEIGHT = { Y8: 0.395, Y10: 0.617, Y12: 0.888, Y16: 1.58, Y20: 2.469, Y25: 3.858, Y32: 6.313 }

const round = (value, places = 2) => {
  const factor = 10 ** places
  return Math.round((Number(value) || 0) * factor) / factor
}

function normalizeSize(raw) {
  const hit = String(raw || "").toUpperCase().match(/(\d{1,2})/)
  return hit ? `Y${hit[1]}` : ""
}

function unitWeight(size) {
  if (UNIT_WEIGHT[size]) return UNIT_WEIGHT[size]
  const dia = Number(String(size).replace(/\D/g, ""))
  return dia > 0 ? Math.round(((dia * dia) / 162) * 1000) / 1000 : 0
}

const text = (value) => String(value ?? "").trim()

export function buildBendingSchedule(extracted = {}) {
  const rows = Array.isArray(extracted?.bar_marks) ? extracted.bar_marks : []
  const marks = []
  for (const raw of rows) {
    const size = normalizeSize(raw?.size)
    const qty = Number(raw?.qty)
    const cutting = Number(raw?.cutting_mm)
    if (!/^Y\d{1,2}$/.test(size) || !(qty > 0) || !(cutting > 0)) continue
    const unitWeightKg = Number(raw?.unit_weight) > 0 ? Number(raw.unit_weight) : unitWeight(size)
    const lengthM = round((qty * cutting) / 1000, 2)
    const weightKg = round(lengthM * unitWeightKg, 2)
    marks.push({
      storey: text(raw.storey) || "Schedule",
      mark: text(raw.mark) || String(marks.length + 1),
      size,
      role: text(raw.role) || size,
      qty,
      cuttingMm: cutting,
      unitWeight: unitWeightKg,
      lengthM,
      weightKg,
      lengthFormula: `${qty} × ${cutting} / 1000`,
      weightFormula: `${lengthM.toFixed(2)} × ${unitWeightKg}`,
    })
  }
  if (!marks.length) return null

  const storeys = []
  for (const mark of marks) {
    let storey = storeys.find((item) => item.label === mark.storey)
    if (!storey) {
      storey = { label: mark.storey, marks: [], lengthM: 0, weightKg: 0 }
      storeys.push(storey)
    }
    storey.marks.push(mark)
    storey.lengthM = round(storey.lengthM + mark.lengthM, 2)
    storey.weightKg = round(storey.weightKg + mark.weightKg, 2)
  }

  const sizes = []
  for (const mark of marks) {
    let size = sizes.find((item) => item.size === mark.size)
    if (!size) {
      size = { size: mark.size, unitWeight: mark.unitWeight, storeyLengths: [], lengthM: 0, weightKg: 0 }
      sizes.push(size)
    }
    let part = size.storeyLengths.find((item) => item.storey === mark.storey)
    if (!part) {
      part = { storey: mark.storey, lengthM: 0 }
      size.storeyLengths.push(part)
    }
    part.lengthM = round(part.lengthM + mark.lengthM, 2)
    size.lengthM = round(size.lengthM + mark.lengthM, 2)
  }
  for (const size of sizes) {
    size.weightKg = round(size.lengthM * size.unitWeight, 2)
    size.lengthFormula = size.storeyLengths.map((part) => part.lengthM.toFixed(2)).join(" + ")
    size.marksFormula = marks
      .filter((mark) => mark.size === size.size)
      .map((mark) => `(${mark.qty}*${mark.cuttingMm}/1000)`)
      .join("+")
    size.weightFormula = `${size.lengthM.toFixed(2)} × ${size.unitWeight}`
  }
  sizes.sort((a, b) => Number(a.size.replace(/\D/g, "")) - Number(b.size.replace(/\D/g, "")))

  const totalLengthM = round(sizes.reduce((sum, size) => sum + size.lengthM, 0), 2)
  const totalWeightKg = round(sizes.reduce((sum, size) => sum + size.weightKg, 0), 2)
  return {
    marks,
    storeys,
    sizes,
    totalLengthM,
    totalWeightKg,
    explanation: text(extracted?.drawing_explanation),
  }
}

export function formatBendingSchedule(schedule) {
  if (!schedule?.marks?.length) return ""
  const lines = [
    "1. Formulas used for every bar mark",
    "Total length (m) = Quantity × Cutting length (mm) / 1000",
    "Total weight (kg) = Total length (m) × Unit weight (kg/m)",
    "",
    "Unit weights:",
    ...schedule.sizes.map((size) => `• ${size.size} = ${size.unitWeight} kg/m`),
    "",
    "2. Length formulas by storey and bar mark",
  ]
  for (const storey of schedule.storeys) {
    lines.push("", storey.label)
    for (const mark of storey.marks) {
      lines.push(
        `• Mark ${mark.mark}, ${mark.size} ${mark.role}: ${mark.lengthFormula} = ${mark.lengthM.toFixed(2)} m · ${mark.weightFormula} = ${mark.weightKg.toFixed(2)} kg`,
      )
    }
    lines.push(`Total ${storey.label}: ${storey.lengthM.toFixed(2)} m · ${storey.weightKg.toFixed(2)} kg`)
  }
  lines.push("", "3. Totals by bar size")
  for (const size of schedule.sizes) {
    lines.push(
      `• ${size.size}: ${size.lengthFormula} = ${size.lengthM.toFixed(2)} m · ${size.weightFormula} = ${size.weightKg.toFixed(2)} kg`,
    )
  }
  lines.push(
    `Grand total: ${schedule.sizes.map((size) => size.lengthM.toFixed(2)).join(" + ")} = ${schedule.totalLengthM.toFixed(2)} m`,
    `${schedule.sizes.map((size) => size.weightKg.toFixed(2)).join(" + ")} = ${schedule.totalWeightKg.toFixed(2)} kg`,
  )
  if (schedule.explanation) {
    lines.push("", "4. What this drawing shows", schedule.explanation)
  }
  return lines.join("\n")
}

export function answerBendingQuestion(question, schedule) {
  if (!schedule?.marks?.length) return ""
  const asked = String(question || "").toLowerCase()
  const sizeHit = asked.match(/\b([yr])\s*(\d{1,2})\b/)
  const size = sizeHit ? `${sizeHit[1].toUpperCase()}${sizeHit[2]}` : ""
  const storey = schedule.storeys.find((item) => asked.includes(item.label.toLowerCase().split(" ")[0]))
  if (size) {
    const row = schedule.sizes.find((item) => item.size === size)
    if (!row) return `I do not have ${size} on this drawing.`
    if (/\bkg|weight|mass\b/.test(asked)) {
      return `${size} is ${row.lengthM.toFixed(2)} m × ${row.unitWeight} kg/m = ${row.weightKg.toFixed(2)} kg.`
    }
    return `${size} is ${row.lengthFormula} = ${row.lengthM.toFixed(2)} m.`
  }
  if (storey) {
    return `${storey.label} is ${storey.lengthM.toFixed(2)} m and ${storey.weightKg.toFixed(2)} kg.`
  }
  if (/explain|what is|describe|drawing/.test(asked)) return formatBendingSchedule(schedule)
  if (/formula|how/.test(asked)) {
    return "Each mark uses Quantity × Cutting length (mm) / 1000 for length, then length × unit weight for mass."
  }
  if (/total|grand|overall/.test(asked)) {
    return `The drawing totals ${schedule.totalLengthM.toFixed(2)} m and ${schedule.totalWeightKg.toFixed(2)} kg.`
  }
  return ""
}

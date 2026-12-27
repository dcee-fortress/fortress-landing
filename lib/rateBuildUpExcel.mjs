/**
 * Excel copy of the rate build-up template.
 * Entered formulas stay as Excel formulas. Calculated cells use the same
 * relationships the template uses: fuel, plant, material, total, and rates.
 */

const QUANTITY_FORMAT = "#,##0.00"
const MONEY_FORMAT = "$#,##0.00"
const PERCENT_FORMAT = '0.00"%"'

const RATE_COLUMN_KEYS = new Set([
  "unit",
  "production",
  "rate",
  "overheads",
  "profit",
  "billRate",
  "billCost",
  "actualCost",
  "allowablePercentage",
  "allowableRate",
  "allowableCost",
])

const PLANT_COST_COLUMN_KEYS = new Set([
  "plantName",
  "fuelAllocated",
  "fuelPrice",
  "fuelCost",
  "plantHire",
  "plantCost",
  "laborCost",
  "materialDescription",
  "materialUnit",
  "materialQty",
  "unitPrice",
  "materialCost",
  "totalCost",
])

const TEXT_KEYS = new Set([
  "billNo",
  "activityDescription",
  "plantName",
  "materialDescription",
  "materialUnit",
  "unit",
])

const PERCENT_KEYS = new Set(["overheads", "profit", "allowablePercentage"])
const QUANTITY_KEYS = new Set(["fuelAllocated", "materialQty", "production"])

function isGrandTotalRow(row) {
  return Boolean(row?.isGrandTotal)
}

function isPlantSubRow(row) {
  if (isGrandTotalRow(row)) return false
  return Boolean(row?.isPlantSubRow || row?.parentId)
}

function parentHasPlantRows(rows, parentId) {
  if (!parentId) return false
  return rows.some((row) => isPlantSubRow(row) && row.parentId === parentId)
}

function shouldShowColumn(row, columnKey, rows) {
  if (row?.isBoqHeading) {
    return columnKey === "billNo" || columnKey === "activityDescription"
  }
  if (columnKey === "activityDescription") return true
  if (columnKey === "billNo") return !isPlantSubRow(row) && !isGrandTotalRow(row)
  if (isGrandTotalRow(row)) {
    return (
      columnKey === "plantCost" ||
      columnKey === "laborCost" ||
      columnKey === "materialCost" ||
      columnKey === "totalCost" ||
      RATE_COLUMN_KEYS.has(columnKey)
    )
  }
  const parentId = isPlantSubRow(row) ? row.parentId : row.id
  if (isPlantSubRow(row)) return PLANT_COST_COLUMN_KEYS.has(columnKey)
  if (parentHasPlantRows(rows, parentId) && !isPlantSubRow(row)) {
    return columnKey === "plantName" || PLANT_COST_COLUMN_KEYS.has(columnKey)
  }
  return true
}

function isFormula(value) {
  return typeof value === "string" && value.trim().startsWith("=")
}

function parseAmount(value) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  const parsed = Number(String(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : null
}

function evaluateMath(expression) {
  const sanitized = String(expression ?? "").replace(/\s/g, "")
  if (!sanitized || !/^[\d+\-*/().]+$/.test(sanitized)) return null
  try {
    const result = Function(`"use strict"; return (${sanitized})`)()
    return Number.isFinite(result) ? Math.round(result * 10000) / 10000 : null
  } catch {
    return null
  }
}

function round2(value) {
  return Math.round(value * 100) / 100
}

function round4(value) {
  return Math.round(value * 10000) / 10000
}

function columnLetter(index) {
  let n = index + 1
  let letters = ""
  while (n > 0) {
    const rem = (n - 1) % 26
    letters = String.fromCharCode(65 + rem) + letters
    n = Math.floor((n - 1) / 26)
  }
  return letters
}

function sheetName(title) {
  const name = String(title || "Rate build up").replace(/[\\/?*[\]:]/g, " ").trim()
  return (name || "Rate build up").slice(0, 31)
}

export function sanitizeExportFilename(value, fallback = "table") {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return normalized || fallback
}

function inputSource(row, rows, key) {
  const ownRaw = row?.[key] ?? ""
  const ownFormula = row?.[`${key}Formula`] ?? ""
  if (!isGrandTotalRow(row) || !RATE_COLUMN_KEYS.has(key) || String(ownRaw).trim() !== "") {
    return { raw: ownRaw, formula: ownFormula }
  }
  const parent = rows.find((item) => item.id === row.parentId)
  if (!parent) return { raw: ownRaw, formula: ownFormula }
  return {
    raw: parent[key] ?? "",
    formula: String(ownFormula).trim() === "" ? parent[`${key}Formula`] ?? "" : ownFormula,
  }
}

function inputNumber(row, rows, key) {
  const source = inputSource(row, rows, key)
  if (isFormula(source.formula)) return evaluateMath(String(source.formula).trim().slice(1))
  return parseAmount(source.raw)
}

function dailyRate(cost, production) {
  if (production != null && production > 0) {
    if (cost == null) return null
    return round4(cost / production)
  }
  if (production === 0 && cost != null && cost > 0) return "N/A"
  if (production === 0 && (cost === 0 || cost == null)) return 0
  return null
}

function percentOf(base, percent) {
  if (typeof base !== "number" || percent == null) return null
  return round2(base * (Number(percent) / 100))
}

function detailCosts(row, rows) {
  const fuelAllocated = inputNumber(row, rows, "fuelAllocated")
  const fuelPrice = inputNumber(row, rows, "fuelPrice")
  const fuelCost =
    fuelAllocated == null || fuelPrice == null ? null : round2(fuelAllocated * fuelPrice)
  const plantHire = inputNumber(row, rows, "plantHire")
  const plantCost =
    fuelCost == null && plantHire == null ? null : round2((fuelCost ?? 0) + (plantHire ?? 0))
  const laborCost = inputNumber(row, rows, "laborCost")
  const materialQty = inputNumber(row, rows, "materialQty")
  const unitPrice = inputNumber(row, rows, "unitPrice")
  const materialCost =
    unitPrice == null ? null : materialQty == null ? unitPrice : round2(materialQty * unitPrice)
  const totalCost =
    laborCost == null && plantCost == null && materialCost == null
      ? null
      : round2((laborCost ?? 0) + (plantCost ?? 0) + (materialCost ?? 0))
  return { fuelCost, plantCost, laborCost, materialCost, totalCost }
}

function isSubcontractorSheet(columns) {
  const keys = new Set((columns || []).map((column) => column.key))
  return keys.has("allowableRate") && !keys.has("allowablePercentage")
}

function ratePlusPercent(base, percent) {
  if (typeof base !== "number" || !Number.isFinite(base)) return null
  const pct = Number(percent)
  const applied = Number.isFinite(pct) ? pct : 0
  return round2(base + (base * applied) / 100)
}

function rateFigures(totalCost, production, overheads, profit, allowable, subcontractor = false) {
  const rate = dailyRate(totalCost, production)
  if (subcontractor) {
    const directRate = typeof rate === "number" ? rate : null
    const allowableRate = ratePlusPercent(directRate, overheads)
    const billRate = ratePlusPercent(allowableRate, profit)
    const billCost =
      typeof billRate === "number" && typeof production === "number" ? round2(billRate * production) : null
    const allowableCost =
      typeof allowableRate === "number" && typeof production === "number"
        ? round2(allowableRate * production)
        : null
    return { rate, actualCost: totalCost, billRate, billCost, allowableRate, allowableCost }
  }
  const overheadsAmount = percentOf(totalCost, overheads)
  const profitAmount = percentOf(totalCost, profit)
  const billBase =
    totalCost == null && overheadsAmount == null && profitAmount == null
      ? null
      : (totalCost ?? 0) + (overheadsAmount ?? 0) + (profitAmount ?? 0)
  const billRate = dailyRate(billBase, production)
  const billCost =
    typeof billRate === "number" && typeof production === "number" ? round2(billRate * production) : null
  const allowableRate = typeof billRate === "number" ? percentOf(billRate, allowable) : null
  const allowableCost = typeof billCost === "number" ? percentOf(billCost, allowable) : null
  return { rate, actualCost: totalCost, billRate, billCost, allowableRate, allowableCost }
}

function sumNumbers(values) {
  let any = false
  let total = 0
  for (const value of values) {
    if (typeof value !== "number" || !Number.isFinite(value)) continue
    any = true
    total += value
  }
  return any ? round2(total) : null
}

function resolvedFor(row, rows, subcontractor = false) {
  if (isGrandTotalRow(row)) {
    const costRows = rows.filter(
      (item) => item.id === row.parentId || (isPlantSubRow(item) && item.parentId === row.parentId)
    )
    const costs = costRows.map((item) => detailCosts(item, rows))
    const totals = {
      plantCost: sumNumbers(costs.map((item) => item.plantCost)),
      laborCost: sumNumbers(costs.map((item) => item.laborCost)),
      materialCost: sumNumbers(costs.map((item) => item.materialCost)),
      totalCost: sumNumbers(costs.map((item) => item.totalCost)),
    }
    return {
      ...totals,
      ...rateFigures(
        totals.totalCost,
        inputNumber(row, rows, "production"),
        inputNumber(row, rows, "overheads"),
        inputNumber(row, rows, "profit"),
        inputNumber(row, rows, "allowablePercentage"),
        subcontractor
      ),
    }
  }
  const costs = detailCosts(row, rows)
  return {
    ...costs,
    ...rateFigures(
      costs.totalCost,
      inputNumber(row, rows, "production"),
      inputNumber(row, rows, "overheads"),
      inputNumber(row, rows, "profit"),
      inputNumber(row, rows, "allowablePercentage"),
      subcontractor
    ),
  }
}

function addr(columns, key, excelRow) {
  const index = columns.findIndex((column) => column.key === key)
  if (index < 0) return null
  return `${columnLetter(index)}${excelRow}`
}

function sumRef(columns, key, excelRowNumbers) {
  const letterIndex = columns.findIndex((column) => column.key === key)
  if (letterIndex < 0 || excelRowNumbers.length === 0) return null
  const letter = columnLetter(letterIndex)
  const ordered = [...excelRowNumbers].sort((left, right) => left - right)
  const contiguous = ordered.every((value, index) => index === 0 || value === ordered[index - 1] + 1)
  if (contiguous) return `${letter}${ordered[0]}:${letter}${ordered[ordered.length - 1]}`
  return ordered.map((value) => `${letter}${value}`).join(",")
}

function rateFormula(total, production) {
  return `IF(${production}="","",IF(AND(${production}=0,N(${total})>0),"N/A",IF(${production}=0,0,IF(${total}="","",ROUND(${total}/${production},4)))))`
}

function billRateFormula(total, production, overheads, profit) {
  const overheadsAmount = `IF(OR(${total}="",${overheads}=""),0,ROUND(${total}*${overheads}/100,2))`
  const profitAmount = `IF(OR(${total}="",${profit}=""),0,ROUND(${total}*${profit}/100,2))`
  const base = `(${total}+${overheadsAmount}+${profitAmount})`
  return `IF(OR(${total}="",${production}=""),"",IF(AND(${production}=0,${base}>0),"N/A",IF(${production}=0,0,ROUND(${base}/${production},4))))`
}

function billCostFormula(billRate, production) {
  return `IF(OR(${billRate}="",${billRate}="N/A",${production}=""),"",ROUND(${billRate}*${production},2))`
}

function percentFormula(base, percent) {
  return `IF(OR(${base}="",${base}="N/A",${percent}=""),"",ROUND(${base}*${percent}/100,2))`
}

function subAllowableRateFormula(rate, overheads) {
  return `IF(OR(${rate}="",${rate}="N/A"),"",ROUND(${rate}*(1+IF(${overheads}="",0,${overheads})/100),4))`
}

function subBillRateFormula(allowableRate, profit) {
  return `IF(OR(${allowableRate}="",${allowableRate}="N/A"),"",ROUND(${allowableRate}*(1+IF(${profit}="",0,${profit})/100),4))`
}

function computedFormula(key, columns, excelRow, groupRows) {
  const at = (name) => addr(columns, name, excelRow)
  const subcontractor = isSubcontractorSheet(columns)
  if (key === "fuelCost") {
    return `IF(OR(${at("fuelAllocated")}="",${at("fuelPrice")}=""),"",ROUND(${at("fuelAllocated")}*${at("fuelPrice")},2))`
  }
  if (key === "plantCost" && groupRows) {
    const ref = sumRef(columns, "plantCost", groupRows)
    return `IF(COUNT(${ref})=0,"",ROUND(SUM(${ref}),2))`
  }
  if (key === "plantCost") {
    return `IF(AND(${at("fuelCost")}="",${at("plantHire")}=""),"",ROUND(IF(${at("fuelCost")}="",0,${at("fuelCost")})+IF(${at("plantHire")}="",0,${at("plantHire")}),2))`
  }
  if (key === "laborCost" && groupRows) {
    const ref = sumRef(columns, "laborCost", groupRows)
    return `IF(COUNT(${ref})=0,"",ROUND(SUM(${ref}),2))`
  }
  if (key === "materialCost" && groupRows) {
    const ref = sumRef(columns, "materialCost", groupRows)
    return `IF(COUNT(${ref})=0,"",ROUND(SUM(${ref}),2))`
  }
  if (key === "materialCost") {
    return `IF(${at("unitPrice")}="","",IF(${at("materialQty")}="",${at("unitPrice")},ROUND(${at("materialQty")}*${at("unitPrice")},2)))`
  }
  if (key === "totalCost" && groupRows) {
    const ref = sumRef(columns, "totalCost", groupRows)
    return `IF(COUNT(${ref})=0,"",ROUND(SUM(${ref}),2))`
  }
  if (key === "totalCost") {
    return `IF(AND(${at("laborCost")}="",${at("plantCost")}="",${at("materialCost")}=""),"",ROUND(IF(${at("laborCost")}="",0,${at("laborCost")})+IF(${at("plantCost")}="",0,${at("plantCost")})+IF(${at("materialCost")}="",0,${at("materialCost")}),2))`
  }
  if (key === "actualCost") return `IF(${at("totalCost")}="","",${at("totalCost")})`
  if (key === "rate") return rateFormula(at("totalCost"), at("production"))
  if (key === "billRate" && subcontractor) return subBillRateFormula(at("allowableRate"), at("profit"))
  if (key === "billRate") return billRateFormula(at("totalCost"), at("production"), at("overheads"), at("profit"))
  if (key === "billCost") return billCostFormula(at("billRate"), at("production"))
  if (key === "allowableRate" && subcontractor) return subAllowableRateFormula(at("rate"), at("overheads"))
  if (key === "allowableRate") return percentFormula(at("billRate"), at("allowablePercentage"))
  if (key === "allowableCost" && subcontractor) return billCostFormula(at("allowableRate"), at("production"))
  if (key === "allowableCost") return percentFormula(at("billCost"), at("allowablePercentage"))
  return null
}

function numberFormat(key) {
  if (PERCENT_KEYS.has(key)) return PERCENT_FORMAT
  if (QUANTITY_KEYS.has(key)) return QUANTITY_FORMAT
  return MONEY_FORMAT
}

function enteredCell(raw, formula, key) {
  const formulaText = String(formula ?? "").trim()
  if (isFormula(formulaText)) {
    const body = formulaText.slice(1).replace(/\s/g, "")
    if (/^[\d+\-*/().]+$/.test(body)) {
      const value = evaluateMath(body)
      const cell = { t: "n", f: body, z: numberFormat(key) }
      if (typeof value === "number") cell.v = value
      return cell
    }
  }
  if (TEXT_KEYS.has(key)) {
    const text = String(raw ?? "").trim()
    return text && text !== "—" ? text : ""
  }
  const numeric = parseAmount(raw)
  if (numeric === null || String(raw ?? "").trim() === "") return ""
  return { t: "n", v: numeric, z: numberFormat(key) }
}

function calculatedCell(formula, value, key) {
  const cell = { f: formula, z: numberFormat(key) }
  if (value === "N/A") {
    cell.t = "s"
    cell.v = "N/A"
    return cell
  }
  cell.t = "n"
  if (typeof value === "number" && Number.isFinite(value)) cell.v = value
  return cell
}

const CALCULATED_KEYS = new Set([
  "fuelCost",
  "plantCost",
  "materialCost",
  "totalCost",
  "rate",
  "actualCost",
  "billRate",
  "billCost",
  "allowableRate",
  "allowableCost",
])

function cellFor(row, key, rows, columns, excelRow, groupRows) {
  if (!shouldShowColumn(row, key, rows)) return ""
  const subcontractor = isSubcontractorSheet(columns)
  if (isGrandTotalRow(row) && (key === "plantCost" || key === "laborCost" || key === "materialCost" || key === "totalCost")) {
    const formula = computedFormula(key, columns, excelRow, groupRows)
    return calculatedCell(formula, resolvedFor(row, rows, subcontractor)[key], key)
  }
  if (CALCULATED_KEYS.has(key)) {
    const formula = computedFormula(key, columns, excelRow, null)
    return calculatedCell(formula, resolvedFor(row, rows, subcontractor)[key], key)
  }
  const source = inputSource(row, rows, key)
  if (key === "activityDescription" && isGrandTotalRow(row)) return "Grand total"
  return enteredCell(source.raw, source.formula, key)
}

export function buildRateBuildUpAoa({ rows, columns, projectName } = {}) {
  const list = Array.isArray(rows) ? rows : []
  const cols = Array.isArray(columns) ? columns : []
  const aoa = [
    ["Rate build up template"],
    [`Project: ${projectName || "Project"}`],
    [],
    cols.map((column) => column.label),
  ]
  const placed = []
  let excelRow = 5
  for (const row of list) {
    placed.push({ row, excelRow })
    excelRow += 1
  }
  const rowNumberById = new Map(placed.map((item) => [item.row.id, item.excelRow]))

  for (const item of placed) {
    const groupRows = isGrandTotalRow(item.row)
      ? list
          .filter(
            (row) =>
              row.id === item.row.parentId ||
              (isPlantSubRow(row) && row.parentId === item.row.parentId)
          )
          .map((row) => rowNumberById.get(row.id))
          .filter((value) => Number.isFinite(value))
      : null
    aoa.push(
      cols.map((column) => cellFor(item.row, column.key, list, cols, item.excelRow, groupRows))
    )
  }

  return {
    aoa,
    columns: cols,
    headerRow: 4,
    lastRow: Math.max(4, excelRow - 1),
    sheetName: sheetName("Rate build up"),
  }
}

export async function exportRateBuildUpExcel({ rows, columns, projectName } = {}) {
  const list = Array.isArray(rows) ? rows : []
  if (list.length === 0) throw new Error("No rate build up rows to export yet.")
  const XLSX = await import("xlsx")
  const built = buildRateBuildUpAoa({ rows: list, columns, projectName })
  const sheet = XLSX.utils.aoa_to_sheet(built.aoa)
  sheet["!cols"] = built.columns.map((column) => ({
    wch: Math.min(42, Math.max(14, String(column.label || "").length + 2)),
  }))
  if (built.lastRow > built.headerRow) {
    const lastColumn = columnLetter(built.columns.length - 1)
    sheet["!autofilter"] = { ref: `A${built.headerRow}:${lastColumn}${built.lastRow}` }
  }
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, built.sheetName)
  const filename = [
    sanitizeExportFilename(projectName, "project"),
    "rate-build-up",
  ].join("-")
  XLSX.writeFile(workbook, `${filename}.xlsx`)
}

/** One line per activity or heading, in the same order as the rate build-up. */
export function productionReportLines(rows) {
  const lines = []
  for (const row of rows ?? []) {
    if (isPlantSubRow(row) || isGrandTotalRow(row)) continue
    const description = String(row?.activityDescription ?? "")
    if (!description.trim()) continue
    lines.push(description)
  }
  return lines
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function productionRowHeight(description) {
  const text = String(description)
  const wrappedLines = text.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 68)), 0)
  return Math.min(150, Math.max(18, wrappedLines * 16))
}

export function buildProductionReportFiles(descriptions) {
  const lines = Array.isArray(descriptions) ? descriptions : []
  const rows = [
    `<row r="1" ht="20" customHeight="1"><c r="A1" t="inlineStr"><is><t>Activity description</t></is></c><c r="B1" t="inlineStr"><is><t>Actual cost</t></is></c><c r="C1" t="inlineStr"><is><t>Production</t></is></c></row>`,
  ]
  lines.forEach((description, index) => {
    const excelRow = index + 2
    const height = productionRowHeight(description)
    rows.push(
      `<row r="${excelRow}" ht="${height}" customHeight="1"><c r="A${excelRow}" s="1" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(description)}</t></is></c></row>`
    )
  })
  const lastRow = Math.max(1, lines.length + 1)
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols><col min="1" max="1" width="78" customWidth="1"/><col min="2" max="2" width="18" customWidth="1"/><col min="3" max="3" width="18" customWidth="1"/></cols>
<sheetData>${rows.join("")}</sheetData>
<autoFilter ref="A1:C${lastRow}"/>
</worksheet>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="1"><fill><patternFill patternType="none"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>
</styleSheet>`
  return {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Production report" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": styles,
  }
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (~crc) >>> 0
}

function concatBytes(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function zipStored(files) {
  const encoder = new TextEncoder()
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = encoder.encode(name)
    const data = encoder.encode(text)
    const crc = crc32(data)
    const local = concatBytes([
      Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      uint32(crc),
      uint32(data.length),
      uint32(data.length),
      uint16(nameBytes.length),
      uint16(0),
      nameBytes,
      data,
    ])
    locals.push(local)
    centrals.push(concatBytes([
      Uint8Array.from([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      uint32(crc),
      uint32(data.length),
      uint32(data.length),
      uint16(nameBytes.length),
      uint16(0),
      uint16(0),
      uint16(0),
      uint16(0),
      uint32(0),
      uint32(offset),
      nameBytes,
    ]))
    offset += local.length
  }
  const central = concatBytes(centrals)
  const end = concatBytes([
    Uint8Array.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]),
    uint16(centrals.length),
    uint16(centrals.length),
    uint32(central.length),
    uint32(offset),
    uint16(0),
  ])
  return concatBytes([...locals, central, end])
}

function uint16(value) {
  return Uint8Array.from([value & 255, (value >> 8) & 255])
}

function uint32(value) {
  return Uint8Array.from([value & 255, (value >> 8) & 255, (value >> 16) & 255, (value >> 24) & 255])
}

export function buildProductionReportXlsx(descriptions) {
  return zipStored(buildProductionReportFiles(descriptions))
}

export async function exportProductionExcelReport({ rows, projectName } = {}) {
  const lines = productionReportLines(rows)
  if (lines.length === 0) throw new Error("No rate build up descriptions to export yet.")
  const bytes = buildProductionReportXlsx(lines)
  const filename = `${sanitizeExportFilename(projectName, "project")}-production-excel-report.xlsx`
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

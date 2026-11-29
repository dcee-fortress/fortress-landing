import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import {
  isGrandTotalRow,
  isPlantSubRow,
  RATE_BUILD_UP_COLUMNS,
  resolveActualCostAnalysisRow,
} from "@/lib/actualCostAnalysis"
import {
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  parsePlantCostAmount,
} from "@/lib/plantCostCalculations"
import { isFormula, evaluateFormula } from "@/lib/materialScheduleFormulas"
import { PDF_DARK_HEAD_STYLES, PDF_PAGE_MARGIN, createHeadColumnAlignment } from "@/lib/pdfTable"

const MONEY_KEYS = new Set([
  "fuelPrice",
  "fuelCost",
  "plantHire",
  "plantCost",
  "laborCost",
  "unitPrice",
  "materialCost",
  "totalCost",
])

const RATE_KEYS = new Set(["rate", "billRate", "allowableRate"])

const LEFT_KEYS = new Set([
  "billNo",
  "activityDescription",
  "plantName",
  "materialDescription",
  "materialUnit",
  "unit",
])

/** User-entered build-up fields — empty means the BOQ row has not been filled yet. */
const FILL_KEYS = [
  "production",
  "laborCost",
  "fuelAllocated",
  "fuelPrice",
  "plantHire",
  "plantName",
  "materialDescription",
  "materialQty",
  "unitPrice",
  "overheads",
  "profit",
  "allowablePercentage",
]

function cellHasEntry(row, key) {
  const formula = row?.[`${key}Formula`]
  if (isFormula(formula)) return true
  const raw = row?.[key]
  if (raw == null) return false
  const text = String(raw).trim()
  if (!text || text === "—" || text === "0") return false
  if (isFormula(text)) return true
  const amount = parsePlantCostAmount(text)
  if (amount != null) return amount !== 0
  return true
}

function activityHasBuildUpEntries(row) {
  return FILL_KEYS.some((key) => cellHasEntry(row, key))
}

/**
 * Keep only rows the user has filled on Rate build up.
 * Empty BOQ skeleton rows are omitted. Plant / grand-total rows stay only with a filled parent.
 */
export function filterFilledRateBuildUpRows(rows = []) {
  const list = Array.isArray(rows) ? rows : []
  const filledActivityIds = new Set()

  list.forEach((row) => {
    if (isGrandTotalRow(row) || isPlantSubRow(row)) return
    if (activityHasBuildUpEntries(row)) filledActivityIds.add(row.id)
  })

  if (!filledActivityIds.size) return []

  return list.filter((row) => {
    if (isGrandTotalRow(row) || isPlantSubRow(row)) {
      return filledActivityIds.has(row.parentId)
    }
    return filledActivityIds.has(row.id)
  })
}

function resolveCellNumber(row, resolved, column) {
  if (column.computed) {
    const value = resolved?.[column.key]
    if (value == null || value === "") return null
    return Number(value)
  }
  const formula = row?.[`${column.key}Formula`]
  if (isFormula(formula)) {
    const evaluated = evaluateFormula(formula)
    if (evaluated != null) return Number(evaluated)
  }
  const raw = row?.[column.key]
  if (isFormula(raw)) {
    const evaluated = evaluateFormula(raw)
    if (evaluated != null) return Number(evaluated)
  }
  return parsePlantCostAmount(raw)
}

function pdfCell(row, resolved, column) {
  if (column.percent) {
    const text = String(row[column.key] ?? "").trim().replace("%", "")
    return text ? `${text}%` : ""
  }

  if (column.computed || RATE_KEYS.has(column.key) || MONEY_KEYS.has(column.key)) {
    const value = resolveCellNumber(row, resolved, column)
    if (value == null || Number.isNaN(value)) return ""
    if (RATE_KEYS.has(column.key)) return formatMaterialRate(value)
    if (MONEY_KEYS.has(column.key) || column.computed) return formatMaterialCurrencyAmount(value)
  }

  if (column.numeric) {
    const value = resolveCellNumber(row, resolved, column)
    return value == null || Number.isNaN(value) ? "" : formatMaterialAmount(value)
  }

  const text = String(row[column.key] ?? "").trim()
  if (isFormula(text)) {
    const evaluated = evaluateFormula(text)
    if (evaluated != null) return String(evaluated)
  }
  return text || ""
}

function safePdfName(projectName) {
  return (
    String(projectName || "rate-build-up")
      .toLowerCase()
      .replace(/[^\w\-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "rate-build-up"
  )
}

/** Clear, readable autoTable PDF — only filled rows, answers not formulas. */
function buildRateBuildUpPdfFromRows({ projectName, rows }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3" })
  const columns = RATE_BUILD_UP_COLUMNS
  const leftIndexes = columns
    .map((column, index) => (LEFT_KEYS.has(column.key) ? index : -1))
    .filter((index) => index >= 0)
  const filled = filterFilledRateBuildUpRows(rows)

  doc.setFont("helvetica", "bold")
  doc.setFontSize(16)
  doc.setTextColor(24, 24, 27)
  doc.text("Rate build up", PDF_PAGE_MARGIN, 14)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(11)
  doc.setTextColor(60)
  doc.text(String(projectName || "Project"), PDF_PAGE_MARGIN, 21)
  doc.setTextColor(0)

  const body = filled.map((row) => {
    const resolved = resolveActualCostAnalysisRow(row)
    return columns.map((column) => pdfCell(row, resolved, column))
  })

  autoTable(doc, {
    startY: 28,
    head: [columns.map((column) => column.label)],
    body: body.length ? body : [["No filled Rate build up rows yet."]],
    margin: { left: 8, right: 8 },
    styles: {
      fontSize: 9,
      cellPadding: 2.2,
      valign: "middle",
      overflow: "linebreak",
      textColor: [24, 24, 27],
      lineColor: [200, 200, 200],
      lineWidth: 0.2,
      minCellHeight: 8,
      fontStyle: "bold",
    },
    headStyles: {
      ...PDF_DARK_HEAD_STYLES,
      fontSize: 8,
      cellPadding: 2.4,
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    bodyStyles: {
      textColor: [24, 24, 27],
      fontStyle: "bold",
    },
    alternateRowStyles: {
      fillColor: [250, 250, 250],
    },
    didParseCell: (data) => {
      createHeadColumnAlignment(leftIndexes)(data)
      if (data.section === "body") {
        data.cell.styles.textColor = [24, 24, 27]
        data.cell.styles.fontStyle = "bold"
        data.cell.styles.fontSize = 9
      }
    },
  })

  return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
}

/**
 * Export Rate build up PDF with only filled entries and clearly visible figures.
 * Uses autoTable (not a screen capture) so answers stay sharp and empty rows stay out.
 */
export async function buildRateBuildUpPdf({ projectName, rows }) {
  return buildRateBuildUpPdfFromRows({ projectName, rows })
}

export async function exportRateBuildUpPdf({ projectName, rows, mode = "download" }) {
  const { doc, filename } = await buildRateBuildUpPdf({ projectName, rows })
  const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
  await saveOrShareJsPdf(
    doc,
    filename,
    mode === "whatsapp" ? "whatsapp" : "download",
    `Rate build up — ${projectName || "Rodcroft"}`
  )
}

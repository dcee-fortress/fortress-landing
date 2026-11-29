import { jsPDF } from "jspdf"
import {
  isGrandTotalRow,
  isPlantSubRow,
  parentHasPlantRows,
  PLANT_COST_COLUMN_KEYS,
  RATE_BUILD_UP_COLUMNS,
  RATE_COLUMN_KEYS,
  resolveActualCostAnalysisRow,
  resolveGrandTotalRow,
} from "@/lib/actualCostAnalysis"
import {
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  parsePlantCostAmount,
} from "@/lib/plantCostCalculations"
import { isFormula, evaluateFormula } from "@/lib/materialScheduleFormulas"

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

const PLANT_FILL_KEYS = ["plantName", "fuelAllocated", "fuelPrice", "plantHire", "plantCost", "laborCost", "materialQty", "unitPrice", "materialDescription"]

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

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

function plantRowHasEntries(row) {
  return PLANT_FILL_KEYS.some((key) => cellHasEntry(row, key))
}

/**
 * Keep only rows the user has filled on Rate build up.
 * Empty BOQ skeleton rows and empty plant add-on rows are omitted.
 * Parents stay when any plant / grand-total child has entries.
 */
export function filterFilledRateBuildUpRows(rows = []) {
  const list = Array.isArray(rows) ? rows : []
  const filledActivityIds = new Set()

  list.forEach((row) => {
    if (isPlantSubRow(row)) {
      if (plantRowHasEntries(row) && row.parentId) filledActivityIds.add(row.parentId)
      return
    }
    if (isGrandTotalRow(row)) {
      if (activityHasBuildUpEntries(row) && row.parentId) filledActivityIds.add(row.parentId)
      return
    }
    if (activityHasBuildUpEntries(row)) filledActivityIds.add(row.id)
  })

  if (!filledActivityIds.size) return []

  return list.filter((row) => {
    if (isPlantSubRow(row)) {
      return filledActivityIds.has(row.parentId) && plantRowHasEntries(row)
    }
    if (isGrandTotalRow(row)) {
      return filledActivityIds.has(row.parentId)
    }
    return filledActivityIds.has(row.id)
  })
}

/** Mirror ActualCostAnalysisView.shouldShowColumn so the PDF matches the live grid. */
function shouldShowColumn(row, columnKey, rows) {
  if (columnKey === "activityDescription") return true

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
  const inPlantMode = parentHasPlantRows(rows, parentId)

  if (isPlantSubRow(row)) {
    return PLANT_COST_COLUMN_KEYS.has(columnKey)
  }

  if (inPlantMode) {
    return columnKey === "plantName" || PLANT_COST_COLUMN_KEYS.has(columnKey)
  }

  return true
}

function groupCostRows(rows, parentId) {
  return (rows ?? []).filter(
    (row) => row.id === parentId || (isPlantSubRow(row) && row.parentId === parentId)
  )
}

/** Match the live grid: grand totals sum the parent + plant cost rows. */
function resolveForPdf(row, rows) {
  if (isGrandTotalRow(row)) {
    return resolveGrandTotalRow(row, groupCostRows(rows, row.parentId))
  }
  return resolveActualCostAnalysisRow(row)
}

function formatEntryDisplay(columnKey, value) {
  if (isFormula(value)) {
    const evaluated = evaluateFormula(value)
    if (evaluated != null) {
      if (columnKey === "production" || columnKey === "fuelAllocated" || columnKey === "materialQty") {
        return formatMaterialAmount(evaluated)
      }
      return formatMaterialCurrencyAmount(evaluated)
    }
    return String(value)
  }
  const numeric = parsePlantCostAmount(value)
  if (numeric === null) return String(value ?? "")
  if (columnKey === "production" || columnKey === "fuelAllocated" || columnKey === "materialQty") {
    return formatMaterialAmount(numeric)
  }
  return formatMaterialCurrencyAmount(numeric)
}

function computedDisplay(row, key) {
  if (key === "fuelCost" || key === "plantCost" || key === "totalCost" || key === "laborCost" || key === "materialCost") {
    if (row[key] === null || row[key] === undefined) {
      if (key === "laborCost" && row.resolvedLaborCost != null) {
        return formatMaterialCurrencyAmount(row.resolvedLaborCost)
      }
      if (key === "materialCost" && row.resolvedMaterialCost != null) {
        return formatMaterialCurrencyAmount(row.resolvedMaterialCost)
      }
      return "—"
    }
    return formatMaterialCurrencyAmount(row[key])
  }
  if (key === "rate" || key === "billRate" || key === "allowableRate") {
    return formatMaterialRate(row[key])
  }
  return "—"
}

/** Same visible answer the live Rate build up cell shows. */
function displayCell(row, resolved, column, rows) {
  if (!shouldShowColumn(row, column.key, rows)) return "—"

  const grand = isGrandTotalRow(row)
  const plantSub = isPlantSubRow(row)

  if (column.key === "activityDescription") {
    if (grand) return "Grand total"
    if (plantSub) return "└ plant"
    return String(row.activityDescription ?? "").trim() || "—"
  }

  if (column.key === "billNo") {
    if (grand || plantSub) return "—"
    return String(row.billNo ?? "").trim() || "—"
  }

  if (grand) {
    if (
      column.key === "plantCost" ||
      column.key === "laborCost" ||
      column.key === "materialCost" ||
      column.key === "totalCost" ||
      column.key === "rate" ||
      column.key === "billRate" ||
      column.key === "allowableRate"
    ) {
      return computedDisplay(resolved, column.key)
    }
  }

  if (column.computed || column.key === "materialCost") {
    return computedDisplay(resolved, column.key)
  }

  if (column.percent) {
    const formula = row[`${column.key}Formula`]
    if (isFormula(formula)) {
      const evaluated = evaluateFormula(formula)
      if (evaluated != null) return `${evaluated}%`
    }
    const text = String(row[column.key] ?? "").trim().replace("%", "")
    return text ? `${text}%` : ""
  }

  if (column.numeric) {
    const formula = row[`${column.key}Formula`]
    if (isFormula(formula)) return formatEntryDisplay(column.key, formula)
    return formatEntryDisplay(column.key, row[column.key])
  }

  const formula = row[`${column.key}Formula`]
  if (isFormula(formula)) {
    const evaluated = evaluateFormula(formula)
    if (evaluated != null) return String(evaluated)
  }
  const text = String(row[column.key] ?? "").trim()
  if (isFormula(text)) {
    const evaluated = evaluateFormula(text)
    if (evaluated != null) return String(evaluated)
  }
  return text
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

function cellAlign(column) {
  return column.align === "left" ? "left" : "right"
}

function cellFontWeight(row, column, text) {
  if (isGrandTotalRow(row)) return "700"
  if (column.key === "billRate") return "700"
  if (column.computed || column.numeric || column.percent) {
    return text && text !== "—" ? "600" : "400"
  }
  return "400"
}

function rowBackground(row) {
  if (isGrandTotalRow(row)) return "#fffbeb"
  if (isPlantSubRow(row)) return "#fafafa"
  return "#ffffff"
}

function activityCellStyle(row) {
  if (isGrandTotalRow(row)) {
    return "font-weight:700;color:#18181b;font-size:13px;"
  }
  if (isPlantSubRow(row)) {
    return "font-weight:400;color:#a1a1aa;font-size:12px;"
  }
  return "font-weight:500;color:#18181b;font-size:13px;"
}

/**
 * Off-screen HTML table that mirrors the live Rate build up interface
 * (same columns, plant / grand-total visibility, row colors).
 */
function buildRateBuildUpCaptureHost({ projectName, rows }) {
  const filled = filterFilledRateBuildUpRows(rows)
  const host = document.createElement("div")
  host.setAttribute("data-rate-build-up-pdf", "true")
  host.style.cssText = [
    "position:fixed",
    "left:0",
    "top:0",
    "width:2200px",
    "background:#ffffff",
    "color:#18181b",
    "padding:28px 24px 32px",
    "box-sizing:border-box",
    "z-index:2147483646",
    "pointer-events:none",
    "font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif",
  ].join(";")

  const headCells = RATE_BUILD_UP_COLUMNS.map(
    (column) =>
      `<th style="background:#18181b;color:#ffffff;padding:12px 10px;font-size:12px;font-weight:600;text-align:${cellAlign(column)};border-bottom:2px solid #18181b;white-space:nowrap;vertical-align:middle;">${escapeHtml(column.label)}</th>`
  ).join("")

  const bodyRows = filled
    .map((row) => {
      const resolved = resolveForPdf(row, filled)
      const bg = rowBackground(row)
      const cells = RATE_BUILD_UP_COLUMNS.map((column) => {
        const text = displayCell(row, resolved, column, filled)
        const align = cellAlign(column)
        const weight = cellFontWeight(row, column, text)
        const isActivity = column.key === "activityDescription"
        const isPlantName = column.key === "plantName"
        const extra = isActivity
          ? activityCellStyle(row)
          : `font-weight:${weight};color:#18181b;font-size:${column.key === "billRate" ? "14px" : "12.5px"};`
        const width = isActivity
          ? "min-width:22rem;max-width:36rem;"
          : isPlantName
            ? "min-width:11rem;max-width:16rem;"
            : "white-space:nowrap;"
        return `<td style="background:${bg};padding:12px 10px;border-bottom:1px solid #e4e4e7;text-align:${align};vertical-align:top;font-variant-numeric:tabular-nums;${width}${extra}">${escapeHtml(text)}</td>`
      }).join("")
      return `<tr>${cells}</tr>`
    })
    .join("")

  host.innerHTML = `
    <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#71717a;font-weight:600;">Rate build up template</p>
    <h1 style="margin:0 0 18px;font-size:26px;font-weight:700;letter-spacing:-0.02em;color:#18181b;">${escapeHtml(projectName || "Project")}</h1>
    <table style="width:100%;min-width:2100px;border-collapse:collapse;background:#ffffff;">
      <thead><tr>${headCells}</tr></thead>
      <tbody>${bodyRows || `<tr><td colspan="${RATE_BUILD_UP_COLUMNS.length}" style="padding:24px;color:#71717a;">No filled Rate build up rows yet.</td></tr>`}</tbody>
    </table>
    <p style="margin:16px 0 0;font-size:12px;color:#52525b;line-height:1.45;">Plant cost = fuel cost + plant hire. Material cost = material qty × unit price. Total cost = labour + plant + material. Actual rate = Total ÷ Daily production. Rates sit on Grand total.</p>
  `

  return { host, filled }
}

async function captureHost(host) {
  const html2canvas = (await import("html2canvas-pro")).default
  document.body.appendChild(host)
  try {
    const width = Math.max(host.scrollWidth, host.offsetWidth, 2100)
    const height = Math.max(host.scrollHeight, host.offsetHeight, 1)
    return await html2canvas(host, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: "#ffffff",
      logging: false,
      scrollX: 0,
      scrollY: 0,
      x: 0,
      y: 0,
      width,
      height,
      windowWidth: width,
      windowHeight: height,
    })
  } finally {
    host.remove()
  }
}

function buildPdfFromCanvas(canvas, projectName) {
  // Wide landscape page so every Rate build up column and figure stays fully visible.
  const pxPerMm = 96 / 25.4
  const marginMm = 8
  const contentWidthMm = canvas.width / (2 * pxPerMm)
  const pageWidth = Math.max(420, contentWidthMm + marginMm * 2)
  const naturalHeight = (canvas.height / canvas.width) * pageWidth + marginMm * 2
  const pageHeight = Math.min(297, Math.max(210, naturalHeight))
  const format = [pageWidth, pageHeight]

  const doc = new jsPDF({
    orientation: "l",
    unit: "mm",
    format,
    compress: true,
  })

  const usableWidth = pageWidth - marginMm * 2
  const usableHeight = pageHeight - marginMm * 2
  const imgWidth = usableWidth
  const imgHeight = (canvas.height * imgWidth) / canvas.width
  const imageData = canvas.toDataURL("image/jpeg", 0.95)

  let heightLeft = imgHeight
  let position = marginMm

  doc.addImage(imageData, "JPEG", marginMm, position, imgWidth, imgHeight, undefined, "FAST")
  heightLeft -= usableHeight

  while (heightLeft > 4) {
    position -= usableHeight
    doc.addPage(format, "l")
    doc.addImage(imageData, "JPEG", marginMm, position, imgWidth, imgHeight, undefined, "FAST")
    heightLeft -= usableHeight
  }

  return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
}

/** Exact visual twin of the live Rate build up grid — filled rows only. */
async function buildRateBuildUpPdfFromRows({ projectName, rows }) {
  if (typeof document === "undefined") {
    throw new Error("Rate build up PDF export runs in the browser.")
  }

  const filledCheck = filterFilledRateBuildUpRows(rows)
  if (!filledCheck.length) {
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3" })
    doc.setFont("helvetica", "bold")
    doc.setFontSize(16)
    doc.text("Rate build up", 8, 14)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(11)
    doc.text(String(projectName || "Project"), 8, 21)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.text("No filled Rate build up rows yet.", 8, 36)
    return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
  }

  const { host } = buildRateBuildUpCaptureHost({ projectName, rows })
  const canvas = await captureHost(host)
  return buildPdfFromCanvas(canvas, projectName)
}

/**
 * Export Rate build up PDF that looks like the live interface.
 * Only filled activity / plant / grand-total rows are included.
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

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

const PLANT_FILL_KEYS = [
  "plantName",
  "fuelAllocated",
  "fuelPrice",
  "plantHire",
  "plantCost",
  "laborCost",
  "materialQty",
  "unitPrice",
  "materialDescription",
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

function plantRowHasEntries(row) {
  return PLANT_FILL_KEYS.some((key) => cellHasEntry(row, key))
}

/**
 * Keep only rows the user has filled on Rate build up.
 * Empty BOQ skeleton rows and empty plant add-on rows are omitted.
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

/** Row ids that should appear on the PDF (filled activities + their plant/grand rows). */
export function getFilledRateBuildUpRowIds(rows = []) {
  return new Set(filterFilledRateBuildUpRows(rows).map((row) => row.id))
}

function pdfCell(row, resolved, column) {
  if (column.percent) {
    const text = String(row[column.key] ?? "").trim().replace("%", "")
    return text ? `${text}%` : "—"
  }

  if (column.computed || RATE_KEYS.has(column.key) || MONEY_KEYS.has(column.key)) {
    let value = column.computed ? resolved?.[column.key] : null
    if (value == null || value === "") {
      const formula = row?.[`${column.key}Formula`]
      if (isFormula(formula)) value = evaluateFormula(formula)
      else if (isFormula(row?.[column.key])) value = evaluateFormula(row[column.key])
      else value = parsePlantCostAmount(row?.[column.key])
    }
    if (value == null || value === "" || Number.isNaN(Number(value))) return "—"
    if (RATE_KEYS.has(column.key)) return formatMaterialRate(value)
    return formatMaterialCurrencyAmount(value)
  }

  if (column.numeric) {
    const formula = row?.[`${column.key}Formula`]
    const value = isFormula(formula)
      ? evaluateFormula(formula)
      : isFormula(row?.[column.key])
        ? evaluateFormula(row[column.key])
        : parsePlantCostAmount(row?.[column.key])
    return value == null ? "—" : formatMaterialAmount(value)
  }

  const text = String(row[column.key] ?? "").trim()
  return text || "—"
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

/** Fallback autoTable PDF when the live template node is not available. */
function buildRateBuildUpPdfFromRows({ projectName, rows, columns = RATE_BUILD_UP_COLUMNS }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3" })
  const leftIndexes = columns
    .map((column, index) => (LEFT_KEYS.has(column.key) ? index : -1))
    .filter((index) => index >= 0)
  const filled = filterFilledRateBuildUpRows(rows)

  doc.setFontSize(16)
  doc.text("Rate build up", PDF_PAGE_MARGIN, 14)
  doc.setFontSize(11)
  doc.setTextColor(80)
  doc.text(String(projectName || "Project"), PDF_PAGE_MARGIN, 21)
  doc.setTextColor(0)

  if (!filled.length) {
    doc.setFont("helvetica", "bold")
    doc.setFontSize(12)
    doc.text("No filled Rate build up rows yet.", PDF_PAGE_MARGIN, 36)
    return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
  }

  const body = filled.map((row) => {
    const resolved = resolveActualCostAnalysisRow(row)
    return columns.map((column) => pdfCell(row, resolved, column))
  })

  autoTable(doc, {
    startY: 28,
    head: [columns.map((column) => column.label)],
    body,
    margin: { left: 8, right: 8 },
    styles: { fontSize: 7, cellPadding: 1.2, valign: "middle", overflow: "linebreak" },
    headStyles: PDF_DARK_HEAD_STYLES,
    didParseCell: createHeadColumnAlignment(leftIndexes),
  })

  return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
}

const UNSUPPORTED_COLOR = /(oklch|oklab|lab|lch|color-mix|color\(|light-dark|hwb)\(/i

function cssColorToRgb(value) {
  if (!value || value === "none" || value === "transparent") return value
  if (!UNSUPPORTED_COLOR.test(value)) return value
  try {
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext("2d")
    if (!ctx) return "#18181b"
    ctx.fillStyle = "#000000"
    ctx.fillStyle = value
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    if (a === 0) return "transparent"
    return `rgb(${r}, ${g}, ${b})`
  } catch {
    return "#18181b"
  }
}

function prepareCloneForCapture(cloned, width) {
  cloned.querySelectorAll(".no-print").forEach((node) => node.remove())
  cloned.querySelectorAll("[data-pdf-hide='true']").forEach((node) => node.remove())

  cloned.style.backgroundColor = "#ffffff"
  cloned.style.color = "#18181b"
  cloned.style.width = `${width}px`
  cloned.style.maxWidth = "none"
  cloned.style.minWidth = `${width}px`
  cloned.style.overflow = "visible"
  cloned.style.height = "auto"
  cloned.style.maxHeight = "none"
  cloned.style.position = "static"
  cloned.style.transform = "none"

  cloned.querySelectorAll("*").forEach((node) => {
    if (node.nodeType !== 1) return
    const style = window.getComputedStyle(node)
    node.style.overflow = "visible"
    node.style.maxHeight = "none"
    node.style.boxShadow = "none"
    node.style.textShadow = "none"
    node.style.backdropFilter = "none"
    node.style.position = node.style.position === "sticky" || style.position === "sticky" ? "static" : node.style.position
    if (style.position === "sticky") {
      node.style.position = "static"
      node.style.top = "auto"
    }

    const color = cssColorToRgb(style.color)
    const backgroundColor = cssColorToRgb(style.backgroundColor)
    const borderColor = cssColorToRgb(style.borderColor)
    if (color) node.style.color = color
    if (backgroundColor && backgroundColor !== "transparent") node.style.backgroundColor = backgroundColor
    if (borderColor && borderColor !== "transparent") node.style.borderColor = borderColor

    // Replace inputs with plain text so answers paint exactly like the template values.
    if (node.tagName === "INPUT" || node.tagName === "TEXTAREA") {
      const text = node.value ?? ""
      const span = cloned.ownerDocument.createElement("div")
      const align = style.textAlign || "left"
      const weight = style.fontWeight || "400"
      const size = style.fontSize || "14px"
      span.textContent = text
      span.style.cssText = [
        `text-align:${align}`,
        `font-weight:${weight}`,
        `font-size:${size}`,
        `color:${color || "#18181b"}`,
        "white-space:pre-wrap",
        "word-break:break-word",
        "font-variant-numeric:tabular-nums",
        "line-height:1.35",
        "padding:2px 0",
      ].join(";")
      node.replaceWith(span)
    }
  })
}

/**
 * Temporarily hide empty rows on the live template, then restore after capture.
 */
export function prepareTemplateForPdfCapture(element, filledRowIds) {
  if (!element) return () => {}
  const restored = []

  const remember = (node) => {
    if (!node || node.nodeType !== 1) return
    restored.push([node, node.style.cssText])
  }

  // Unlock overflow so the full wide table is painted.
  let walk = element
  while (walk && walk !== document.documentElement) {
    remember(walk)
    walk.style.overflow = "visible"
    walk.style.height = "auto"
    walk.style.maxHeight = "none"
    walk = walk.parentElement
  }

  element.querySelectorAll("tbody tr[data-row-id]").forEach((tr) => {
    const id = tr.getAttribute("data-row-id")
    if (!id || filledRowIds.has(id)) return
    remember(tr)
    tr.style.display = "none"
    tr.setAttribute("data-pdf-hide", "true")
  })

  element.querySelectorAll(".no-print").forEach((node) => {
    remember(node)
    node.style.display = "none"
  })

  return () => {
    restored.forEach(([node, cssText]) => {
      node.style.cssText = cssText
      if (node.hasAttribute?.("data-pdf-hide")) node.removeAttribute("data-pdf-hide")
    })
  }
}

async function captureTemplateNode(element) {
  const html2canvas = (await import("html2canvas-pro")).default
  const width = Math.max(element.scrollWidth, element.offsetWidth, 2100)
  const height = Math.max(element.scrollHeight, element.offsetHeight, 1)

  return html2canvas(element, {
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
    ignoreElements: (node) =>
      Boolean(node.classList?.contains("no-print") || node.getAttribute?.("data-pdf-hide") === "true"),
    onclone: (_doc, cloned) => prepareCloneForCapture(cloned, width),
  })
}

function buildPdfFromCanvas(canvas, projectName) {
  const pxPerMm = 96 / 25.4
  const margin = 8
  const headerH = 18
  const contentWidthMm = canvas.width / (2 * pxPerMm)
  const pageWidth = Math.max(420, contentWidthMm + margin * 2)
  const naturalHeight = (canvas.height / canvas.width) * pageWidth + headerH + margin
  const pageHeight = Math.min(297, Math.max(210, naturalHeight))
  const format = [pageWidth, pageHeight]

  const doc = new jsPDF({
    orientation: "l",
    unit: "mm",
    format,
    compress: true,
  })

  doc.setFont("helvetica", "bold")
  doc.setFontSize(14)
  doc.setTextColor(24, 24, 27)
  doc.text("Rate build up", margin, 10)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(10)
  doc.setTextColor(82, 82, 91)
  doc.text(String(projectName || "Project"), margin, 15)
  doc.setTextColor(0)

  const usableW = pageWidth - margin * 2
  const usableH = pageHeight - headerH - margin
  const imgW = usableW
  const imgH = (canvas.height * imgW) / canvas.width
  const imageData = canvas.toDataURL("image/jpeg", 0.95)

  let heightLeft = imgH
  let position = headerH
  let page = 0

  while (heightLeft > 0) {
    if (page > 0) {
      doc.addPage(format, "l")
      position = margin
    }
    doc.addImage(imageData, "JPEG", margin, position, imgW, imgH, undefined, "FAST")
    heightLeft -= page === 0 ? usableH : pageHeight - margin * 2
    position -= page === 0 ? usableH : pageHeight - margin * 2
    page += 1
    if (page > 40) break
  }

  return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
}

/**
 * Build a PDF that looks exactly like the on-screen Rate build-up template
 * by capturing the live table (WYSIWYG). Only filled rows are shown.
 */
export async function buildRateBuildUpPdf({ projectName, rows, templateElement, filledRowIds, columns }) {
  const filename = `${safePdfName(projectName)}-rate-build-up.pdf`
  const ids = filledRowIds instanceof Set ? filledRowIds : getFilledRateBuildUpRowIds(rows)

  if (templateElement && typeof document !== "undefined" && ids.size > 0) {
    const restore = prepareTemplateForPdfCapture(templateElement, ids)
    try {
      // Let the browser apply display:none before painting.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const canvas = await captureTemplateNode(templateElement)
      return buildPdfFromCanvas(canvas, projectName)
    } catch {
      /* fall through to row-based PDF */
    } finally {
      restore()
    }
  }

  return buildRateBuildUpPdfFromRows({ projectName, rows, columns })
}

export async function exportRateBuildUpPdf({
  projectName,
  rows,
  mode = "download",
  templateElement,
  filledRowIds,
  columns,
}) {
  const { doc, filename } = await buildRateBuildUpPdf({
    projectName,
    rows,
    templateElement,
    filledRowIds,
    columns,
  })
  const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
  await saveOrShareJsPdf(
    doc,
    filename,
    mode === "whatsapp" ? "whatsapp" : "download",
    `Rate build up — ${projectName || "Rodcroft"}`
  )
}

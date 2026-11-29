import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { RATE_BUILD_UP_COLUMNS, resolveActualCostAnalysisRow } from "@/lib/actualCostAnalysis"
import {
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  parsePlantCostAmount,
} from "@/lib/plantCostCalculations"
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

function pdfCell(row, resolved, column) {
  if (column.percent) {
    const text = String(row[column.key] ?? "").trim().replace("%", "")
    return text ? `${text}%` : "—"
  }

  if (column.computed || RATE_KEYS.has(column.key) || MONEY_KEYS.has(column.key)) {
    const value = column.computed ? resolved[column.key] : parsePlantCostAmount(row[column.key])
    if (value == null || value === "") return "—"
    if (RATE_KEYS.has(column.key)) return formatMaterialRate(value)
    if (MONEY_KEYS.has(column.key)) return formatMaterialCurrencyAmount(value)
  }

  if (column.numeric) {
    const value = parsePlantCostAmount(row[column.key])
    return value == null ? "—" : formatMaterialAmount(value)
  }

  const text = String(row[column.key] ?? "").trim()
  return text || "—"
}

function safePdfName(projectName) {
  return String(projectName || "rate-build-up")
    .toLowerCase()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "rate-build-up"
}

/** Fallback autoTable PDF when the live template node is not available. */
function buildRateBuildUpPdfFromRows({ projectName, rows }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3" })
  const columns = RATE_BUILD_UP_COLUMNS
  const leftIndexes = columns
    .map((column, index) => (LEFT_KEYS.has(column.key) ? index : -1))
    .filter((index) => index >= 0)

  doc.setFontSize(16)
  doc.text("Rate build up", PDF_PAGE_MARGIN, 14)
  doc.setFontSize(11)
  doc.setTextColor(80)
  doc.text(String(projectName || "Project"), PDF_PAGE_MARGIN, 21)
  doc.setTextColor(0)

  const body = (rows ?? []).map((row) => {
    const resolved = resolveActualCostAnalysisRow(row)
    return columns.map((column) => pdfCell(row, resolved, column))
  })

  autoTable(doc, {
    startY: 28,
    head: [columns.map((column) => column.label)],
    body: body.length ? body : [["No BOQ rows yet."]],
    margin: { left: 8, right: 8 },
    styles: { fontSize: 7, cellPadding: 1.2, valign: "middle", overflow: "linebreak" },
    headStyles: PDF_DARK_HEAD_STYLES,
    didParseCell: createHeadColumnAlignment(leftIndexes),
  })

  return { doc, filename: `${safePdfName(projectName)}-rate-build-up.pdf` }
}

async function captureTemplateNode(element) {
  const html2canvas = (await import("html2canvas-pro")).default
  const restored = []
  const unlock = (node) => {
    if (!node || node.nodeType !== 1) return
    restored.push([node, node.style.cssText])
    node.style.overflow = "visible"
    node.style.height = "auto"
    node.style.maxHeight = "none"
  }
  let walk = element
  while (walk && walk !== document.documentElement) {
    unlock(walk)
    walk = walk.parentElement
  }
  element.querySelectorAll("*").forEach(unlock)

  const width = Math.max(element.scrollWidth, element.offsetWidth, 1200)
  const height = Math.max(element.scrollHeight, element.offsetHeight, 1)

  try {
    return await html2canvas(element, {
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
      ignoreElements: (node) => node.classList?.contains("no-print"),
      onclone: (_doc, cloned) => {
        cloned.querySelectorAll(".no-print").forEach((node) => node.remove())
        cloned.style.backgroundColor = "#ffffff"
        cloned.style.width = `${width}px`
        cloned.style.maxWidth = "none"
        cloned.style.overflow = "visible"
      },
    })
  } finally {
    restored.forEach(([node, cssText]) => {
      node.style.cssText = cssText
    })
  }
}

/**
 * Build a PDF that looks exactly like the on-screen Rate build-up template
 * by capturing the live table (WYSIWYG). Falls back to autoTable if needed.
 */
export async function buildRateBuildUpPdf({ projectName, rows, templateElement }) {
  const filename = `${safePdfName(projectName)}-rate-build-up.pdf`

  if (templateElement && typeof document !== "undefined") {
    try {
      const canvas = await captureTemplateNode(templateElement)
      const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a3" })
      const pageWidth = doc.internal.pageSize.getWidth()
      const pageHeight = doc.internal.pageSize.getHeight()
      const margin = 8
      const headerH = 16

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
          doc.addPage()
          position = margin
        }
        doc.addImage(imageData, "JPEG", margin, position, imgW, imgH, undefined, "FAST")
        heightLeft -= page === 0 ? usableH : pageHeight - margin * 2
        position -= page === 0 ? usableH : pageHeight - margin * 2
        page += 1
        if (page > 40) break
      }

      return { doc, filename }
    } catch {
      /* fall through to row-based PDF */
    }
  }

  return buildRateBuildUpPdfFromRows({ projectName, rows })
}

export async function exportRateBuildUpPdf({ projectName, rows, mode = "download", templateElement }) {
  const { doc, filename } = await buildRateBuildUpPdf({ projectName, rows, templateElement })
  const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
  await saveOrShareJsPdf(
    doc,
    filename,
    mode === "whatsapp" ? "whatsapp" : "download",
    `Rate build up — ${projectName || "Rodcroft"}`
  )
}

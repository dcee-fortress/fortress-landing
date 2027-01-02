import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import { formatBoqRate, parseBoqRateInput } from "@/lib/boqData"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import {
  PDF_DARK_HEAD_STYLES,
  PDF_PAGE_MARGIN,
  PDF_TABLE_MARGINS,
  createHeadColumnAlignment,
} from "@/lib/pdfTable"

const TABLE_OPTIONS = {
  margin: PDF_TABLE_MARGINS,
  styles: { fontSize: 10, cellPadding: 4, valign: "middle", overflow: "linebreak" },
  headStyles: { fillColor: [6, 95, 70], textColor: 255, fontStyle: "bold" },
  columnStyles: {
    0: { halign: "left", cellWidth: 14 },
    1: { halign: "left", cellWidth: 57 },
    2: { halign: "left", cellWidth: 12 },
    3: { halign: "right", cellWidth: 21 },
    4: { halign: "right", cellWidth: 25 },
    5: { halign: "right", cellWidth: 25 },
    6: { halign: "right", cellWidth: 25 },
  },
  didParseCell: createHeadColumnAlignment([0, 1]),
}

function addBoqHeader(doc, { title, projectName, lines }) {
  doc.setFontSize(18)
  doc.setTextColor(0)
  doc.text(title, PDF_PAGE_MARGIN, 18)
  doc.setFontSize(11)
  doc.setTextColor(80)
  doc.text(projectName, PDF_PAGE_MARGIN, 26)

  lines.forEach((line, index) => {
    doc.text(line, PDF_PAGE_MARGIN, 34 + index * 6)
  })

  doc.setTextColor(0)
  return 34 + lines.length * 6 + 6
}

function formatQuantity(value) {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  if (!Number.isFinite(number)) return String(value)
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(number)
}

function buildBoqBody(items) {
  return items.map((item) => {
    const billRate = parseBoqRateInput(item.billRate)
    const allowableRate = parseBoqRateInput(item.allowableRate)
    const quantity = parseBoqRateInput(item.quantity)
    const billCost = formatBoqRate(calculateBoqBillCost(billRate, quantity))
    const allowableCost = formatBoqRate(calculateBoqBillCost(allowableRate, quantity))
    return [
      item.itemNo || "—",
      item.itemName || "—",
      item.unit || "—",
      formatQuantity(item.quantity),
      formatBoqRate(item.allowableRate),
      allowableCost,
      formatBoqRate(item.billRate),
      billCost,
    ]
  })
}

function buildRateAnalysisBody(rows) {
  return rows.map((row) => [
    row.boqItemName !== "—"
      ? `${row.activityDescription}\n(BOQ: ${row.boqItemName})`
      : row.activityDescription,
    formatBoqRate(row.actualRate),
    formatBoqRate(row.allowableRate),
    formatBoqRate(row.billRate ?? row.boqRate),
    row.variance === null ? "—" : formatBoqRate(row.variance),
  ])
}

function createBoqPdf({ projectName, boq }) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" })
  const lines = [
    boq.fileName ? `Source file: ${boq.fileName}` : "Source: uploaded BOQ",
    `Items: ${boq.items.length}`,
    boq.uploadedAt ? `Uploaded: ${new Date(boq.uploadedAt).toLocaleString()}` : "",
  ].filter(Boolean)

  const startY = addBoqHeader(doc, {
    title: boq.name || "Bill of Quantities",
    projectName,
    lines,
  })

  if (!boq.items.length) {
    doc.setFontSize(11)
    doc.text("No BOQ items found.", PDF_PAGE_MARGIN, startY)
    return doc
  }

  autoTable(doc, {
    startY,
    head: [["Bill No.", "Description", "Unit", "BOQ quantity", "Allowable rate", "Allowable cost", "Bill rate", "Bill cost"]],
    body: buildBoqBody(boq.items),
    ...TABLE_OPTIONS,
  })

  return doc
}

function createRateAnalysisPdf({ projectName, boq, periodLabel, fileLabel, rows }) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })
  const startY = addBoqHeader(doc, {
    title: `${boq.name} — Rate Analysis`,
    projectName,
    lines: [
      `Period: ${fileLabel} (${periodLabel})`,
      boq.fileName ? `Reference BOQ: ${boq.fileName}` : `Reference BOQ: ${boq.name}`,
      `Rows: ${rows.length}`,
    ],
  })

  if (!rows.length) {
    doc.setFontSize(11)
    doc.text("No rate analysis rows for this period.", PDF_PAGE_MARGIN, startY)
    return doc
  }

  autoTable(doc, {
    startY,
    head: [["Activity description", "ACTUAL RATE", "Allowable rate", "Bill rate", "Variance"]],
    body: buildRateAnalysisBody(rows),
    margin: PDF_TABLE_MARGINS,
    styles: { fontSize: 9, cellPadding: 3, valign: "middle", overflow: "linebreak" },
    headStyles: PDF_DARK_HEAD_STYLES,
    columnStyles: {
      0: { halign: "left", cellWidth: 90 },
      1: { halign: "right", cellWidth: 32 },
      2: { halign: "right", cellWidth: 34 },
      3: { halign: "right", cellWidth: 32 },
      4: { halign: "right", cellWidth: 32 },
    },
    didParseCell: createHeadColumnAlignment([0]),
  })

  return doc
}

async function saveBoqDoc(doc, filename) {
  const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
  await saveOrShareJsPdf(doc, filename, "download")
}

function openBoqDoc(doc) {
  if (typeof doc.setDisplayMode === "function") doc.setDisplayMode("original", "continuous")
  const url = URL.createObjectURL(doc.output("blob"))
  window.open(url, "_blank", "noopener,noreferrer")
  window.setTimeout(() => URL.revokeObjectURL(url), 120000)
}

export function exportBoqPdf({ projectName, boq }) {
  const doc = createBoqPdf({ projectName, boq })
  const safeName = (boq.name || "boq").replace(/[^\w\-]+/g, "-").toLowerCase()
  void saveBoqDoc(doc, `${safeName}.pdf`)
}

export function openBoqPdf({ projectName, boq }) {
  const doc = createBoqPdf({ projectName, boq })
  openBoqDoc(doc)
}

export function exportRateAnalysisPdf({ projectName, boq, periodLabel, fileLabel, rows }) {
  const doc = createRateAnalysisPdf({ projectName, boq, periodLabel, fileLabel, rows })
  const safeName = (boq.name || "rate-analysis").replace(/[^\w\-]+/g, "-").toLowerCase()
  void saveBoqDoc(doc, `${safeName}-rate-analysis.pdf`)
}

export function openRateAnalysisPdf({ projectName, boq, periodLabel, fileLabel, rows }) {
  const doc = createRateAnalysisPdf({ projectName, boq, periodLabel, fileLabel, rows })
  openBoqDoc(doc)
}

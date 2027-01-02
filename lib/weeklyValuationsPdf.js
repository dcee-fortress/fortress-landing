import { marginPercentTone } from "@/lib/dailyProductionCostingMath.mjs"
import { PDF_DARK_HEAD_STYLES, PDF_TOTAL_ROW_FILL } from "@/lib/pdfTable"
import { weeklyCellText, weeklyColumnLabel } from "@/lib/weeklyValuations"

const MARGIN = 8
const TOTAL_KEYS = new Set(["production", "allowableCost", "billCost", "directCost", "actualCost", "margin", "marginPercent"])

/** The built-in PDF font only covers basic Latin characters. */
function pdfText(value) {
  return String(value ?? "")
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a0/g, " ")
    .replace(/[^\x20-\x7e\xa0-\xff\n]/g, "")
}

function slug(value) {
  return (
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^\w-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "project"
  )
}

async function createDoc(orientation) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([import("jspdf"), import("jspdf-autotable")])
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" })
  return { doc, autoTable: autoTableModule.default }
}

function writeHeader(doc, title, subtitle) {
  doc.setFont("helvetica", "bold")
  doc.setFontSize(14)
  doc.setTextColor(24, 24, 27)
  doc.text(pdfText(title), MARGIN, 13)
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  doc.setTextColor(82, 82, 91)
  doc.text(pdfText(subtitle), MARGIN, 19)
  doc.setTextColor(0)
}

function addPageNumbers(doc) {
  const pages = doc.getNumberOfPages()
  const width = doc.internal.pageSize.getWidth()
  const height = doc.internal.pageSize.getHeight()
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    doc.setFontSize(8)
    doc.setTextColor(113, 113, 122)
    doc.text(`Page ${page} of ${pages}`, width - MARGIN, height - 4, { align: "right" })
  }
}

async function finish(doc, filename, mode, title) {
  addPageNumbers(doc)
  const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
  await saveOrShareJsPdf(doc, filename, mode === "whatsapp" ? "whatsapp" : "download", title)
}

function modeSentence(mode) {
  return mode === "sub"
    ? "Subcontractor mode. Margin = allowable cost - actual cost."
    : "Main contractor mode. Margin = bill cost - actual cost."
}

function toneCell(cell, percent) {
  const tone = marginPercentTone(percent)
  if (tone === "neutral") return
  cell.styles.fontStyle = "bold"
  cell.styles.fillColor = tone === "healthy" ? [236, 253, 245] : [254, 242, 242]
  cell.styles.textColor = tone === "healthy" ? [6, 95, 70] : [185, 28, 28]
}

export async function exportWeeklyValuationPdf({ projectName, week, columns, rows, totals, contractMode, mode }) {
  const { doc, autoTable } = await createDoc("landscape")
  const shown = columns.filter((column) => column.key !== "date")
  const title = `Weekly valuations - ${week.label}`
  writeHeader(doc, title, `${projectName || "Project"}  |  ${modeSentence(contractMode)}`)

  const cell = (key, value) => {
    const text = weeklyCellText(key, value)
    return text === "—" ? "" : pdfText(text)
  }
  const lead = shown.findIndex((column) => column.numeric)
  const foot = [
    { content: "Totals", colSpan: lead, styles: { halign: "left" } },
    ...shown.slice(lead).map((column) => (TOTAL_KEYS.has(column.key) ? cell(column.key, totals[column.key]) : "")),
  ]

  autoTable(doc, {
    startY: 23,
    margin: { left: MARGIN, right: MARGIN, top: 10, bottom: 10 },
    head: [shown.map((column) => pdfText(weeklyColumnLabel(column, contractMode)))],
    body: rows.length
      ? rows.map((row) => shown.map((column) => cell(column.key, row[column.key])))
      : [[{ content: "No valuations entries for this week yet.", colSpan: shown.length, styles: { halign: "center" } }]],
    foot: rows.length ? [foot] : undefined,
    showFoot: "lastPage",
    theme: "grid",
    styles: { fontSize: 6.5, cellPadding: 1.2, valign: "middle", overflow: "linebreak", lineColor: [228, 228, 231], lineWidth: 0.1, textColor: [24, 24, 27] },
    headStyles: { ...PDF_DARK_HEAD_STYLES, fontSize: 6.5 },
    footStyles: { fillColor: PDF_TOTAL_ROW_FILL, textColor: [24, 24, 27], fontStyle: "bold", halign: "right" },
    columnStyles: Object.fromEntries(
      shown.map((column, index) => [
        index,
        {
          halign: column.align === "left" ? "left" : "right",
          ...(column.key === "activityDescription" ? { cellWidth: 58 } : {}),
          ...(column.key === "billNo" ? { cellWidth: 12 } : {}),
          ...(column.key === "unit" ? { cellWidth: 10 } : {}),
        },
      ])
    ),
    didParseCell: (data) => {
      const column = shown[data.column.index]
      if (!column) return
      if (data.section === "head") data.cell.styles.halign = column.align === "left" ? "left" : "right"
      const isMargin = column.key === "margin" || column.key === "marginPercent"
      if (data.section === "body" && rows[data.row.index]) {
        const row = rows[data.row.index]
        if (isMargin) toneCell(data.cell, row.marginPercent)
        if (column.key === "actualRate" && row.actualRate === "N/A") {
          data.cell.styles.textColor = [220, 38, 38]
          data.cell.styles.fontStyle = "bold"
        }
      }
      if (data.section === "foot" && isMargin) toneCell(data.cell, totals.marginPercent)
    },
  })

  await finish(doc, `${slug(projectName)}-weekly-valuations-${week.id}.pdf`, mode, title)
}

export async function exportWeeklyValuationListPdf({ projectName, weeks, contractMode, mode }) {
  const { doc, autoTable } = await createDoc("landscape")
  const title = "Weekly valuations"
  writeHeader(doc, title, `${projectName || "Project"}  |  ${modeSentence(contractMode)}`)
  const moneyKeys = [
    ...(contractMode === "sub" ? [["allowableCost", "Allowable cost"]] : []),
    ["billCost", "Bill cost"],
    ["directCost", "Direct cost"],
    ["actualCost", "Actual cost"],
    ["margin", "Margin"],
    ["marginPercent", "Margin %"],
  ]
  const cell = (key, value) => {
    const text = weeklyCellText(key, value)
    return text === "—" ? "" : pdfText(text)
  }

  autoTable(doc, {
    startY: 23,
    margin: { left: MARGIN, right: MARGIN, top: 10, bottom: 10 },
    head: [["Week", "Activities", ...moneyKeys.map(([, label]) => label)]],
    body: weeks.length
      ? weeks.map((week) => [
          pdfText(week.label),
          String(week.count),
          ...moneyKeys.map(([key]) => (week.count ? cell(key, week.totals[key]) : "")),
        ])
      : [[{ content: "No weekly files yet.", colSpan: moneyKeys.length + 2, styles: { halign: "center" } }]],
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 2, lineColor: [228, 228, 231], lineWidth: 0.1, textColor: [24, 24, 27], halign: "right" },
    headStyles: PDF_DARK_HEAD_STYLES,
    columnStyles: { 0: { halign: "left" } },
    didParseCell: (data) => {
      if (data.section === "head" && data.column.index === 0) data.cell.styles.halign = "left"
      const week = weeks[data.row.index]
      const key = moneyKeys[data.column.index - 2]?.[0]
      if (data.section === "body" && week?.count && (key === "margin" || key === "marginPercent")) {
        toneCell(data.cell, week.totals.marginPercent)
      }
    },
  })

  await finish(doc, `${slug(projectName)}-weekly-valuations.pdf`, mode, title)
}

import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"
import {
  PDF_DARK_HEAD_STYLES,
  PDF_PAGE_MARGIN,
  PDF_TABLE_MARGINS,
  PDF_TOTAL_ROW_FILL,
} from "@/lib/pdfTable"
import { formatMaterialAmount, formatMaterialCurrencyAmount } from "@/lib/plantCostCalculations"
import {
  SHEQ_INCIDENT_TYPES,
  SHEQ_INCIDENT_YES_NO,
  getSheqIncidentDescriptionText,
  getSheqIncidentFileInfo,
  getSheqIncidentReport,
} from "@/lib/sheqIncident"
import {
  SHEQ_SITE_INSPECTION_COLUMNS,
  getSheqSiteInspectionReport,
} from "@/lib/sheqSiteInspection"
import {
  SHEQ_WEEKLY_TRAINING_COLUMNS,
  getSheqWeeklyIncidentSummaryLines,
  getSheqWeeklyReport,
} from "@/lib/sheqWeeklyReport"
import { getSiteStaffRegisterData } from "@/lib/siteStaffRegisterData"
import { formatInductionDate, getInductionRegisterData } from "@/lib/inductionRegisterData"

function sanitizePdfFilename(value, fallback = "report") {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return normalized || fallback
}

function openPdf(doc, filename) {
  if (typeof doc.setDisplayMode === "function") doc.setDisplayMode("original", "continuous")
  const blob = doc.output("blob")
  const url = URL.createObjectURL(blob)
  const preview = window.open(url, "_blank", "noopener,noreferrer")
  if (!preview) {
    doc.save(filename)
  }
  setTimeout(() => URL.revokeObjectURL(url), 120_000)
}

function addReportHeader(doc, title, details = []) {
  doc.setFontSize(16)
  doc.setTextColor(0)
  doc.text(String(title || "Report"), PDF_PAGE_MARGIN, 16)
  doc.setFontSize(10)
  doc.setTextColor(80)
  details.forEach((line, index) => {
    doc.text(String(line || ""), PDF_PAGE_MARGIN, 23 + index * 5)
  })
  doc.setTextColor(0)
  return 23 + details.length * 5 + 6
}

/**
 * Shared multi-table PDF exporter for Safety / SHEQ / PPE / register pages.
 * @param {{
 *   filename: string,
 *   title: string,
 *   details?: string[],
 *   orientation?: "portrait" | "landscape",
 *   tables?: Array<{
 *     title?: string, head: string[], body: any[][], foot?: any[][],
 *     theme?: string, styles?: object, columnStyles?: object,
 *     didParseCell?: Function, didDrawCell?: Function
 *   }>
 * }} options
 */
export async function exportSafetyReportPdf({
  filename,
  title,
  details = [],
  orientation = "landscape",
  tables = [],
  mode = "download",
}) {
  const doc = new jsPDF({ orientation, unit: "mm", format: "a4" })
  let startY = addReportHeader(doc, title, details)

  for (const table of tables) {
    if (table.title) {
      if (startY > doc.internal.pageSize.getHeight() - 40) {
        doc.addPage()
        startY = PDF_PAGE_MARGIN
      }
      doc.setFontSize(11)
      doc.setFont(undefined, "bold")
      doc.text(String(table.title), PDF_PAGE_MARGIN, startY)
      doc.setFont(undefined, "normal")
      startY += 5
    }

    autoTable(doc, {
      startY,
      head: table.head ? [table.head] : undefined,
      body: table.body.length > 0 ? table.body : [["—"]],
      theme: table.theme ?? (table.plain ? "plain" : undefined),
      foot: table.foot,
      margin: PDF_TABLE_MARGINS,
      styles: {
        fontSize: 8,
        cellPadding: 2.5,
        valign: "middle",
        overflow: "linebreak",
        ...table.styles,
      },
      columnStyles: table.columnStyles,
      didParseCell: table.didParseCell,
      didDrawCell: table.didDrawCell,
      headStyles: PDF_DARK_HEAD_STYLES,
      footStyles: {
        fillColor: PDF_TOTAL_ROW_FILL,
        textColor: [24, 24, 27],
        fontStyle: "bold",
      },
    })
    startY = doc.lastAutoTable.finalY + 10
  }

  const outName = sanitizePdfFilename(filename, "safety-report") + ".pdf"
  if (mode === "whatsapp") {
    const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
    await saveOrShareJsPdf(doc, outName, "whatsapp", `${title || "Rodcroft"} PDF`)
    return
  }
  if (mode === "download") {
    const { saveOrShareJsPdf } = await import("@/lib/pdfShare")
    await saveOrShareJsPdf(doc, outName, "download", `${title || "Rodcroft"} PDF`)
    return
  }
  openPdf(doc, outName)
}

/**
 * Turns rich-text document HTML into PDF sections: each heading starts a titled section,
 * paragraphs and list items become rows, and tables keep their rows and columns.
 */
function htmlDocumentToPdfSections(html, fallbackTitle) {
  if (!html) return []

  if (typeof document === "undefined") {
    const plain = String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    return plain ? [{ title: fallbackTitle, body: [[plain]], plain: true }] : []
  }

  const root = document.createElement("div")
  root.innerHTML = html
  const sections = []
  let current = { title: fallbackTitle, body: [] }
  const textOf = (node) => String(node.textContent || "").replace(/\s+/g, " ").trim()
  const flush = () => {
    if (current.body.length > 0) sections.push({ ...current, plain: true })
  }

  const walk = (parent) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = textOf(node)
        if (text) current.body.push([text])
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue

      const tag = node.tagName
      if (/^H[1-6]$/.test(tag)) {
        flush()
        current = { title: textOf(node), body: [] }
      } else if (tag === "TABLE") {
        const tableRows = [...node.rows].filter((row) => [...row.cells].some((cell) => textOf(cell)))
        const rows = tableRows.map((row) => [...row.cells].map(textOf))
        if (rows.length > 0) {
          const title = current.body.length === 0 ? current.title : ""
          const firstRowIsHeader = [...tableRows[0].cells].every((cell) => cell.tagName === "TH")
          const usesRowHeadings = node.querySelector("th") && !firstRowIsHeader
          flush()
          sections.push(
            usesRowHeadings
              ? { title, body: rows }
              : { title, head: rows[0], body: rows.slice(1) }
          )
          current = { title: "", body: [] }
        }
      } else if (tag === "UL" || tag === "OL") {
        ;[...node.children]
          .filter((item) => item.tagName === "LI")
          .forEach((item, index) => {
            const text = textOf(item)
            if (text) current.body.push([`${tag === "OL" ? `${index + 1}.` : "•"} ${text}`])
          })
      } else if (["DIV", "SECTION", "ARTICLE", "BLOCKQUOTE"].includes(tag)) {
        walk(node)
      } else {
        const text = textOf(node)
        if (text) current.body.push([text])
      }
    }
  }

  walk(root)
  flush()
  return sections
}

function labelFromOptions(options, value) {
  const match = (options || []).find((item) => item.value === value)
  return match?.label || String(value || "—")
}

export async function exportSheqSiteInspectionPdf({
  projectId,
  projectName,
  period,
  periodId,
  periodLabel,
  mode = "download",
}) {
  const report = getSheqSiteInspectionReport(projectId, period, periodId, { projectName })
  const head = SHEQ_SITE_INSPECTION_COLUMNS.map((column) => column.label)
  const body = (report.rows || []).map((row) =>
    SHEQ_SITE_INSPECTION_COLUMNS.map((column) => String(row[column.field] ?? ""))
  )

  await exportSafetyReportPdf({
    filename: `sheq-site-inspection-${period}-${periodId}`,
    title: "SHEQ Site Inspection Report",
    details: [
      `Project: ${report.projectName || projectName || "—"}`,
      `Period: ${periodLabel || periodId}`,
      `Date: ${report.date || "—"}`,
      `Location: ${report.location || "—"}`,
    ],
    tables: [
      {
        title: "Findings",
        head,
        body: body.length > 0 ? body : [["", "", "No findings entered", "", ""]],
      },
    ],
    mode,
  })
}

export async function exportSheqIncidentPdf({ projectId, projectName, fileId, dayLabel, mode = "download" }) {
  const report = getSheqIncidentReport(projectId, fileId)
  const fileInfo = getSheqIncidentFileInfo(fileId, report)
  const fields = [
    ["Injured / involved name", report.injuredName],
    ["Employee occupation", report.employeeOccupation],
    ["Department", report.department],
    ["Activity at time of incident", report.activityAtIncident],
    ["Location on site", report.locationOnSite],
    ["Incident type", labelFromOptions(SHEQ_INCIDENT_TYPES, report.incidentType)],
    ["Witness names", report.witnessNames],
    ["Body part / symptoms", report.bodyPartOrSymptoms],
    ["First aid given", labelFromOptions(SHEQ_INCIDENT_YES_NO, report.firstAidGiven)],
    ["Hospital referral", report.hospitalReferral],
    ["Reported by", report.reportedBy],
    ["Photos attached", String((report.photos || []).length)],
  ]

  await exportSafetyReportPdf({
    filename: `sheq-incident-${fileId}`,
    title: "SHEQ Incident Report",
    details: [
      `Project: ${projectName || "—"}`,
      `File: ${fileInfo.label || dayLabel || fileId}`,
      `Incident date: ${fileInfo.dateLabel}`,
    ],
    orientation: "portrait",
    tables: [
      {
        title: "Incident details",
        head: ["Field", "Value"],
        body: fields.map(([field, value]) => [field, String(value || "—")]),
      },
      ...(getSheqIncidentDescriptionText(report)
        ? htmlDocumentToPdfSections(report.description, "Description (how it happened)")
        : []),
    ],
    mode,
  })
}

export async function exportSheqWeeklyReportPdf({
  projectId,
  projectName,
  weekId,
  weekLabel,
  variant = "actual",
  mode = "download",
}) {
  const report = getSheqWeeklyReport(projectId, weekId, { projectName, variant })
  const isTarget = variant === "target"
  const documentSections = htmlDocumentToPdfSections(
    report.documentHtml,
    isTarget ? "Target SHEQ document" : "SHEQ document"
  )

  const tables = []

  if (!isTarget) {
    const trainingHead = SHEQ_WEEKLY_TRAINING_COLUMNS.map((column) => column.label)
    const trainingBody = (report.trainingRows || []).map((row) =>
      SHEQ_WEEKLY_TRAINING_COLUMNS.map((column) => String(row[column.field] ?? ""))
    )
    const incidentLines = getSheqWeeklyIncidentSummaryLines(
      projectId,
      weekId,
      report.incidentSummary
    )
    tables.push(
      {
        title: "Training Conducted Workforce",
        head: trainingHead,
        body: trainingBody,
      },
      {
        title: "Incident summary",
        head: ["Description", "Number of cases"],
        body: incidentLines.map((line) => [line.description, String(line.cases)]),
      }
    )
  }

  tables.push(...documentSections)

  await exportSafetyReportPdf({
    filename: isTarget
      ? `target-weekly-sheq-report-${weekId}`
      : `actual-sheq-weekly-report-${weekId}`,
    title: isTarget ? "Target Weekly SHEQ Report" : "Actual Progress Report",
    details: [
      `Project: ${report.projectName || projectName || "—"}`,
      `Week: ${weekLabel || weekId}`,
    ],
    tables,
    mode,
  })
}

/** Same colours as the register day boxes in the app (emerald / rose, 50-300-700). */
const ATTENDANCE_MARK_COLORS = {
  present: { fill: [236, 253, 245], border: [110, 231, 183], ink: [4, 120, 87] },
  absent: { fill: [255, 241, 242], border: [253, 164, 175], ink: [190, 18, 60] },
}

function drawAttendanceMark(doc, cell, value) {
  const colors = ATTENDANCE_MARK_COLORS[value]
  if (!colors) return

  const size = Math.max(3, Math.min(cell.width, cell.height) - 1.6)
  const x = cell.x + (cell.width - size) / 2
  const y = cell.y + (cell.height - size) / 2

  doc.setFillColor(...colors.fill)
  doc.setDrawColor(...colors.border)
  doc.setLineWidth(0.25)
  doc.roundedRect(x, y, size, size, 0.8, 0.8, "FD")

  if (value === "present") {
    // Helvetica has no ✓ glyph, so the tick is drawn as two strokes.
    doc.setDrawColor(...colors.ink)
    doc.setLineWidth(0.55)
    doc.setLineCap("round")
    doc.setLineJoin("round")
    doc.lines(
      [
        [size * 0.18, size * 0.18],
        [size * 0.32, -size * 0.38],
      ],
      x + size * 0.25,
      y + size * 0.52
    )
    doc.setLineCap("butt")
    doc.setLineJoin("miter")
  } else {
    doc.setFont("helvetica", "bold")
    doc.setFontSize(Math.max(5, size * 1.9))
    doc.setTextColor(...colors.ink)
    doc.text("X", x + size / 2, y + size / 2, { align: "center", baseline: "middle" })
    doc.setFont("helvetica", "normal")
    doc.setTextColor(0)
  }
}

const A4_LANDSCAPE_WIDTH = 297

/** Fixed widths for the identity columns, with the rest of the page shared equally by the days. */
function attendanceColumnStyles(identityWidths, dayCount) {
  const identityTotal = identityWidths.reduce((sum, width) => sum + width, 0)
  const dayWidth = (A4_LANDSCAPE_WIDTH - PDF_PAGE_MARGIN * 2 - identityTotal) / Math.max(1, dayCount)
  const styles = {}
  identityWidths.forEach((width, index) => {
    styles[index] = { halign: "left", cellWidth: width }
  })
  for (let day = 0; day < dayCount; day += 1) {
    styles[identityWidths.length + day] = { cellWidth: dayWidth }
  }
  return styles
}

/** autoTable hooks for register tables whose columns from `firstDayColumn` hold attendance values. */
function attendanceTableHooks(firstDayColumn) {
  const isDayCell = (data) => data.section === "body" && data.column.index >= firstDayColumn
  return {
    didParseCell: (data) => {
      if (isDayCell(data)) data.cell.text = [""]
    },
    didDrawCell: (data) => {
      if (isDayCell(data)) drawAttendanceMark(data.doc, data.cell, data.cell.raw)
    },
  }
}

export async function exportSiteStaffAttendancePdf({
  projectId,
  projectName,
  monthId,
  monthLabel,
  mode = "download",
}) {
  const register = getSiteStaffRegisterData(projectId, monthId)
  const days = Array.from({ length: register.daysInMonth || 31 }, (_, index) => index + 1)
  const head = ["Name", "Role", ...days.map(String)]
  const body = (register.rows || [])
    .filter((row) => String(row.name || "").trim() || String(row.role || "").trim())
    .map((row) => [
      String(row.name || ""),
      String(row.role || ""),
      ...days.map((day) => row.attendance?.[String(day)] || ""),
    ])

  await exportSafetyReportPdf({
    filename: `site-staff-attendance-${monthId}`,
    title: "Monthly Site Staff Attendance Register",
    details: [
      `Project: ${projectName || "—"}`,
      `Month: ${monthLabel || register.monthName || monthId}`,
      "Green tick = present · Red X = absent",
    ],
    tables: [
      {
        head,
        body: body.length > 0 ? body : [["No staff rows entered", "", ...days.map(() => "")]],
        theme: "grid",
        styles: { fontSize: 7, cellPadding: 1, halign: "center", minCellHeight: 7 },
        columnStyles: attendanceColumnStyles([38, 24], days.length),
        ...attendanceTableHooks(2),
      },
    ],
    mode,
  })
}

export async function exportInductionRegisterPdf({
  projectId,
  projectName,
  monthId,
  monthLabel,
  mode = "download",
}) {
  const register = getInductionRegisterData(projectId, monthId)
  const body = (register.rows || [])
    .filter(
      (row) =>
        String(row.name || "").trim() ||
        String(row.idNumber || "").trim() ||
        String(row.phoneNumber || "").trim() ||
        String(row.position || "").trim() ||
        String(row.companyName || "").trim()
    )
    .map((row) => [
      formatInductionDate(row.date),
      String(row.name || ""),
      String(row.idNumber || ""),
      String(row.phoneNumber || ""),
      String(row.position || ""),
      String(row.companyName || ""),
    ])

  await exportSafetyReportPdf({
    filename: `induction-register-${monthId}`,
    title: "Monthly Induction Register",
    details: [
      `Project: ${projectName || "—"}`,
      `Month: ${monthLabel || register.monthName || monthId}`,
    ],
    tables: [
      {
        head: ["Date", "Name", "ID Number", "Phone number", "Position", "Company name"],
        body: body.length > 0 ? body : [["No induction rows entered", "", "", "", "", ""]],
      },
    ],
    mode,
  })
}

function buildPpeDashboardTable(lines, descriptionLabel) {
  const rows = Array.isArray(lines) ? lines : []
  const totalQuantity = rows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0)
  const totalCost = rows.reduce((sum, row) => sum + (Number(row.totalCost) || 0), 0)
  return {
    head: [descriptionLabel, "Quantities", "Total cost"],
    body:
      rows.length > 0
        ? rows.map((row) => [
            String(row.description || "—"),
            formatMaterialAmount(row.quantity),
            formatMaterialCurrencyAmount(row.totalCost),
          ])
        : [["No entries yet", "—", "—"]],
    foot: [
      [
        "Total",
        formatMaterialAmount(totalQuantity),
        formatMaterialCurrencyAmount(totalCost),
      ],
    ],
  }
}

export async function exportPpeReceivedDashboardPdf({
  projectName,
  title,
  periodLabel,
  lines,
  mode = "download",
}) {
  await exportSafetyReportPdf({
    filename: `ppe-received-${sanitizePdfFilename(periodLabel || title || "dashboard")}`,
    title: title || "PPE received dashboard",
    details: [
      `Project: ${projectName || "—"}`,
      periodLabel ? `Period: ${periodLabel}` : "",
    ].filter(Boolean),
    orientation: "portrait",
    tables: [buildPpeDashboardTable(lines, "PPE received")],
    mode,
  })
}

export async function exportPpeIssuedDashboardPdf({
  projectName,
  title,
  periodLabel,
  lines,
  mode = "download",
}) {
  await exportSafetyReportPdf({
    filename: `ppe-issued-${sanitizePdfFilename(periodLabel || title || "dashboard")}`,
    title: title || "PPE issued dashboard",
    details: [
      `Project: ${projectName || "—"}`,
      periodLabel ? `Period: ${periodLabel}` : "",
    ].filter(Boolean),
    orientation: "portrait",
    tables: [buildPpeDashboardTable(lines, "PPE issued")],
    mode,
  })
}

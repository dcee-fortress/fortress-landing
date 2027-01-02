import { jsPDF } from "jspdf"
import { averagePrice, formatMoney } from "../../lib/averagePrice.js"

const money = (value) => formatMoney(averagePrice(value))

const openUrl = (url) => {
  const opened = window.open(url, "_blank", "noopener,noreferrer")
  if (opened) return true
  const link = document.createElement("a")
  link.href = url
  link.target = "_blank"
  link.rel = "noopener noreferrer"
  document.body.appendChild(link)
  link.click()
  link.remove()
  return true
}

function buildQuotePdfDoc({
  title = "Fabrication quotation",
  client = "",
  subtitle = "",
  priceRows = [],
  boq = {},
} = {}) {
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const pageWidth = doc.internal.pageSize.getWidth()
  let y = 18

  const ensureRoom = (needed = 8) => {
    if (y + needed < 284) return
    doc.addPage()
    y = 18
  }

  doc.setFont("times", "bold")
  doc.setFontSize(18)
  doc.text(String(title || "Fabrication quotation"), 14, y)
  y += 8
  doc.setFont("times", "normal")
  doc.setFontSize(11)
  if (client) {
    doc.text(`Client: ${client}`, 14, y)
    y += 6
  }
  if (subtitle) {
    const lines = doc.splitTextToSize(String(subtitle), pageWidth - 28)
    doc.text(lines, 14, y)
    y += lines.length * 5 + 2
  }

  ensureRoom(16)
  doc.setFont("times", "bold")
  doc.setFontSize(13)
  doc.text("Material cost summary", 14, y)
  y += 7
  doc.setFontSize(10)
  doc.text("Material", 14, y)
  doc.text("Qty", 100, y)
  doc.text("Unit price", 138, y)
  doc.text("Total", 172, y)
  y += 3
  doc.setLineWidth(0.2)
  doc.line(14, y, pageWidth - 14, y)
  y += 5
  doc.setFont("times", "normal")

  if (!priceRows.length) {
    doc.text("No material lines yet.", 14, y)
    y += 6
  }
  priceRows.forEach((row) => {
    ensureRoom(8)
    const name = doc.splitTextToSize(String(row.description || row.material || "Material"), 80)
    doc.text(name, 14, y)
    doc.text(String(row.quantityLabel || ""), 100, y)
    doc.text(money(row.unitPrice), 138, y)
    doc.text(money(row.totalPrice), 172, y)
    y += Math.max(6, name.length * 5)
  })

  ensureRoom(12)
  y += 2
  doc.setFont("times", "bold")
  doc.text("Material cost", 14, y)
  doc.text(money(boq.materials), 172, y)
  y += 8
  doc.setFont("times", "normal")
  doc.text(`Labour ${boq.labourPercent ?? 0}%`, 14, y)
  doc.text(money(boq.labour), 172, y)
  y += 6
  doc.text(`Consumables ${boq.consumablesPercent ?? 0}%`, 14, y)
  doc.text(money(boq.consumables), 172, y)
  y += 6
  doc.text(`Profit ${boq.transportPercent ?? 0}%`, 14, y)
  doc.text(money(boq.transport), 172, y)
  y += 8
  doc.setFont("times", "bold")
  doc.setFontSize(13)
  doc.text("Total estimated price", 14, y)
  doc.text(money(boq.total), 172, y)

  return doc
}

/** PDF data URL for storing the quotation on the project. Does not open a window. */
export function quotePdfDataUrl(payload) {
  return buildQuotePdfDoc(payload).output("datauristring")
}

/** Build the quotation PDF and open it. Returns the data URL stored on the project. */
export function exportQuotePdf(payload) {
  const doc = buildQuotePdfDoc(payload)
  if (typeof doc.setDisplayMode === "function") doc.setDisplayMode("original", "continuous")
  const dataUrl = doc.output("datauristring")
  const blobUrl = URL.createObjectURL(doc.output("blob"))
  openUrl(blobUrl)
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000)
  return dataUrl
}

export function openStoredQuotePdf(dataUrl) {
  if (!dataUrl) return false
  return openUrl(dataUrl)
}

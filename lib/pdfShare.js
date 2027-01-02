/**
 * Download a PDF blob, or share it to WhatsApp / the system share sheet.
 * jsPDF opens every file with FitH. Phone viewers keep resizing that view,
 * which looks like the PDF is blinking. Open at 100% instead.
 */

export function preparePdfDoc(doc) {
  if (doc && typeof doc.setDisplayMode === "function") {
    doc.setDisplayMode("original", "continuous")
  }
  return doc
}

function pdfBlob(blob) {
  if (blob instanceof Blob && blob.type === "application/pdf") return blob
  return new Blob([blob], { type: "application/pdf" })
}

export function downloadPdfBlob(blob, filename) {
  const name = String(filename || "export.pdf").endsWith(".pdf")
    ? String(filename || "export.pdf")
    : `${filename}.pdf`
  const fileBlob = pdfBlob(blob)
  const url = URL.createObjectURL(fileBlob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  anchor.rel = "noopener"
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 120000)
  return name
}

export async function sharePdfToWhatsApp(blob, filename, message = "") {
  const name = String(filename || "export.pdf").endsWith(".pdf")
    ? String(filename || "export.pdf")
    : `${filename}.pdf`
  const file = new File([blob], name, { type: "application/pdf" })
  const text =
    String(message || "").trim() ||
    `Rodcroft PDF: ${name}`

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: name,
          text,
        })
        return { shared: true, method: "navigator.share" }
      }
    } catch (error) {
      if (error?.name === "AbortError") return { shared: false, method: "cancelled" }
      // Fall through to WhatsApp web + download.
    }
  }

  downloadPdfBlob(blob, name)
  const waUrl = `https://wa.me/?text=${encodeURIComponent(
    `${text}\n\nThe PDF “${name}” was downloaded on this device — attach it in WhatsApp.`
  )}`
  window.open(waUrl, "_blank", "noopener,noreferrer")
  return { shared: true, method: "whatsapp-link" }
}

export async function saveOrShareJsPdf(doc, filename, mode = "download", message = "") {
  const name = String(filename || "export.pdf").endsWith(".pdf")
    ? String(filename || "export.pdf")
    : `${filename}.pdf`
  preparePdfDoc(doc)
  const blob = pdfBlob(doc.output("blob"))
  if (mode === "whatsapp") {
    return sharePdfToWhatsApp(blob, name, message)
  }
  downloadPdfBlob(blob, name)
  return { shared: false, method: "download" }
}

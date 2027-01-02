/** Read bar bending rows from a PDF text layer when the schedule is printed as text. */

const number = (value) => {
  const parsed = Number(String(value || "").replace(/,/g, ""))
  return Number.isFinite(parsed) ? parsed : 0
}

function valueInColumn(items, x, topY, bottomY) {
  const low = Math.min(topY, bottomY)
  const high = Math.max(topY, bottomY)
  return (
    items
      .filter((item) => Math.abs(item.x - x) <= 8 && item.y < high - 2 && item.y > low + 2 && /^[\d,.]+$/.test(item.text))
      .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0] || null
  )
}

function rowsForStorey(items, storeyLabel, anchor) {
  const band = items.filter((item) => Math.abs(item.x - anchor.x) < 420 && Math.abs(item.y - anchor.y) < 420)
  const qtyLabel = band.find((item) => item.text === "QUA" || item.text === "QTY")
  if (!qtyLabel) return []
  const sameColumn = (item) => Math.abs(item.x - qtyLabel.x) < 8
  const sizeLabel = band.find((item) => item.text === "SIZE" && sameColumn(item))
  const lengthLabel = band.find((item) => /^LENGTH/.test(item.text) && /mm/i.test(item.text) && sameColumn(item))
  const totalLabel = band.find((item) => item.text === "TOTAL" && sameColumn(item))
  if (!sizeLabel || !lengthLabel || !totalLabel) return []

  const sizes = band.filter(
    (item) =>
      /^(8|10|12|16|20|25|32)$/.test(item.text) && Math.abs(item.y - sizeLabel.y) < 18 && item.x < sizeLabel.x,
  ).sort((a, b) => b.x - a.x)
  const marks = []
  for (const sizeItem of sizes) {
    const qtyItem = valueInColumn(band, sizeItem.x, qtyLabel.y, lengthLabel.y)
    const lengthItem = valueInColumn(band, sizeItem.x, lengthLabel.y, totalLabel.y)
    const totalItem = valueInColumn(band, sizeItem.x, totalLabel.y, totalLabel.y - 36)
    const size = number(sizeItem.text)
    const qty = number(qtyItem?.text)
    const cutting = number(lengthItem?.text)
    const printed = number(totalItem?.text)
    if (!(size >= 6 && size <= 40) || !(qty > 0) || !(cutting >= 100)) continue
    const calculated = Math.round((qty * cutting) / 10) / 100
    if (printed > 0 && Math.abs(calculated - printed) > 0.05) continue
    marks.push({
      storey: storeyLabel,
      mark: String(marks.length + 1),
      size: `Y${size}`,
      role: cutting <= 500 ? "tie" : cutting <= 1600 ? "link" : "main",
      qty,
      cutting_mm: cutting,
      unit_weight: null,
    })
  }
  return marks
}

export function marksFromTextPages(pages) {
  const marks = []
  for (const pageItems of pages || []) {
    const items = (pageItems || [])
      .filter((item) => String(item.text || item.str || "").trim())
      .map((item) => ({
        text: String(item.text || item.str || "").trim(),
        x: Number(item.x),
        y: Number(item.y),
      }))
    const storeys = items.filter((item) => /^STOREYS:\s*\(\d+\)/i.test(item.text))
    for (const storey of storeys) {
      const label = `Storey ${storey.text.match(/\d+/)?.[0] || storeys.indexOf(storey) + 1}`
      marks.push(...rowsForStorey(items, label, storey))
    }
  }
  return marks
}

async function pagesFromPdfJs(bytes) {
  const pdfjs =
    typeof window !== "undefined"
      ? await import("pdfjs-dist/build/pdf.mjs")
      : await import("pdfjs-dist/legacy/build/pdf.mjs")
  const mod = pdfjs.default || pdfjs
  if (mod.GlobalWorkerOptions && typeof window !== "undefined") {
    mod.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
  }
  const data = bytes instanceof Uint8Array && bytes.constructor === Uint8Array ? bytes : new Uint8Array(bytes)
  const pdf = await mod.getDocument({ data, disableWorker: true, verbosity: 0 }).promise
  const pages = []
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber)
    const content = await page.getTextContent()
    pages.push(
      content.items.map((item) => ({
        text: String(item.str || "").trim(),
        x: item.transform[4],
        y: item.transform[5],
      })),
    )
  }
  return pages
}

export async function pdfTextPagesFromBytes(bytes) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  // unpdf may detach the input buffer, so every read gets its own copy.
  const data = Uint8Array.from(source)
  if (typeof window === "undefined") {
    const { extractTextItems } = await import("unpdf")
    const extracted = await extractTextItems(data)
    return extracted.items || []
  }
  return pagesFromPdfJs(data)
}

export async function barMarksFromPdfBytes(bytes) {
  return marksFromTextPages(await pdfTextPagesFromBytes(bytes))
}

export function pdfBytesFromDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:application\/pdf;base64,([A-Za-z0-9+/=\s]+)$/i)
  if (!match || match[1].length < 20) return null
  if (typeof Buffer !== "undefined") return Uint8Array.from(Buffer.from(match[1].replace(/\s/g, ""), "base64"))
  return Uint8Array.from(atob(match[1].replace(/\s/g, "")), (char) => char.charCodeAt(0))
}

/**
 * Put a tall html2canvas capture into a PDF as one normal-sized JPEG per page.
 * Reusing one 30,000 px image on every page makes phone viewers flash and blink.
 */

const MAX_SLICE_WIDTH = 1800
const MAX_PAGES = 80

function sliceCanvas(canvas, srcY, srcH, maxWidth) {
  const scale = Math.min(1, maxWidth / Math.max(canvas.width, 1))
  const slice = document.createElement("canvas")
  slice.width = Math.max(1, Math.round(canvas.width * scale))
  slice.height = Math.max(1, Math.round(srcH * scale))
  const ctx = slice.getContext("2d")
  ctx.fillStyle = "#ffffff"
  ctx.fillRect(0, 0, slice.width, slice.height)
  ctx.drawImage(canvas, 0, srcY, canvas.width, srcH, 0, 0, slice.width, slice.height)
  return slice
}

export function addSlicedCanvasToPdf(doc, canvas, options = {}) {
  if (!doc || !canvas?.width || !canvas?.height) return 0

  const margin = options.margin ?? 8
  const headerH = options.headerH ?? 0
  const quality = options.quality ?? 0.86
  const maxSliceWidth = options.maxSliceWidth ?? MAX_SLICE_WIDTH
  const maxPages = options.maxPages ?? MAX_PAGES
  const format = options.format
  const orientation = options.orientation
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const usableW = options.usableW ?? pageWidth - margin * 2
  const x = options.x ?? margin

  let srcY = 0
  let page = 0

  while (srcY < canvas.height && page < maxPages) {
    const usableH = page === 0 ? pageHeight - headerH - margin : pageHeight - margin * 2
    const sliceSrcH = Math.max(1, Math.round((usableH / usableW) * canvas.width))
    const thisSrcH = Math.min(sliceSrcH, canvas.height - srcY)
    const slice = sliceCanvas(canvas, srcY, thisSrcH, maxSliceWidth)
    const image = slice.toDataURL("image/jpeg", quality)
    const drawH = (thisSrcH * usableW) / canvas.width

    if (page > 0) {
      if (format) doc.addPage(format, orientation || "p")
      else doc.addPage()
    }

    doc.addImage(image, "JPEG", x, page === 0 ? headerH : margin, usableW, drawH, undefined, "FAST")
    srcY += thisSrcH
    page += 1
  }

  return page
}

/** Split a large drawing sheet into overlapping crops. Fortress merges the reads. */

export const TILE_DPI = 300
export const TILE_COLS = 3
export const TILE_ROWS = 2
export const TILE_OVERLAP = 0.15
export const PDF_POINT_DPI = 72

export function tileRenderScale(dpi = TILE_DPI) {
  return dpi / PDF_POINT_DPI
}

export function tileGrid(width, height, { cols = TILE_COLS, rows = TILE_ROWS, overlap = TILE_OVERLAP } = {}) {
  const pageW = Math.max(1, Number(width) || 1)
  const pageH = Math.max(1, Number(height) || 1)
  const stepX = pageW / cols
  const stepY = pageH / rows
  const tiles = []
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = Math.max(0, col * stepX - (col > 0 ? stepX * overlap : 0))
      const y = Math.max(0, row * stepY - (row > 0 ? stepY * overlap : 0))
      const right = Math.min(pageW, (col + 1) * stepX + (col < cols - 1 ? stepX * overlap : 0))
      const bottom = Math.min(pageH, (row + 1) * stepY + (row < rows - 1 ? stepY * overlap : 0))
      tiles.push({
        index: tiles.length,
        col,
        row,
        x,
        y,
        width: right - x,
        height: bottom - y,
        zoneHint: "",
      })
    }
  }
  return tiles
}

export const RC_ZONES = ["schedules", "bases", "columns", "staircase", "details", "title block"]

const ZONE_PATTERNS = [
  ["schedules", /\b(?:base|column|footing|pad)s?\s+schedule|schedule\s+of\s+(?:bases|columns|footings)/gi],
  ["bases", /\b(?:base|footing|pad)\s+[A-Z]{1,2}\d+/gi],
  ["columns", /\bcolumn\s+[A-Z]{0,2}\d+/gi],
  ["staircase", /\b(?:staircase|stairs?|flight|risers|treads)\b/gi],
  ["title block", /\b(?:drawn|designed|checked|approved|drawing\s+(?:number|no)|dwg\s*no|paper\s+size)\b/gi],
]

/** Name a crop from the text inside it. Empty when the text does not say, so Gemini names it. */
export function zoneForText(text = "") {
  const blob = String(text || "")
  const scored = ZONE_PATTERNS.map(([zone, pattern]) => [zone, (blob.match(pattern) || []).length]).filter(([, n]) => n > 0)
  if (!scored.length) return ""
  if (scored[0][0] === "schedules") return "schedules"
  const content = scored.filter(([zone]) => zone !== "title block").sort((a, b) => b[1] - a[1])
  return (content[0] || scored[0])[0]
}

/** The crop whose centre is closest to a point on the sheet. */
export function tileAt(x, y, tiles = []) {
  let best = null
  let bestDist = Infinity
  for (const tile of tiles) {
    if (!itemInTile({ x, y }, tile)) continue
    const dist = Math.hypot(x - (tile.x + tile.width / 2), y - (tile.y + tile.height / 2))
    if (dist < bestDist) {
      best = tile
      bestDist = dist
    }
  }
  return best
}

export function itemInTile(item, tile) {
  const x = Number(item?.x)
  const y = Number(item?.y)
  if (!Number.isFinite(x) || !Number.isFinite(y) || !tile) return false
  return x >= tile.x && x <= tile.x + tile.width && y >= tile.y && y <= tile.y + tile.height
}

export function textForTile(items, tile) {
  return (items || [])
    .filter((item) => itemInTile(item, tile))
    .map((item) => String(item.text || item.str || "").trim())
    .filter(Boolean)
    .join(" | ")
}

export function isLargeDrawingPage(width, height) {
  return Math.max(Number(width) || 0, Number(height) || 0) >= 1400
}

export async function pdfViewportTextFromBytes(bytes, { vectors = false } = {}) {
  const pdfjs =
    typeof window !== "undefined"
      ? await import("pdfjs-dist/build/pdf.mjs")
      : await import("pdfjs-dist/legacy/build/pdf.mjs")
  const mod = pdfjs.default || pdfjs
  if (mod.GlobalWorkerOptions && typeof window !== "undefined") {
    mod.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"
  }
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const pdf = await mod.getDocument({ data: Uint8Array.from(source), disableWorker: true, verbosity: 0 }).promise
  const page = await pdf.getPage(1)
  const viewport = page.getViewport({ scale: 1 })
  const content = await page.getTextContent()
  const items = (content.items || [])
    .map((item) => {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
      return { text: String(item.str || "").trim(), x, y }
    })
    .filter((item) => item.text)
  let drawn = null
  if (vectors && items.length) {
    try {
      const { vectorsFromOperators } = await import("./rcBarExtents.js")
      drawn = vectorsFromOperators(await page.getOperatorList(), mod.OPS, viewport.transform)
    } catch {
      drawn = null
    }
  }
  try {
    await pdf.destroy?.()
  } catch {
    /* ignore */
  }
  return { width: viewport.width, height: viewport.height, items, pageCount: pdf.numPages || 1, ...(drawn ? { vectors: drawn } : {}) }
}

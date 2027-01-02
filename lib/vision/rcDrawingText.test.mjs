import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { pdfViewportTextFromBytes, tileGrid, textForTile } from "./pdfTileGrid.js"
import { looksLikeRcDetailDrawing, parseBarMark, parseRcTextItems } from "./rcDrawingText.js"
import { mergeRcCropReads } from "./rcCropMerge.js"
import { measureRcBars } from "./rcBarExtents.js"

test("Karanda text layer has Y10 links, bases, columns, and drawing number", async () => {
  const page = await pdfViewportTextFromBytes(
    new Uint8Array(readFileSync("C:/Users/Darelchits/Desktop/Karanda Accomodation Struct FINAL- LAYOUT 005 A1.pdf")),
  )
  const parsed = parseRcTextItems(page.items)
  assert.equal(parsed.drawingNumber, "421/SL/05")
  assert.equal(looksLikeRcDetailDrawing(parsed.text), true)
  assert.equal(parsed.bars.length, 15)
  assert.ok(parsed.bars.every((bar) => bar.diameter === "Y10"))
  assert.ok(parsed.columns.some((column) => column.mark === "C1" && column.qty === 6))
  assert.ok(parsed.bars.some((bar) => bar.mark === "11Y10-01-200-LINKS" && /C1 \(230 SQ.\) 6 Nos/.test(bar.location)))
  assert.ok(parsed.bars.some((bar) => bar.mark === "11Y10-01-200-LINKS" && /C2 \(230 SQ.\) 8 Nos/.test(bar.location)))
  assert.ok(parsed.bars.some((bar) => bar.mark === "15Y10-01-200-LINKS" && /C1 \(230 SQ.\) 6 Nos/.test(bar.location)))
  assert.ok(parsed.bases.some((base) => base.mark === "B1" && base.qty === 13))
  assert.ok(parsed.bases.some((base) => base.mark === "B2" && base.qty === 16))
  assert.equal(parseBarMark("11Y10-01-200-LINKS").spacing_mm, 200)
  assert.equal(parseBarMark("11Y10-01-200-LINKS").qty, 11)
  // Extents scaled from the same sheet must match the ones recorded for the golden test.
  const drawn = await pdfViewportTextFromBytes(
    new Uint8Array(readFileSync("C:/Users/Darelchits/Desktop/Karanda Accomodation Struct FINAL- LAYOUT 005 A1.pdf")),
    { vectors: true },
  )
  const recorded = JSON.parse(readFileSync(new URL("./karandaGolden.fixture.json", import.meta.url), "utf8")).measured
  const measured = measureRcBars(drawn.vectors, drawn, parsed)
  assert.deepEqual(measured.columns, recorded.columns)
  assert.equal(measured.stairs[0].bars.length, 6)
})

test("tile grid makes 6 overlapping crops and merge keeps bars by mark and location", () => {
  const tiles = tileGrid(2384, 1684)
  assert.equal(tiles.length, 6)
  assert.ok(tiles[1].x < tiles[0].x + tiles[0].width)
  const merged = mergeRcCropReads({
    textParse: {
      bars: [
        { mark: "11Y10-01-200-LINKS", diameter: "Y10", qty: 11, spacing_mm: 200, location: "COLUMN C1 (230 SQ.) 6 Nos.", role: "LINKS" },
        { mark: "15Y10-01-200-LINKS", diameter: "Y10", qty: 15, spacing_mm: 200, location: "COLUMN C1 (230 SQ.) 6 Nos.", role: "LINKS" },
      ],
    },
    crops: [
      {
        zone: "bases",
        confidence: 0.9,
        bars: [
          { mark: "8Y16-01-200-B1", diameter: "Y16", spacing: 200, location: "BASE B1", qty: 8 },
          { mark: "8Y12-02-150-B1", diameter: "Y12", spacing: 150, location: "BASE B1", qty: 8 },
        ],
      },
      {
        zone: "bases",
        confidence: 0.8,
        bars: [{ mark: "8Y16-01-200-B1", diameter: "Y16", spacing: 200, location: "BASE B1", qty: 8 }],
      },
    ],
  })
  const diameters = [...new Set(merged.bar_marks.map((row) => row.size))]
  assert.deepEqual(diameters.sort(), ["Y10", "Y12", "Y16"])
  assert.equal(merged.bar_marks.filter((row) => row.mark === "8Y16-01-200-B1").length, 1)
  assert.equal(merged.bar_marks.find((row) => row.mark === "11Y10-01-200-LINKS").cutting_mm, 0)
})

test("zone text stays inside its crop", () => {
  const tiles = tileGrid(300, 200)
  const items = [
    { text: "LEFT", x: 10, y: 10 },
    { text: "RIGHT", x: 280, y: 10 },
  ]
  assert.match(textForTile(items, tiles[0]), /LEFT/)
  assert.equal(textForTile(items, tiles[0]).includes("RIGHT"), false)
})

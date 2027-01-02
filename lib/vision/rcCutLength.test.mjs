import assert from "node:assert/strict"
import test from "node:test"
import { attachStairExtents, measureColumnBars, measureStairBars } from "./rcBarExtents.js"
import { mergeRcCropReads } from "./rcCropMerge.js"
import { parseBarExtent, parseRcTextItems } from "./rcDrawingText.js"
import { calculateRcTakeoff } from "./rcTakeoff.js"

const laps = { factor: 50 } // Y16 lap 800, Y12 lap 600
const column = { mark: "C1", size: "300x300", qty: 2, height_mm: 6000 }
const main = (n, extra = {}) => ({ mark: `4Y16-0${n}`, diameter: "Y16", qty: 4, segment: n, location: "C1", ...extra })
const links = (n, qty) => ({ mark: `${qty}Y8-09-200-LINKS`, diameter: "Y8", qty, spacing_mm: 200, segment: n, role: "LINKS", location: "C1" })
const run = (bars, extra = {}) => calculateRcTakeoff({ laps, columns_rc: [column], bars, ...extra }).rebar.find((r) => r.size === "Y16")
const cuts = (r) => r.parts.map((p) => p.cuttingMm)

test("column: each group is its own extent plus lap", () => {
  const r = run([main(1, { extent_mm: 1500 }), main(2, { extent_mm: 3600 }), main(3, { extent_mm: 600, lap_mm: 500 })])
  assert.deepEqual(cuts(r), [2300, 4400, 1100])
  assert.equal(r.lengthM, 62.4) // 8 × 7.8
  assert.equal(r.status, "CALCULATED")
})

test("column: levels give segment heights", () => {
  assert.deepEqual(cuts(run([main(1, { from_level: -1.2, to_level: 0 }), main(2, { from_level: 0, to_level: 4.8 })])), [2000, 5600])
  const levels = { notes: [{ name: "FOUNDATION LEVEL", value: -1 }, { name: "GROUND FLOOR LEVEL", value: 0 }, { name: "FIRST FLOOR LEVEL", value: 3 }, { name: "ROOF LEVEL", value: 5 }] }
  const r = run([main(1), main(2), main(3)], { levels })
  assert.deepEqual(cuts(r), [1800, 3800, 2800])
  assert.equal(r.lengthM, 67.2) // 8 × 8.4
})

test("column: link zones give segment heights in bottom-up order", () => {
  const r = run([links(2, 20), links(1, 9), main(1), main(2)])
  assert.deepEqual(cuts(r), [2600, 4800]) // 9 × 200 and 20 × 200, not scaled to 6000
  assert.equal(r.lengthM, 59.2)
})

test("column: unknown segments are ASSUMED with a range and never split equally", () => {
  const two = run([main(1), main(2)])
  const three = run([main(1), main(2), main(3)])
  for (const r of [two, three]) {
    for (const p of r.parts) {
      assert.equal(p.cutStatus, "ASSUMED")
      assert.match(p.cutBasis, /ASSUMED/)
      assert.deepEqual(p.cutRangeMm, [1600, 6800]) // one lap to full height, plus lap
      assert.equal(p.cuttingMm, 4200)
    }
    assert.equal(r.status, "ASSUMED")
  }
  assert.deepEqual(two.rangeM, [25.6, 108.8])
  // A known group keeps its own length beside an unknown one.
  assert.deepEqual(cuts(run([main(1, { extent_mm: 2000 }), main(2)])), [2800, 4200])
})

// One flight: 2400 going, 1000 rise, slope 2600.
const stairs = { count: 1, going_mm: 2400, flight_rise_mm: 1000, width_mm: 1200, waist_mm: 150, landing_mm: 1200 }
const sb = (n, face, extra = {}) => ({ mark: `8Y12-0${n}-150-${face}`, diameter: "Y12", qty: 8, spacing_mm: 150, role: face, location: "Staircase", flight: "Flight A", ...extra })
const stair = (bars, extra = {}) => calculateRcTakeoff({ laps, cover_mm: 25, stairs, bars, ...extra }).rebar[0]

test("stair: bottom bars use the slope length plus anchorage, whatever the number of groups", () => {
  assert.deepEqual(cuts(stair([sb(1, "B1")])), [3200])
  const r = stair([sb(1, "B1"), sb(2, "B1"), sb(3, "B1")])
  assert.deepEqual(cuts(r), [3200, 3200, 3200])
  assert.equal(r.lengthM, 76.8)
})

test("stair: top bars use their drawn extent over flight and landing plus anchorage", () => {
  const r = stair([sb(1, "T1", { flight_extent_mm: 1200, landing_extent_mm: 500 }), sb(2, "T1", { extent_mm: 900 })])
  assert.deepEqual(cuts(r), [2400, 1500]) // 1200 × 2600/2400 = 1300 + 500 + 600
  assert.equal(r.lengthM, 31.2)
  const unknown = stair([sb(1, "T1"), sb(2, "T1")])
  assert.deepEqual(unknown.parts.map((p) => p.cutRangeMm), [[1250, 3200], [1250, 3200]])
  assert.deepEqual(cuts(unknown), [2225, 2225])
})

test("stair: distribution bars are the width less cover", () => {
  const r = stair([{ ...sb(1, "B2"), mark: "16Y12-01-150-B2", qty: 16 }], { cover_mm: 30 })
  assert.deepEqual(cuts(r), [1140])
  assert.equal(r.lengthM, 18.24)
})

test("stair: a missing rise is ASSUMED between 25° and 40°", () => {
  const [p] = stair([sb(1, "B1")], { stairs: { ...stairs, flight_rise_mm: 0 } }).parts
  assert.equal(p.cuttingMm, 3371) // √(2400² + 1384.8²) = 2771
  assert.deepEqual(p.cutRangeMm, [3248, 3733])
})

test("extents written in the text layer reach the calculator", () => {
  assert.deepEqual(parseBarExtent("4Y16-02 FROM -1.200 TO +0.300 LAP 700"), { from_level: -1.2, to_level: 0.3, lap_mm: 700 })
  assert.deepEqual(parseBarExtent("8Y12-03-150-T1 900 INTO FLIGHT 400 INTO LANDING"), { flight_extent_mm: 900, landing_extent_mm: 400 })
  const textParse = parseRcTextItems([
    { text: "COLUMN C1 (300x300) 2 Nos.", x: 100, y: 900 },
    { text: "4Y16-01 EXTENT 2500", x: 100, y: 700 },
  ])
  const read = mergeRcCropReads({ textParse })
  assert.equal(calculateRcTakeoff({ ...read, laps }).rebar[0].lengthM, 26.4)
})

const seg = (x1, y1, x2, y2, w) => ({ x1, y1, x2, y2, w })

test("drawn column bars are measured net of their overlap", () => {
  const vectors = {
    segments: [seg(100, 100, 100, 700, 0.5), seg(130, 100, 130, 700, 0.5), seg(125, 720, 125, 400, 1), seg(120, 460, 120, 105, 1)],
    dots: [],
  }
  const region = { x: 0, y: 0, width: 300, height: 800 }
  assert.deepEqual(measureColumnBars(vectors, region, 10), { drawn_height_mm: 6000, extents_mm: [2600, 3550] })
  assert.equal(measureColumnBars({ segments: vectors.segments.slice(0, 2), dots: [] }, region, 10), null)
})

test("drawn stair bars are split at the landing and tied to their label", () => {
  const treads = Array.from({ length: 7 }, (_, i) => seg(100, 230 + i * 30, 220, 230 + i * 30, 0.5))
  const vectors = {
    segments: [...treads, seg(100, 200, 100, 440, 0.5), seg(150, 150, 150, 320, 1), seg(40, 260, 215, 260, 0.3)],
    dots: [{ x: 150, y: 260 }],
  }
  const m = measureStairBars(vectors, { x: 0, y: 0, width: 400, height: 600 }, 10, { width_mm: 1200, tread_mm: 300, treads: 8 })
  assert.deepEqual(attachStairExtents(m, [{ full_mark: "8Y12-01-150-T1", x: 70, y: 255 }]), [
    { full_mark: "8Y12-01-150-T1", area: "", flight_extent_mm: 1200, landing_extent_mm: 500 },
  ])
})

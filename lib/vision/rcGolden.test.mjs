import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createJiti } from "jiti"
import { mergeRcCropReads } from "./rcCropMerge.js"
import { looksLikeRcDetailDrawing, parseRcTextItems } from "./rcDrawingText.js"
import { calculateRcTakeoff, validateRcSums } from "./rcTakeoff.js"
import { tileGrid, textForTile, zoneForText } from "./pdfTileGrid.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { "@": root } })
const { buildRcColumnSchedule, rcColumnQuote } = await jiti.import("../../components/fortress/rcColumnFormula.js")

// Recorded inputs only: the PDF text layer, the JSON Gemini returned for each crop,
// and the bar extents scaled from the 1:25 details.
const fixture = JSON.parse(readFileSync(new URL("./karandaGolden.fixture.json", import.meta.url), "utf8"))
const textParse = parseRcTextItems(fixture.page.items)
const merged = mergeRcCropReads({ textParse, crops: fixture.crops, page: fixture.page, measured: fixture.measured })
const result = calculateRcTakeoff(merged)
const row = (schedule, id) => schedule.find((r) => r.id === id)
const sum = (parts) => Math.round(parts.reduce((s, p) => s + p.lengthM, 0) * 1000) / 1000
const allParts = (t) => t.rebar.flatMap((r) => r.parts.map((p) => ({ ...p, size: r.size })))
// Only floating-point noise is allowed. Every figure is already rounded to 3 places.
const same = (a, b, what = "") => assert.ok(Math.abs(a - b) < 0.0005, `${what} ${a} != ${b}`)

/*
 * Hand take-off of drawing 421/SL/05.
 *
 * Concrete, m3
 *   B1 13 × 1.0 × 1.0 × 0.30 = 3.900; B2 16 × 1.4 × 1.4 × 0.35 = 10.976
 *   C1 1.460 + 1.217; C1a 0.609; C2 6.808 + 5.957; C3 1.318
 *   Stairs 3 × 5.04 × 1.30 × 0.175 = 3.440
 * Formwork, m2
 *   Bases 13 × 4.0 × 0.30 + 16 × 5.6 × 0.35
 *   Columns 25.39 + 21.16 + 10.59 + 78.94 + 69.07 + 19.10
 *   Stairs 19.66 soffit + 5.29 edges
 * Y10 links, m (40 cover, 10d hooks)
 *   350 × 0.800 + 585 × 1.260 + 88 × 1.030 + 24 × 2.830
 * Column main bars: drawn extent + 45d lap
 *   Y16: C1 44 × 5.790 + C1a 8 × 6.950 + C2 60 × 9.060 + C3 12 × 10.220 = 976.600
 *   Y12: C1 and C1a 26 × 1.070 + C2 60 × 9.590 + C3 6 × 1.070 = 609.640
 * Base Y16: 156 × 0.900 + 256 × 1.300 = 473.200
 * Stairs: slope = √(2520² + 1625²) = 2999; plan × 2999/2520
 *   Bottom Y12: 5 groups × 24 × (2.999 + 0.540) = 424.680
 *   Top Y12: 24 × (2.045 + 1.998 + 3.789 + 3.378 + 1.904) = 314.736
 *   U-bar 04: 24 × (2 × 0.666 + 0.540) = 44.928
 *   Top 03, no extent: 15 × (1.875 + 0.540) = 36.225, range 1.290–3.539
 *   Distribution: 300 × 1.250 + 48 × 2.750 = 507.000
 *   Bottom Y16: 9 × (2.999 + 0.720) = 33.471
 */
const EXPECTED = {
  concrete: { base: 14.876, column: 17.369, staircase: 3.44, total: 35.685 },
  formwork: { base: 46.96, column: 224.25, staircase: 24.95, total: 296.16 },
  rebar: { Y10: 1175.66, Y12: 1937.209, Y16: 1483.271 },
  split: { columnY12: 609.64, columnY16: 976.6, baseY16: 473.2, stairY12: 1327.569, stairY16: 33.471 },
}

function assertExpectedTotals(t) {
  for (const kind of ["base", "column", "staircase"]) {
    same(t.concrete.groups.find((g) => g.kind === kind)?.volumeM3, EXPECTED.concrete[kind], `${kind} concrete`)
    same(t.formworkGroups.find((g) => g.kind === kind)?.areaM2, EXPECTED.formwork[kind], `${kind} formwork`)
  }
  same(t.concrete.volumeM3, EXPECTED.concrete.total, "concrete")
  same(t.formwork.areaM2, EXPECTED.formwork.total, "formwork")
  assert.deepEqual(t.rebar.map((r) => r.size), Object.keys(EXPECTED.rebar))
  for (const r of t.rebar) same(r.lengthM, EXPECTED.rebar[r.size], r.size)
  const of = (kind, size) => sum(allParts(t).filter((p) => p.kind === kind && p.size === size))
  same(of("column", "Y12"), EXPECTED.split.columnY12, "column Y12")
  same(of("column", "Y16"), EXPECTED.split.columnY16, "column Y16")
  same(of("base", "Y16"), EXPECTED.split.baseY16, "base Y16")
  same(of("staircase", "Y12"), EXPECTED.split.stairY12, "stair Y12")
  same(of("staircase", "Y16"), EXPECTED.split.stairY16, "stair Y16")
}

test("Karanda golden take-off matches the hand take-off", () => {
  assertExpectedTotals(result)
  const { schedule, errors } = buildRcColumnSchedule(merged)
  assert.equal(looksLikeRcDetailDrawing(textParse.text), true)
  assert.equal(merged.drawing_type, "rc_columns")
  assert.equal(result.baseCount, 29)
  assert.equal(result.columnCount, 30)
  assert.deepEqual(errors, [])
  same(Number(row(schedule, "concrete-c25").meters), 35.685)
  same(Number(row(schedule, "formwork-total").meters), 296.16)
  same(Number(row(schedule, "rebar-y10").meters), 1175.66)
  same(Number(row(schedule, "rebar-y12").meters), 1937.209)
  same(Number(row(schedule, "rebar-y16").meters), 1483.271)
  for (const r of schedule) {
    assert.ok(["CALCULATED", "ASSUMED", "CONFLICT"].includes(r.status), r.id)
    assert.ok(r.memberParts.every((p) => p.formula), r.id)
  }
  assert.ok(merged.bars.every((b) => b.crop))
  assert.ok([...merged.columns_rc, ...merged.bases].every((m) => /^Crop \d of 6/.test(m.crop)))
})

test("a wrong but internally consistent total fails", () => {
  // Every cut length 10% short, with rows and totals rebuilt so that they still add up.
  const short = {
    ...result,
    rebar: result.rebar.map((r) => {
      const parts = r.parts.map((p) => ({ ...p, cuttingMm: p.cuttingMm * 0.9, lengthM: Math.round(p.lengthM * 900) / 1000 }))
      return { ...r, parts, lengthM: sum(parts) }
    }),
  }
  assert.deepEqual(validateRcSums(short), [])
  assert.throws(() => assertExpectedTotals(short), assert.AssertionError)

  // The old rule: C1's 4600 mm split equally over its three bar groups.
  const equal = calculateRcTakeoff({
    ...merged,
    bars: merged.bars.map((b) => (/COLUMN C1 \(/.test(b.location) && !/LINKS/.test(b.mark) ? { ...b, extent_mm: 1533 } : b)),
  })
  assert.deepEqual(validateRcSums(equal), [])
  assert.throws(() => assertExpectedTotals(equal), assert.AssertionError)

  // Stair bottom bars cut to the plan going.
  const plan = calculateRcTakeoff({
    ...merged,
    bars: merged.bars.map((b) => (/-175-B1$/.test(b.mark) ? { ...b, cutting_mm: 2520 + 540 } : b)),
  })
  assert.deepEqual(validateRcSums(plan), [])
  assert.throws(() => assertExpectedTotals(plan), assert.AssertionError)

  // One column left out of the whole calculation.
  const fewer = calculateRcTakeoff(merged, { "column-c3-all": { count: 1 } })
  assert.deepEqual(validateRcSums(fewer), [])
  assert.throws(() => assertExpectedTotals(fewer), assert.AssertionError)
})

test("formwork is priced once", () => {
  const { schedule } = buildRcColumnSchedule(merged)
  assert.deepEqual(["formwork-bases", "formwork-columns", "formwork-staircase"].map((id) => Number(row(schedule, id).qty)), [46.96, 224.25, 24.95])
  assert.equal(rcColumnQuote({ jobType: "rc_columns", schedule }).formworkM2, 296.16)
})

test("each column bar group is cut to its own drawn extent plus lap", () => {
  const main = allParts(result).filter((p) => p.kind === "column" && p.role === "main")
  const cuts = (where) => main.filter((p) => p.where === where).map((p) => `${p.mark} ${p.cuttingMm}`).sort()
  assert.deepEqual(cuts("C1 Lower"), ["2Y12-04 1070", "4Y16-02 2450", "4Y16-03 3340"])
  assert.deepEqual(cuts("C1a"), ["2Y12-04 1070", "4Y16-02 2450", "4Y16-03 4500"])
  assert.deepEqual(cuts("C2 Lower"), ["4Y12-03 2320", "4Y12-05 3740", "4Y12-07 2460", "4Y12-08 1070", "4Y16-02 2500", "4Y16-04 3920", "4Y16-06 2640"])
  assert.deepEqual(cuts("C3"), ["3Y12-05 1070", "6Y16-02 2500", "6Y16-03 3920", "6Y16-04 3800"])
  assert.equal(main.length, 27)
  assert.ok(main.every((p) => /^drawn bar extent/.test(p.cutBasis) && !p.cutRangeMm))
  assert.deepEqual(result.missingRebar, [])
})

test("staircase bars follow the slope, top extent and width rules", () => {
  const stair = allParts(result).filter((p) => p.kind === "staircase")
  const table = Object.fromEntries(stair.map((p) => [`${p.mark} ${p.flight}`, `${p.role} ${p.perMember * p.times} × ${p.cuttingMm}`]))
  assert.equal(stair.length, 18)
  assert.deepEqual(table, {
    "8Y10-01-175-LINKS Flight A": "links 24 × 2830",
    "8Y12-07-175-T1 Flight B": "main 24 × 2045",
    "8Y12-07-175-T1 Flight A": "main 24 × 1998",
    "8Y12-07-175-B1 Flight B": "main 24 × 3539",
    "8Y12-07-175-B1 Flight A": "main 24 × 3539",
    "8Y12-09-175-T1 Flight B": "main 24 × 3789",
    "8Y12-10-175-B1 Flight B": "main 24 × 3539",
    "8Y12-05-175-T1 Flight A": "main 24 × 3378",
    "8Y12-05-175-B1 Flight A": "main 24 × 3539",
    "8Y12-11-175-T1 Flight B": "main 24 × 1904",
    "8Y12-11-175-B1 Flight B": "main 24 × 3539",
    "8Y12-04-175-UB Flight A": "main 24 × 1872",
    "8Y12-08-175-T2 Landing": "distribution 24 × 2750",
    "8Y12-08-175-B2 Landing": "distribution 24 × 2750",
    "50Y12-06-175-T2 All flights": "distribution 150 × 1250",
    "50Y12-06-175-B2 All flights": "distribution 150 × 1250",
    "5Y12-03-250-T1 Flight A": "main 15 × 2415",
    "3Y16-02-250-B1 Flight A": "main 9 × 3719",
  })
  assert.deepEqual(result.rebar[1].rangeM, [1920.334, 1954.069])
  for (const p of allParts(result)) assert.match(p.note, /Source: .+Location: .+Basis: .+Cut length: /)
})

test("without measured extents Karanda columns are ASSUMED with a range", () => {
  const t = calculateRcTakeoff(mergeRcCropReads({ textParse, crops: fixture.crops, page: fixture.page }))
  // C1 has two segments (1500 and 3200 between levels; link zones 2200 and 3000) for three groups.
  const p = allParts(t).find((x) => x.where === "C1 Lower" && x.mark === "4Y16-02")
  assert.equal(p.cutStatus, "ASSUMED")
  assert.deepEqual(p.cutRangeMm, [1500 + 720, 3200 + 720])
  assert.equal(p.cuttingMm, 2350 + 720)
  // C3 runs from the lower foundation to the upper top, so only its link zones bound the range.
  assert.deepEqual(allParts(t).find((x) => x.mark === "6Y16-02").cutRangeMm, [2200 + 720, 3600 + 720])
})

test("C2 conflict shows both impacts and heights reconcile", () => {
  const c = result.conflicts.find((x) => x.memberId === "column-c2-lower")
  const [s, d] = c.options
  assert.match(s.label, /345x345/)
  assert.match(d.label, /230x230/)
  assert.deepEqual([s.concreteM3, s.formworkM2, s.linkCutMm, s.linkM], [6.808, 78.94, 1260, 393.12])
  assert.deepEqual([d.concreteM3, d.formworkM2, d.linkCutMm, d.linkM], [3.026, 52.62, 800, 249.6])
  const alt = calculateRcTakeoff(merged, { [c.memberId]: { choice: "detail" } })
  same(alt.concrete.volumeM3, 31.903)
  same(alt.formwork.areaM2, 269.84)
  same(alt.rebar[0].lengthM, 1032.14)
  assert.equal(alt.columns.find((x) => x.id === c.memberId).status, "CONFLICT")
  assert.deepEqual(result.heightConflicts, [])
  assert.equal(result.checks.filter((x) => x.kind === "height" && /reconciles/.test(x.message)).length, 6)
  assert.ok(result.checks.some((x) => x.kind === "totals" && /C1a/.test(x.message) && /B2/.test(x.message)))
})

test("inconsistent totals are caught", () => {
  const bad = { ...result, concrete: { ...result.concrete, volumeM3: 32.245 }, formwork: { ...result.formwork, areaM2: 224.25 } }
  const messages = validateRcSums(bad).map((e) => e.message).join(" ")
  assert.match(messages, /Total concrete/)
  assert.match(messages, /Total formwork/)
  const r = result.rebar[0]
  assert.equal(validateRcSums({ ...result, rebar: [{ ...r, lengthM: r.lengthM + 5 }] }).length, 1)
})

test("beams, slabs and walls join both totals and need main bars", () => {
  const t = calculateRcTakeoff(mergeRcCropReads({
    crops: [{
      tileIndex: 0, zone: "schedules", zoneHint: "schedules",
      schedules: [
        { type: "beam", mark: "BM1", count: 2, size: "230x450", height: 4000, main_bars: "3Y16" },
        { type: "slab", mark: "S1", count: 1, size: "5000x4000", depth: 150 },
        { type: "wall", mark: "W1", count: 1, size: "3000x200", height: 2500 },
      ],
    }],
  }))
  same(t.concrete.volumeM3, 5.328)
  same(t.formwork.areaM2, 46.74)
  same(t.rebar[0].lengthM, 28.32)
  assert.deepEqual(t.missingRebar.map((m) => m.title), ["Slab main bars not found", "Wall main bars not found"])
  assert.equal(t.others[1].status, "CONFLICT")
  assert.deepEqual(t.errors, [])
})

test("missing column main bars raise a CONFLICT", () => {
  const t = calculateRcTakeoff({ columns_rc: [{ mark: "C9", size: "300x300", qty: 2, height_mm: 3000 }], bars: [{ mark: "15Y8-01-200-LINKS", diameter: "Y8", qty: 15, role: "LINKS", location: "C9" }] })
  assert.equal(t.columns[0].status, "CONFLICT")
  assert.match(t.checks[0].message, /Column main bars not found/)
})

test("stair labels: per-flight, total and overlapping copies", () => {
  // Each flight: 3000 going, 10 × 160 rise, slope √(3000² + 1600²) = 3400.
  const stairs = { count: 1, going_mm: 6000, risers: 20, riser_mm: 160, width_mm: 1000, waist_mm: 150, flights: ["FLIGHT A", "FLIGHT B"] }
  const bar = (mark, qty, crop, extra = {}) => ({ mark, diameter: "Y12", qty, spacing_mm: 200, role: mark.slice(-2), location: "Staircase", crop, ...extra })
  const run = (bars) => allParts(calculateRcTakeoff({ stairs, bars }))
  const typical = run([bar("5Y12-01-200-B1", 5, "c1"), bar("5Y12-01-200-B1", 5, "c2")])
  assert.equal(typical.length, 1)
  assert.equal(typical[0].times, 2)
  assert.equal(typical[0].cuttingMm, 3940)
  const both = run([bar("30Y12-02-200-B2", 30, "c1")])
  assert.equal(both[0].role, "distribution")
  assert.equal(both[0].times, 1)
  assert.equal(both[0].cuttingMm, 950)
  const named = run([bar("5Y12-01-200-B1", 5, "c1", { flight: "Flight A" }), bar("5Y12-01-200-B1", 5, "c2", { flight: "Flight A" }), bar("5Y12-01-200-B1", 5, "c1", { flight: "Flight B" })])
  assert.deepEqual(named.map((p) => p.times), [1, 1])
  assert.equal(run([bar("5Y12-01-200-B1", 5, "c1", { basis: "total" })])[0].times, 1)
})

test("stacked segments that each equal the full height are flagged", () => {
  const levels = { notes: [{ name: "FOUNDATION LEVEL", value: -1 }, { name: "ROOF LEVEL", value: 5 }] }
  const col = (level, h) => ({ mark: "C1", level, size: "300x300", qty: 4, height_mm: h })
  const bad = calculateRcTakeoff({ levels, columns_rc: [col("Lower", 6000), col("Upper", 6000)] })
  assert.match(bad.heightConflicts[0].message, /possible double-counted height/)
  assert.equal(bad.columns[0].height_mm, 3000)
  const good = calculateRcTakeoff({ levels, columns_rc: [col("Lower", 3200), col("Upper", 2800)] })
  assert.deepEqual(good.heightConflicts, [])
})

test("a vaguer copy of a bar is not counted twice", () => {
  const extra = { mark: "11Y10-01-200-LINKS", diameter: "Y10", qty: 11, role: "LINKS", location: "COLUMN C1" }
  const r = calculateRcTakeoff({ ...merged, bars: [extra, ...merged.bars] })
  assert.equal(r.rebar[0].lengthM, 1175.66)
})

test("editing a dimension recalculates locally", () => {
  // B1 Lower doubled: 8 more bases of 0.3 m3, 1.2 m2 and 10.8 m of Y16.
  const edited = calculateRcTakeoff(merged, { "base-b1-lower": { count: 16 } })
  same(edited.concrete.volumeM3, 38.085)
  same(edited.baseFormwork.areaM2, 56.56)
  same(edited.rebar[2].lengthM, 1569.671)
})

test("zones come from the text in each crop", () => {
  const [first] = tileGrid(300, 200)
  assert.equal(zoneForText(textForTile([{ text: "COLUMN SCHEDULE", x: 5, y: 5 }], first)), "schedules")
  assert.equal(zoneForText("DRAWN: | CHECKED:"), "title block")
  assert.equal(zoneForText(""), "")
})

test("another drawing with gaps still gets assumed quantities", () => {
  const read = mergeRcCropReads({
    textParse: parseRcTextItems([{ text: "Y25 bars in notes", x: 0, y: 0 }]),
    crops: [
      {
        tileIndex: 4,
        zone: "schedules",
        confidence: 0.9,
        unreadable: [],
        schedules: [
          { type: "base", mark: "F1", count: 4, size: "1500x1200", height: null, depth: 400 },
          { type: "column", mark: "C7", count: 4, size: "300x400", height: null, depth: null },
        ],
      },
      {
        tileIndex: 0,
        zone: "bases",
        confidence: 0.8,
        unreadable: ["cover note"],
        members: [{ type: "base", mark: "F1", count: 3, dimensions: "1500x1200x400", location: "BASE F1" }],
        bars: [
          { full_mark: "Y20-150", diameter: "Y20", quantity: null, spacing: 150, length: null, location: "BASE F1" },
          { full_mark: "6Y16", diameter: "Y16", quantity: 6, spacing: null, length: 3200, location: "COLUMN C7" },
          { full_mark: "6Y16", diameter: "Y16", quantity: 6, spacing: null, length: 3200, location: "C7" },
        ],
      },
    ],
  })
  const r = calculateRcTakeoff(read)
  assert.equal(r.bases[0].status, "CONFLICT")
  assert.equal(r.baseCount, 4)
  assert.equal(r.columns[0].status, "ASSUMED")
  same(r.concrete.volumeM3, 4.32)
  assert.equal(r.columnFormwork.areaM2, 16.8)
  assert.equal(r.formwork.areaM2, 25.44)
  // Y20: floor(1200 / 150) + 1 = 9 bars × 4 × 1.4 m. Y25: one unplaced bar at the 1 m default.
  assert.deepEqual(r.rebar.map((b) => [b.size, b.lengthM]), [["Y16", 76.8], ["Y20", 50.4], ["Y25", 1]])
  assert.equal(r.rebar[0].status, "CALCULATED")
  assert.match(read.unread_zones[0], /Crop 1 of 6.*cover note/)
})

test("whole-sheet reads without cut lengths use the same engine", () => {
  const { schedule } = buildRcColumnSchedule({
    drawing_type: "rc_columns",
    columns_rc: [{ mark: "C1", size: "230x230", qty: 5 }],
    bar_marks: [{ storey: "C1", mark: "01", size: "Y12", qty: 4, cutting_mm: 0 }],
  })
  assert.equal(Number(row(schedule, "concrete-c25").qty), 0.794)
  assert.equal(Number(row(schedule, "formwork-total").qty), 13.8)
  assert.equal(Number(row(schedule, "rebar-y12").meters), 70.8)
  assert.deepEqual(row(schedule, "rebar-y12").memberParts[0].cutRangeMm, [3240, 4140])
})

test("an empty extraction is blocked", () => {
  const r = calculateRcTakeoff(mergeRcCropReads({ crops: [{ tileIndex: 2, zone: "details", unreadable: ["whole crop"] }] }))
  assert.match(r.errors[0].crop, /Crop 3 of 6/)
})

test("steel GA text stays out of RC mode", () => {
  assert.equal(looksLikeRcDetailDrawing("RAFTERS PURLINS GIRTS portal frame Y12 in slab"), false)
  assert.equal(looksLikeRcDetailDrawing("Slab reinforced with Y20"), true)
})

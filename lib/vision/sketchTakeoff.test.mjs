import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createJiti } from "jiti"
import {
  SKETCH_TILES,
  assembleSketchExtraction,
  calculateSketch,
  confirmSketchSections,
  crossCheckSketch,
  dimensionMetres,
  holdSketchForReview,
  lockSketchExtraction,
  sketchExtraction,
  sketchUnitWeight,
  validateSketchOutput,
} from "./sketchTakeoff.js"
import { readDetection, routesToSketch, runSketchPipeline } from "./sketchPipeline.js"
import { buildMemberTakeoff } from "./memberTakeoff.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { "@": root } })
const { mergeScheduleWithExtraction, projectToExtraction } = await jiti.import("../../components/fortress/steelVision.js")
const { createEmptyDrawingSession, deriveSessionViews, buildDrawingExplanation } = await jiti.import("../../components/fortress/drawingSession.js")

// Raw vision readings recorded from "Ancel drawing.jpeg".
const ancel = JSON.parse(readFileSync(new URL("./ancelGolden.fixture.json", import.meta.url), "utf8"))
const GOLDEN = [["I Beam", 16.0], ["Channel", 13.8]]

const FULL = { id: "full", name: "Full image", rect: [0, 0, 1, 1], tile: false }
const tile = (i) => ({ ...SKETCH_TILES[i], tile: true })
const label = (text, box = [100, 100, 150, 300], confidence = 0.95) => ({ label: text, box, confidence })
const member = (patch = {}) => ({ section: "S1", where: "side", position: "outer_side", quantity: 2, length: ["3m"], basis: "written", marks: [], box: [200, 200, 250, 300], confidence: 0.9, ...patch })
const pass1 = (...labels) => [{ view: FULL, read: { sections: labels.map((l, i) => label(l, [100 + i * 200, 100, 150 + i * 200, 300])) } }]
const pass2 = (members, dimensions = []) => [{ view: FULL, read: { dimensions, members } }]
const build = (members, labels = ["Channel 100x50"], dimensions) => assembleSketchExtraction(pass1(...labels), pass2(members, dimensions))
const totals = (out) => out.members.map((m) => [m.sectionType, m.totalLengthM])

function assertAncel(out) {
  assert.deepEqual(out.errors, [])
  assert.equal(out.drawingType, "SKETCH")
  assert.equal(out.members.length, 2, "Ancel sketch must give exactly 2 rows")
  assert.deepEqual(out.members.map((m) => m.sectionType).sort(), ["Channel", "I Beam"])
  assert.deepEqual(totals(out), GOLDEN)
}

test("golden: Ancel sketch gives exactly I Beams 16.0 m and Channels 13.8 m", () => {
  const sketch = assembleSketchExtraction(ancel.pass1, ancel.pass2)
  assert.equal(sketch.sections.length, 2)
  assert.equal(sketch.locked, true)
  const out = calculateSketch(sketch)
  assertAncel(out)
  for (const m of out.members) {
    for (const key of ["sectionType", "sectionSize", "quantity", "lengthEachM", "totalLengthM", "proofLabel", "confidence", "status"]) assert.ok(key in m, key)
    assert.equal(m.status, "CALCULATED")
    assert.ok(m.proofLabel && m.crop?.id)
    assert.equal(m.unitWeight, null, "unknown sizes get no guessed weight")
  }
  assert.ok(out.flagged.some((f) => /brac/i.test(f.item)))
})

test("golden check fails when an extra member type appears", () => {
  const out = calculateSketch(assembleSketchExtraction(ancel.pass1, ancel.pass2))
  assert.throws(() => assertAncel({ ...out, members: [...out.members, { ...out.members[0], sectionType: "Angle" }] }))
})

test("pipeline replays Ancel through full image and crops, limiting pass 2 to confirmed sections", async () => {
  const calls = []
  const img = "data:image/jpeg;base64,AAAA"
  const read = async (images, prompt) => {
    calls.push({ images: images.length, prompt })
    const pass = prompt.startsWith("SKETCH PASS 1") ? ancel.pass1 : ancel.pass2
    return images.length === 1 ? pass[0].read : { crops: pass.slice(1).map((p, i) => ({ image: i + 1, ...p.read })) }
  }
  const { extraction } = await runSketchPipeline({ full: img, tiles: SKETCH_TILES.map((t) => ({ id: t.id, dataUrl: img })), read })
  assert.deepEqual(calls.map((c) => c.images), [1, 4, 1, 5, 1])
  assert.match(calls[2].prompt, /S1:[\s\S]*S2:/)
  assert.doesNotMatch(calls[2].prompt, /S3:|bracing/i)
  assertAncel(calculateSketch(extraction))
})

test("only a clear sketch leaves the RC and steel path", () => {
  assert.ok(routesToSketch(readDetection({ drawingType: "SKETCH", confidence: 0.9 })))
  for (const kind of ["RC", "STEEL_SCHEDULE", "OTHER", ""]) assert.ok(!routesToSketch(readDetection({ drawingType: kind, confidence: 1 })))
  assert.ok(!routesToSketch(readDetection({ drawingType: "SKETCH", confidence: 0.5 })))
})

test("repeated labels merge and unproven roles are flagged", () => {
  const { sections, flagged } = confirmSketchSections([
    { view: FULL, read: { sections: [label("Channel iron 38x75"), label("Channel 75x38"), label("I Beam"), label("Bracing"), label("floor hole 100mm"), label("Purlins")], otherLabels: [{ label: "Bolts" }] } },
    { view: tile(0), read: { sections: [label("38x75")] } },
  ])
  assert.deepEqual(sections.map((s) => s.type), ["Channel", "I Beam"])
  assert.deepEqual(flagged.map((f) => f.item), ["Bracing", "Purlins", "Bolts"])
})

test("identical members merge and continuous members stay whole", () => {
  const out = calculateSketch(build([
    member({ where: "back", quantity: 1, length: ["2400", "2500"] }),
    member({ where: "front", quantity: 1, length: ["4900", "2400", "2500"], basis: "opposite_side", box: [600, 200, 650, 300] }),
  ]))
  assert.deepEqual(out.members[0].parts.map((p) => [p.quantity, p.lengthEachM]), [[2, 4.9]])
  const marked = calculateSketch(build([member({ quantity: 1, length: ["2400", "2500"], marks: ["B1", "B2"] })]))
  assert.deepEqual(marked.members[0].parts.map((p) => p.lengthEachM), [2.4, 2.5])
})

test("crop readings are deduplicated and crop segments do not add length", () => {
  const sketch = assembleSketchExtraction(pass1("Channel 100x50"), [
    ...pass2([member({ length: ["4900"] }), member({ length: ["4900"] })]),
    { view: tile(0), read: { members: [member({ length: ["4900"], quantity: 1 }), member({ length: ["2400"], quantity: 1, box: [500, 500, 550, 600] })] } },
    { view: tile(1), read: { members: [member({ length: ["2500"], quantity: 1 })] } },
  ])
  assert.equal(sketch.locked, true)
  assert.equal(sketch.rows[0].crop.id, "t1")
  assert.deepEqual(totals(calculateSketch(sketch)), [["Channel", 9.8]])
})

test("a written total is not double counted", () => {
  const out = calculateSketch(build([member({ totalLength: "Total 13.8m", length: [] }), member({ box: [700, 700, 750, 800] })]))
  assert.deepEqual(totals(out), [["Channel", 13.8]])
  assert.equal(out.members[0].lengthEachM, null)
})

test("misread totals and chains are corrected or held for review", () => {
  const { sections } = confirmSketchSections([{ view: FULL, read: { sections: [{ ...label("70x35", [485, 170, 545, 300]), type: "I Beam" }, label("I Beam", [565, 190, 605, 325])] } }])
  assert.deepEqual(sections.map((s) => [s.type, s.size]), [["I Beam", "70x35"]])
  const fixed = calculateSketch(build([member({ length: ["2400", "2500"], totalLength: "4900" }), member({ length: ["2m"], box: [700, 700, 750, 800] })]))
  assert.deepEqual(totals(fixed), [["Channel", 13.8]])
  assert.equal(build([member({ length: ["4900", "2m", "2m"] })]).locked, false)
  assert.equal(build([member({ length: [], totalLength: "4900" })]).locked, false)
  assert.equal(calculateSketch(holdSketchForReview(build([member()]), "Check")).pending, true)
  const first = build([member()])
  assert.equal(crossCheckSketch(first, build([member()])), first)
  const held = crossCheckSketch(first, build([member({ quantity: 4 }), member({ length: ["5m"] })]))
  assert.equal(held.locked, false)
  assert.deepEqual(held.rows.map((r) => [r.quantity, r.status]), [[2, "CONFLICT"]])
  assert.equal(held.flagged[0].lengthEachM, 5)
})

test("inferred, unconfirmed and invented members stay out of the main table", () => {
  const out = calculateSketch(build([
    member(),
    member({ where: "middle", position: "inner", basis: "opposite_side", quantity: 1 }),
    member({ where: "extra", length: ["7m"], quantity: 1 }),
    member({ section: "S9", where: "rafters" }),
    member({ where: "base plates", quantity: 4 }),
    member({ where: "bracing", position: "diagonal", quantity: 1, box: [700, 700, 750, 800] }),
    member({ where: "stub", length: [], basis: "none" }),
  ], undefined, ["3m"]))
  assert.deepEqual(totals(out), [["Channel", 6]])
  assert.deepEqual(out.flagged.map((f) => f.status), ["FLAGGED", "FLAGGED", "ASSUMED", "ASSUMED", "ASSUMED", "FLAGGED"])
})

test("a labelled and sized plate is kept", () => {
  const out = calculateSketch(build([member({ where: "base plates", quantity: 4, length: [] })], ["Base plate 200x200x10"]))
  assert.equal(out.members[0].quantity, 4)
  assert.equal(out.members[0].unitWeight, 3.14)
})

test("low confidence waits for confirmation and corrections drive the totals", () => {
  const sketch = build([member({ confidence: 0.4 }), member({ length: ["2m"], box: [700, 700, 750, 800] })])
  assert.equal(sketch.locked, false)
  assert.deepEqual(calculateSketch(sketch).members, [])
  assert.ok(lockSketchExtraction(sketch, [{ ...sketch.rows[0], quantity: 0 }]).errors.length)
  const { errors, sketch: locked } = lockSketchExtraction(sketch, [
    { ...sketch.rows[0], quantity: "3" },
    { id: "new", sectionType: "angle", sectionSize: "50x50x5", totalLengthM: "5" },
  ])
  assert.deepEqual(errors, [])
  assert.equal(locked.confirmedBy, "user")
  assert.deepEqual(totals(calculateSketch(locked)), [["Channel", 9], ["Angle", 5]])
})

test("hard validation rejects extra, duplicate, zero and mismatched rows", () => {
  const sketch = build([member()])
  const out = calculateSketch(sketch)
  const [m] = out.members
  const check = (members) => validateSketchOutput({ members }, sketch.sections).join(" ")
  assert.equal(check([m]), "")
  assert.match(check([m, { ...m, sectionType: "Angle" }]), /exceed/)
  assert.match(check([{ ...m, totalLengthM: 0 }]), /zero length/)
  assert.match(check([{ ...m, totalLengthM: 7 }]), /does not equal/)
  assert.match(check([{ ...m, totalLengthM: 12, parts: [m.parts[0], m.parts[0]] }]), /duplicate/)
  const unproven = calculateSketch({ ...sketch, rows: [{ ...sketch.rows[0], crop: null }] })
  assert.deepEqual(unproven.members, [])
  assert.equal(unproven.flagged[0].reason, "No proof")
})

test("unit weight is never guessed", () => {
  assert.equal(sketchUnitWeight("I Beam", null).kgPerM, 0)
  assert.equal(sketchUnitWeight("I Beam", "70x35").kgPerM, 0)
  assert.equal(sketchUnitWeight("I Beam", "180x91").kgPerM, 14.94)
  assert.equal(sketchUnitWeight("Channel", "8.5 kg/m").kgPerM, 8.5)
  assert.deepEqual(["4900", "2m", "100mm", "2,5m"].map(dimensionMetres), [4.9, 2, 0.1, 2.5])
})

test("session tables follow the locked sketch only", () => {
  const extractionJson = { ...sketchExtraction(assembleSketchExtraction(ancel.pass1, ancel.pass2)), plates: [{ size: "200x200x10", qty: 4 }] }
  const { schedule } = mergeScheduleWithExtraction(extractionJson, [], { replace: true })
  const project = { jobType: "structure", drawingType: "sketch", extractionJson, schedule, memberTakeoff: buildMemberTakeoff(extractionJson) }
  const views = deriveSessionViews({ ...createEmptyDrawingSession(), totalOverrides: { Channels: "99" }, extraRows: [{ id: "x", material: "Bolts", lengthM: 4 }], weightOverrides: { "I Beams": "5" } }, project, {}, "")
  assert.deepEqual(views.extractionErrors, [])
  assert.deepEqual(views.totals.map((t) => [t.material, t.lengthM]), [["I Beams", 16], ["Channels", 13.8]])
  assert.equal(views.weightRows[0].totalKg, 80)
  assert.equal(views.weightRows[1].kgPerM, 0)
  assert.equal(views.priceRows.length, 2)
  assert.match(buildDrawingExplanation(project), /Channels: 13.80 m/)
  assert.deepEqual(projectToExtraction(project).sketch, extractionJson.sketch)
  const tampered = deriveSessionViews(createEmptyDrawingSession(), { ...project, schedule: [...schedule, { ...schedule[0], id: "extra" }] }, {}, "")
  assert.equal(tampered.extractionErrors.length, 1)
})

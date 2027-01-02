import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createJiti } from "jiti"
import { mergeRcCropReads } from "./rcCropMerge.js"
import { parseRcTextItems } from "./rcDrawingText.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { "@": root } })
const { buildRcColumnSchedule } = await jiti.import("../../components/fortress/rcColumnFormula.js")
const { createEmptyDrawingSession, deriveSessionViews, lengthMeasureLabel } = await jiti.import("../../components/fortress/drawingSession.js")
const { buildTakeoffProof, conflictCheck } = await jiti.import("../../components/fortress/takeoffProofModel.js")

const fixture = JSON.parse(readFileSync(new URL("./karandaGolden.fixture.json", import.meta.url), "utf8"))
const extractionJson = mergeRcCropReads({ textParse: parseRcTextItems(fixture.page.items), crops: fixture.crops, page: fixture.page })
const project = { jobType: "rc_columns", extractionJson, schedule: buildRcColumnSchedule(extractionJson).schedule }
const views = deriveSessionViews(createEmptyDrawingSession(), project, {}, "")
const model = buildTakeoffProof(views, project)

test("summary repeats the calculated totals and statuses", () => {
  const totals = views.totals.filter((r) => !r.memberKind && !r.rcMeta?.subtotal)
  assert.deepEqual(model.summary.map((s) => [s.qty, s.status]), totals.map((r) => [lengthMeasureLabel(r), r.status]))
  assert.deepEqual(model.sections.map((s) => s.items.map((i) => i.label)), [["Bases", "Columns", "Staircase"], ["Bases", "Columns", "Staircase"]])
})

test("each conflict is explained once, in Checks", () => {
  const c = model.checks.find((x) => x.label === "CONFLICT C2 Lower")
  assert.equal(c.text, "Schedule 345x345. Detail 230x230. Calculated with schedule value.")
  assert.equal(c.options.length, 2)
  assert.doesNotMatch(JSON.stringify([model.sections, model.tables, model.assumptions]), /Calculated with|schedule size/)
})

test("every rebar proof row is kept and grouped by member", () => {
  for (const item of model.tables[0].groups[0].items) {
    const row = views.totals.find((r) => r.id === item.id)
    assert.equal(item.groups.flatMap((g) => g.rows).length, row.parts.length)
    assert.ok(item.groups.every((g) => ["Bases", "Columns", "Staircase"].includes(g.title)))
  }
})

test("assumed bar extents show ASSUMED and their range", () => {
  const y16 = model.tables[0].groups[0].items.find((i) => /Y16/.test(i.label))
  assert.equal(y16.intro.find((b) => b.label === "Range").text, "1253.47–1791.47 m with assumed bar extents.")
  const r = y16.groups.flatMap((g) => g.rows).find((x) => x.label === "4Y16-02 @ C1 Lower")
  assert.deepEqual(r.details.map((d) => d.text), [
    "Bar extent not found. Between the shortest and longest segment on this column. ASSUMED midpoint of 1500–3200 mm. Lap 45d assumed.",
    "2350 + 45 × 16 = 3070 mm.",
    "2220–3920 mm per bar. 53.28–94.08 m in total.",
  ])
})

test("height conflicts read as short sentences", () => {
  const c = conflictCheck("CONFLICT on C4: height 3000 mm does not reconcile with levels 3.000 − (-1.000) = 4000 mm. Calculated with the written height 3000 mm.")
  assert.equal(c.text, "Height 3000 mm. Levels 3.000 − (-1.000) = 4000 mm. Calculated with written height 3000 mm.")
})

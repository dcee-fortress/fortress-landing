import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { buildBendingSchedule } from "./bendingSchedule.js"
import { DRAWING_RULES, rulesForDrawing } from "./drawingRules.js"
import { buildMemberTakeoff } from "./memberTakeoff.js"
import { STEEL_VISION_PROMPT } from "./visionPrompt.js"

const d01 = JSON.parse(readFileSync(new URL("./d01Expected.json", import.meta.url), "utf8"))

test("D01 bar marks follow the rc_columns rules", () => {
  const rules = rulesForDrawing("rc_columns", "rc_columns")
  assert.equal(rules.priceUnit, "kg")
  assert.equal(rules.length, DRAWING_RULES.rc_columns.length)
  const schedule = buildBendingSchedule({ bar_marks: d01.bar_marks })
  for (const size of schedule.sizes) {
    const expected = d01.expected[size.size]
    assert.equal(size.lengthM, expected.lengthM)
    assert.equal(size.weightKg, expected.weightKg)
    const fromMarks = schedule.marks
      .filter((mark) => mark.size === size.size)
      .reduce((sum, mark) => sum + (mark.qty * mark.cuttingMm) / 1000, 0)
    assert.equal(Number(fromMarks.toFixed(2)), expected.lengthM)
  }
  assert.equal(schedule.totalLengthM, d01.expected.totalLengthM)
  assert.equal(schedule.totalWeightKg, d01.expected.totalWeightKg)
})

test("another bending schedule uses the same rules with different answers", () => {
  const schedule = buildBendingSchedule({
    bar_marks: [{ storey: "Storey 1", mark: "1", size: "Y16", qty: 10, cutting_mm: 2000 }],
  })
  assert.equal(schedule.sizes[0].lengthM, 20)
  assert.equal(schedule.sizes[0].weightKg, 31.6)
  assert.notEqual(schedule.totalLengthM, d01.expected.totalLengthM)
})

test("steel drawings use price per metre and summed runs", () => {
  const rules = rulesForDrawing("steel_structure", "structure")
  assert.equal(rules.priceUnit, "m")
  const takeoff = buildMemberTakeoff({
    members: [
      {
        name: "Channel",
        size: "75x38",
        kind: "steel",
        runs: [
          { where: "Side A", segments_m: [2.4, 2.5], count: 1 },
          { where: "Side B", segments_m: [], count: 1, parallel_to: "Side A" },
          { where: "Cross", segments_m: [2], count: 3 },
        ],
      },
    ],
  })
  assert.equal(takeoff.members[0].total, 15.8)
})

test("the vision prompt asks for JSON and does not paste D01 totals", () => {
  assert.match(STEEL_VISION_PROMPT, /Return ONLY valid JSON/)
  assert.match(STEEL_VISION_PROMPT, /Do not calculate length, weight, amount, or a grand total/)
  assert.match(STEEL_VISION_PROMPT, /Do not invent storey height, link spacing, or cover/)
  assert.match(STEEL_VISION_PROMPT, /Mark that row assumed true/)
  assert.doesNotMatch(STEEL_VISION_PROMPT, /4137\.50|2709\.90|15\.8/)
  assert.doesNotMatch(STEEL_VISION_PROMPT, /Formulas used for every bar mark/)
  assert.match(STEEL_VISION_PROMPT, /Count both ends and every intermediate crossing member/)
  assert.doesNotMatch(STEEL_VISION_PROMPT, /15\.8|4137/)
})

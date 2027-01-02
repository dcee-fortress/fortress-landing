import assert from "node:assert/strict"
import test from "node:test"
import { isRcDetailRead, isStrippedRcRead, mergeRcCropReads } from "./rcCropMerge.js"
import { looksLikeScheduleTableRow } from "./rcTakeoff.js"
import {
  columnFormwork,
  concreteForMembers,
  findScheduleConflicts,
  linkCountParts,
  memberStatus,
  assumedRebarTotals,
} from "./rcTakeoff.js"

const karandaCrops = [
  {
    zone: "schedules",
    confidence: 0.95,
    schedules: [
      { kind: "base", type: "B1", level: "Lower", count: 8, size: "1000x1000x300", depth: "300", level_value: "-1.500" },
      { kind: "base", type: "B1", level: "Upper", count: 5, size: "1000x1000x300", depth: "300", level_value: "-0.345" },
      { kind: "base", type: "B2", level: "Lower", count: 9, size: "1400x1400x350", depth: "350", level_value: "-1.500" },
      { kind: "base", type: "B2", level: "Upper", count: 7, size: "1400x1400x350", depth: "350", level_value: "-0.345" },
      { kind: "column", type: "C1", level: "Lower", count: 6, size: "230x230", height: "4600", level_value: "+3.200" },
      { kind: "column", type: "C1", level: "Upper", count: 5, size: "230x230", height: "4600", level_value: "+4.355" },
      { kind: "column", type: "C1a", level: null, count: 2, size: "230x230", height: "5755", level_value: "+4.355" },
      { kind: "column", type: "C2", level: "Lower", count: 8, size: "345x345", height: "7150", level_value: "+5.750" },
      { kind: "column", type: "C2", level: "Upper", count: 7, size: "345x345", height: "7150", level_value: "+6.905" },
      { kind: "column", type: "C3", level: null, count: 2, size: "345x230", height: "8305", level_value: "+6.905" },
    ],
    bars: [
      { mark: "8Y16-01-200-B1", diameter: "Y16", spacing: 200, location: "BASE B1", qty: 8 },
      { mark: "8Y12-08-175-T2", diameter: "Y12", spacing: 175, location: "staircase layout", qty: 8 },
    ],
  },
]

const textParse = {
  columns: [
    { mark: "C1", size: "230 SQ.", qty: 6, location: "COLUMN C1 (230 SQ.) 6 Nos." },
    { mark: "C1", size: "230 SQ.", qty: 5, location: "COLUMN C1 (230 SQ.) 5 Nos." },
    { mark: "C1A", size: "230 SQ.", qty: 2, location: "COLUMN C1a (230 SQ.) 2 Nos." },
    { mark: "C2", size: "230 SQ.", qty: 8, location: "COLUMN C2 (230 SQ.) 8 Nos." },
    { mark: "C2", size: "230 SQ.", qty: 7, location: "COLUMN C2 (230 SQ.) 7 Nos." },
    { mark: "C3", size: "345x230", qty: 2, location: "COLUMN C3 (345x230) 2 Nos." },
  ],
  bases: [
    { mark: "B1", length_mm: 1000, width_mm: 1000, depth_mm: 300, qty: 13 },
    { mark: "B2", length_mm: 1400, width_mm: 1400, depth_mm: 350, qty: 16 },
  ],
  bars: [
    { mark: "11Y10-01-200-LINKS", diameter: "Y10", qty: 11, spacing_mm: 200, location: "COLUMN C1 (230 SQ.) 6 Nos.", role: "LINKS" },
    { mark: "11Y10-01-200-LINKS", diameter: "Y10", qty: 11, spacing_mm: 200, location: "COLUMN C1 (230 SQ.) 5 Nos.", role: "LINKS" },
  ],
  stairs: { count: 3, risers: 20, treads: 18, waist_mm: 175, flights: ["FLIGHT A"] },
}

test("schedule merge keeps Upper and Lower separate and flags the C2 size conflict", () => {
  const merged = mergeRcCropReads({ textParse, crops: karandaCrops })
  const columns = merged.columns_rc.map((row) => `${row.mark} ${row.level || ""} ${row.qty} ${row.size}`.replace(/\s+/g, " ").trim())
  assert.deepEqual(columns, [
    "C1 Lower 6 230x230",
    "C1 Upper 5 230x230",
    "C1a 2 230x230",
    "C2 Lower 8 345x345",
    "C2 Upper 7 345x345",
    "C3 2 345x230",
  ])
  assert.equal(merged.bases.length, 4)
  assert.ok(merged.conflicts.some((item) => /C2/.test(item.mark) && /345x345/.test(item.scheduleSize)))
  assert.ok(merged.checks.some((item) => /30/.test(item.message) && /29/.test(item.message)))
  assert.ok(merged.bar_marks.some((row) => row.size === "Y10"))
  assert.ok(merged.bar_marks.some((row) => row.size === "Y12"))
  assert.ok(merged.bar_marks.some((row) => row.size === "Y16"))
  assert.equal(merged.bar_marks.filter((row) => row.mark === "11Y10-01-200-LINKS").length, 2)
  assert.ok(merged.missing.includes("bending schedule"))
  assert.equal(merged.missing.includes("storey height"), false)
})

test("RC take-off uses schedule sizes, link counts, and CONFLICT status on mismatch", () => {
  const merged = mergeRcCropReads({ textParse, crops: karandaCrops })
  const c1Lower = merged.columns_rc.find((row) => row.mark === "C1" && row.level === "Lower")
  const c2Lower = merged.columns_rc.find((row) => row.mark === "C2" && row.level === "Lower")
  assert.equal(c1Lower.qty, 6)
  assert.equal(c1Lower.height_mm, 4600)
  assert.equal(
    memberStatus({ row: { ...c1Lower, kind: "column" }, conflicts: merged.conflicts, checks: merged.checks }),
    "CALCULATED",
  )
  assert.equal(c2Lower.size, "345x345")
  assert.equal(
    memberStatus({ row: { ...c2Lower, kind: "column" }, conflicts: merged.conflicts, checks: merged.checks }),
    "CONFLICT",
  )
  const links = linkCountParts(merged.bars, merged.columns_rc)
  assert.ok(links.some((part) => part.links === 66))
  const concrete = concreteForMembers(merged.columns_rc, merged.bases)
  const formwork = columnFormwork(merged.columns_rc)
  assert.equal(concrete.volumeM3, 32.245) // bases 14.876 + columns 17.369
  assert.equal(formwork.areaM2, 224.25)
  assert.equal(concrete.parts.length, 10)
  assert.equal(formwork.parts.length, 6)
  const assumed = assumedRebarTotals(merged.bars, [...merged.columns_rc, ...merged.bases], links)
  // 11 links × 11 columns × 0.8 m; 8 bars × 13 bases × 0.9 m.
  assert.deepEqual(assumed.filter((row) => row.size !== "Y12").map((row) => [row.size, row.lengthM]), [["Y10", 96.8], ["Y16", 93.6]])
  assert.ok(assumed.every((row) => row.proofs.length > 0))
})

test("detail titles are not treated as schedule rows", () => {
  assert.equal(looksLikeScheduleTableRow({ type: "COLUMN C2 (230 SQ.)", count: 8, size: "230x230" }), false)
  assert.equal(looksLikeScheduleTableRow({ type: "C2", level: "Lower", count: 8, size: "345x345", height: "7150" }), true)
  const merged = mergeRcCropReads({
    textParse,
    crops: [
      {
        zone: "bases",
        schedules: [{ kind: "column", type: "COLUMN C2 (230 SQ.)", level: "Lower", count: 8, size: "230x230" }],
      },
    ],
  })
  assert.equal(merged.column_schedule.length, 0)
  assert.equal(merged.columns_rc.length, 6)
})

test("remembered RC reads stay RC reads and stripped copies are detected", () => {
  const merged = mergeRcCropReads({ textParse, crops: karandaCrops })
  const remembered = { ...merged, source: "memory_exact" }
  assert.equal(isRcDetailRead(remembered), true)
  assert.equal(isStrippedRcRead(remembered), false)
  assert.equal(isStrippedRcRead(mergeRcCropReads({ textParse })), false)
  const stripped = { source: "memory_exact", bar_marks: merged.bar_marks, missing: merged.missing }
  assert.equal(isStrippedRcRead(stripped), true)
  assert.equal(isStrippedRcRead({ ...stripped, source: "rc_tile_read" }), true)
  const bending = { source: "schedule_read", bar_marks: merged.bar_marks, missing: ["storey height", "link spacing", "cover"] }
  assert.equal(isRcDetailRead(bending), false)
})

test("link count is number per member times member count", () => {
  const parts = linkCountParts(
    [{ mark: "11Y10-01-200-LINKS", diameter: "Y10", qty: 11, role: "LINKS", location: "COLUMN C1 (230 SQ.) 6 Nos." }],
    [{ mark: "C1", level: "Lower", qty: 6 }],
  )
  assert.equal(parts[0].links, 66)
  const deduped = linkCountParts(
    [
      { mark: "21Y10-01-200-LINKS", diameter: "Y10", qty: 21, role: "LINKS", location: "COLUMN C1a (230 SQ.) 2 Nos." },
      { mark: "21Y10-01-200-LINKS", diameter: "Y10", qty: 21, role: "LINKS", location: "COLUMN C1a" },
    ],
    [{ mark: "C1a", qty: 2 }],
  )
  assert.equal(deduped.length, 1)
})

test("CALCULATED when all inputs are found", () => {
  assert.equal(
    memberStatus({
      row: { mark: "C1", level: "Lower", qty: 6, size: "230x230", height_mm: 4600, kind: "column", source: "schedule" },
      conflicts: [],
      checks: [],
    }),
    "CALCULATED",
  )
  assert.equal(
    memberStatus({
      row: { mark: "C1", level: "Lower", qty: 6, size: "230x230", height_mm: 4600, kind: "column", source: "schedule" },
      conflicts: [],
      checks: [{ ok: false, message: "mismatch" }],
    }),
    "CALCULATED",
  )
  const conflicts = findScheduleConflicts(
    [{ kind: "column", mark: "C2", level: "Lower", qty: 8, size: "345x345" }],
    [{ mark: "C2", size: "230 SQ.", qty: 8 }],
  )
  assert.equal(conflicts.length, 1)
  const concrete = concreteForMembers(
    [{ mark: "C1", level: "Lower", qty: 6, size: "230x230", height_mm: 4600 }],
    [{ mark: "B1", level: "Lower", qty: 8, length_mm: 1000, width_mm: 1000, depth_mm: 300 }],
  )
  assert.equal(concrete.parts.length, 2)
  const formwork = columnFormwork([{ mark: "C1", level: "Lower", qty: 6, size: "230x230", height_mm: 4600 }])
  assert.equal(concrete.volumeM3, 3.86)
  assert.equal(formwork.areaM2, 25.39)
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { matchSteelLibrary } from "../materialLibraries.js"
import { steelGaFromPdfBytes, steelScheduleFromExtraction, mergeGaMembersIntoExtraction } from "./steelGaTakeoff.js"

test("STL01 text layer lists every labelled steel member", async () => {
  const ga = await steelGaFromPdfBytes(
    new Uint8Array(readFileSync("C:/Users/Darelchits/Desktop/Fortress fortress/PASTOR T -MAN CAVE STL01.pdf")),
  )
  const names = ga.members.map((row) => row.name)
  assert.ok(names.includes("Column"))
  assert.ok(names.includes("Rafter"))
  assert.ok(names.includes("Purlin"))
  assert.ok(names.includes("Eaves beam"))
  assert.ok(names.includes("Bracing"))
  assert.ok(names.includes("Haunch"))
  assert.ok(names.includes("Vertical brace"))
  assert.equal(ga.columnMarks, 15)
  assert.equal(ga.plate?.size, "250x230x12")
  assert.equal(ga.bolts?.perPlate, 4)
  assert.ok(ga.figuredHeightsMm.includes("2506"))
  assert.ok(ga.figuredHeightsMm.includes("3494"))
  assert.ok(ga.figuredHeightsMm.includes("3000"))
  assert.equal(ga.figuredHeightsMm.includes("3111"), false)
  assert.equal(ga.figuredHeightsMm.includes("4290"), false)
  const byName = Object.fromEntries(ga.members.map((row) => [row.name, row.size]))
  assert.match(byName.Column, /152x89x16/i)
  assert.match(byName.Rafter, /PFC 100x50/i)
  assert.match(byName.Purlin, /C75/i)
  assert.match(byName["Eaves beam"], /76/i)
  assert.match(byName.Bracing, /50x50x5/i)
  assert.match(byName.Haunch, /152x89x16/i)
  assert.match(byName["Vertical brace"], /50x50x5/i)
})

test("GA extraction writes assumed members and clear status flags", () => {
  const extracted = mergeGaMembersIntoExtraction(
    {
      members: [
        {
          name: "C1 Column",
          size: "152x89x16kg/m",
          kind: "steel",
          assumed: true,
          status: "ASSUMED",
          basis: "15 C1 marks, heights 2506 to 3494",
          runs: [{ where: "C1", segments_m: [2.506, 3.0, 3.494], count: 5 }],
        },
      ],
    },
    {
      members: [
        { name: "Haunch", mark: "H1", size: "152x89x16kg/m", label: "HAUNCH" },
        { name: "Vertical brace", mark: "VB", size: "50x50x5L", label: "VERTICAL BRACES" },
      ],
      columnMarks: 15,
      bracingCount: 8,
      figuredHeightsMm: ["2506", "3000", "3494"],
      figuredGridsMm: ["14530", "4830"],
      plate: { size: "250x230x12", thickness_mm: 12 },
      bolts: { size: "M16", grade: "4.8", perPlate: 4, note: "4M16 Expansion Bolts Grade 4.8" },
    },
  )
  const rows = steelScheduleFromExtraction(extracted)
  const byName = Object.fromEntries(rows.map((row) => [row.member, row]))
  assert.equal(byName["C1 Column"].status, "ASSUMED")
  assert.equal(byName["C1 Column"].totalLengthM, 45)
  assert.match(byName["C1 Column"].assumption, /column stanchion \(C1\) was not clear enough/)
  assert.match(byName["C1 Column"].assumption, /Fortress used its own assumption/)
  assert.equal(byName["H1 Haunch"].status, "ASSUMED")
  assert.ok(byName["H1 Haunch"].totalLengthM > 0)
  assert.match(byName["H1 Haunch"].assumption, /not clear enough/)
  assert.equal(byName["VB Vertical brace"].status, "ASSUMED")
  assert.ok(byName["VB Vertical brace"].totalLengthM > 0)
  assert.equal(byName["Base plate"].qty, 15)
  assert.ok(byName["Base plate"].unitWeight > 5)
  assert.equal(byName["Expansion bolt"].qty, 60)
  assert.equal(byName["Expansion bolt"].status, "CALCULATED")
  assert.equal(matchSteelLibrary("152x89x16kg/m", "Column").item.unitWeight, 16)
  assert.equal(matchSteelLibrary("PFC 100x50 (DOUBLED)", "Rafter").item.id, "pfc100")
  assert.equal(matchSteelLibrary("C75X50X20X2.0 CFLC", "Purlin").item.id, "lc75x2")
})

test("real GA figures replace empty-figure Fortress assumptions", () => {
  const emptyAssumed = mergeGaMembersIntoExtraction(
    {
      members: [{ name: "C1 Column", size: "152x89x16kg/m", kind: "steel", runs: [] }],
    },
    { members: [{ name: "Column", mark: "C1", size: "152x89x16kg/m", label: "COLUMN STANCHION" }] },
  )
  assert.equal(emptyAssumed.members[0].qty, 1)
  const corrected = mergeGaMembersIntoExtraction(emptyAssumed, {
    members: [{ name: "Column", mark: "C1", size: "152x89x16kg/m", label: "COLUMN STANCHION" }],
    columnMarks: 15,
    bracingCount: 8,
    figuredHeightsMm: ["2506", "3000", "3494"],
    figuredGridsMm: ["14530", "5040"],
  })
  const rows = steelScheduleFromExtraction(corrected)
  const column = rows.find((row) => /column/i.test(row.member))
  assert.equal(column.qty, 15)
  assert.equal(column.totalLengthM, 45)
  assert.match(column.assumption, /column stanchion \(C1\) was not clear enough/)
  assert.match(column.assumption, /15 columns/)
})

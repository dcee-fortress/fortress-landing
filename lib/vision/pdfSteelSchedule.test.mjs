import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { STEEL_LIBRARY, RC_LIBRARY, matchSteelLibrary } from "../materialLibraries.js"
import { steelScheduleFromPdfBytes } from "./pdfSteelSchedule.js"

test("libraries hold the PDF material counts", () => {
  assert.equal(STEEL_LIBRARY.length, 41)
  assert.equal(RC_LIBRARY.length, 35)
  assert.equal(matchSteelLibrary("H 120 x 120", "Column").item.unitWeight, 26.7)
  assert.equal(matchSteelLibrary("PFC 150 x 75", "Rafter").item.unitWeight, 18)
})

test("printed steel schedule writes every marked member", async () => {
  const parsed = await steelScheduleFromPdfBytes(
    new Uint8Array(readFileSync("C:/Users/Darelchits/Desktop/Fortress fortress/Steel_Structure_Drawing.pdf")),
  )
  const byMark = Object.fromEntries(parsed.priced.map((row) => [`${row.mark}:${row.member}`, row]))
  assert.equal(byMark["C1:Column grid A"].totalLengthM, 15.6)
  assert.equal(byMark["B1:Eaves beam"].totalLengthM, 11.68)
  assert.equal(byMark["T1:Door jamb"].totalLengthM, 4.54)
  assert.equal(byMark["T1:Door head"].totalLengthM, 1.65)
  assert.equal(byMark["CL:Purlin cleat"].qty, 21)
  assert.equal(byMark["GC:Girt cleat"].qty, 40)
  assert.equal(byMark["CP:Cap plate"].qty, 6)
  assert.equal(byMark["HD:Holding-down bolt"].qty, 24)
  assert.equal(byMark["CB16:Connection bolt"].qty, 40)
  assert.equal(byMark["CB12:Connection bolt"].qty, 122)
  assert.equal(byMark["C1:Column grid A"].status, "ASSUMED")
  assert.equal(byMark["G2:Girt, end walls"].status, "MAX LENGTH")
  assert.equal(byMark["K1:Knee brace"].status, "CONFIRMED")
})

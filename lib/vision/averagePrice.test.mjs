import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createJiti } from "jiti"
import { USER_PRICE, averagePrice, formatMoney, lineTotal, parsePrice, priceFromRange, rereadPrice, roundMoney, withUserPrice } from "../averagePrice.js"
import { RC_LIBRARY, STEEL_LIBRARY, keepUserLibraryPrices, libraryUserPrice, savedLibraryItem, storeLibraryPrices } from "../materialLibraries.js"
import { mergeRcCropReads } from "./rcCropMerge.js"
import { parseRcTextItems } from "./rcDrawingText.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const jiti = createJiti(import.meta.url, { alias: { "@": root } })
const s = await jiti.import("../../components/fortress/drawingSession.js")
const { buildStageProof } = await jiti.import("../../components/fortress/takeoffProofModel.js")
const { buildRcColumnSchedule } = await jiti.import("../../components/fortress/rcColumnFormula.js")
const { quotePdfDataUrl } = await jiti.import("../../components/fortress/quotePdf.js")
const { gatePriceRows } = await jiti.import("../../components/fortress/gateSession.js")
const { planPriceRows } = await jiti.import("../../components/fortress/planSession.js")

const RANGE = /\$?\d[\d,.]*\s*[-–—]\s*\$\d/
const pricing = { steelLibrary: { pfc100: { low_price: 10, high_price: 14 } } }
const project = {
  id: "p1",
  jobType: "structure",
  drawing: "data:image/png;base64,AA",
  schedule: [{ id: "r1", role: "Rafter", section: "PFC 100", kind: "linear", unit: "m", meters: "100", priceKey: "pfc100" }],
}
const session = { ...s.createEmptyDrawingSession(), labourPercent: "0", consumablesPercent: "0", transportPercent: "0" }

test("$10-$14 gives $12.00 and quantity 100 gives $1,200.00", () => {
  const record = parsePrice("$10-$14")
  assert.deepEqual(record, { low_price: 10, high_price: 14, average_price: 12 })
  assert.equal(formatMoney(record.average_price), "$12.00")
  assert.equal(formatMoney(lineTotal(100, record)), "$1,200.00")

  const views = s.deriveSessionViews(session, project, pricing)
  const [row] = views.priceRows
  assert.equal(row.quantity, 100)
  assert.equal(row.unitPrice, 12)
  assert.equal(row.unitPriceInput, "12.00")
  assert.doesNotMatch(JSON.stringify(row), RANGE)
  assert.equal(row.totalPriceLabel, "$1,200.00")
  assert.equal(views.materialCostLabel, "$1,200.00")
  assert.equal(views.boq.total, 1200)

  const [rc] = s.priceRowsFromSession({ jobType: "rc_columns", weightRows: [{ id: "Y12", material: "Y12", totalKg: 100 }], pricing: { rcLibrary: { y12: { priceKgMin: 10, priceKgMax: 14 } } } })
  assert.equal(rc.totalPriceLabel, "$1,200.00")
  for (const rows of [gatePriceRows, planPriceRows]) {
    const [r] = rows([{ id: "g", material: "Tube", priceKey: "tube", quantity: 100 }], {}, { tube: "$10-$14" })
    assert.equal(r.totalPriceLabel, "$1,200.00")
  }
  const pdf = Buffer.from(quotePdfDataUrl({ priceRows: views.priceRows, boq: views.boq }).split("base64,")[1], "base64").toString("latin1")
  assert.match(pdf, /\$12\.00/)
  assert.match(pdf, /\$1,200\.00/)
  assert.doesNotMatch(pdf, /\$1,[04]00\.00/)
})

test("single prices, rounding and the stored library", () => {
  assert.equal(parsePrice("$7.5").average_price, 7.5)
  assert.equal(priceFromRange(9).average_price, 9)
  assert.equal(priceFromRange(null, 9).average_price, 9)
  assert.equal(priceFromRange(0.75, 0.9).average_price, 0.83)
  assert.equal(roundMoney(1.005), 1.01)
  assert.equal(parsePrice("$1,000 – $1,500").average_price, 1250)
  const stored = storeLibraryPrices({ heb120: "45.39" })
  assert.equal(stored.heb120, "49.4")
  for (const row of [...STEEL_LIBRARY, ...RC_LIBRARY]) {
    const rec = stored.steelLibrary[row.id] || stored.rcLibrary[row.id]
    assert.equal(rec.average_price, roundMoney((rec.low_price + rec.high_price) / 2))
    assert.equal(rec.average_price_kg, roundMoney((rec.low_price_kg + rec.high_price_kg) / 2))
  }
  assert.equal(averagePrice({ low_price: 10, high_price: 14, average_price: 12 }), 12)
})

test("a user price wins and survives re-reading the pricing file", () => {
  const id = s.deriveSessionViews(session, project, pricing).priceRows[0].id
  const edited = { ...session, ...s.userPricePatch(session, id, "15") }
  for (const file of [pricing, { steelLibrary: { pfc100: { low_price: 20, high_price: 30 } } }]) {
    const views = s.deriveSessionViews(edited, project, file)
    assert.equal(views.priceRows[0].unitPrice, 15)
    assert.equal(views.priceRows[0].status, USER_PRICE)
    assert.equal(views.boq.total, 1500)
  }
  // An old seeded low price is not a user edit.
  const legacy = s.deriveSessionViews({ ...session, unitPrices: { [id]: "10" } }, project, pricing).priceRows[0]
  assert.equal(legacy.unitPrice, 12)
  assert.equal(legacy.userPrice, false)

  assert.equal(rereadPrice(withUserPrice("$10-$14", 15), "$20-$30").average_price, 15)
  const lib = storeLibraryPrices({ steelLibrary: { pfc100: libraryUserPrice("pfc100", pricing, "steel", "13.5") } })
  assert.equal(savedLibraryItem("pfc100", lib).average_price, 13.5)
  assert.equal(savedLibraryItem("pfc100", keepUserLibraryPrices(lib, storeLibraryPrices({}))).average_price, 13.5)
  assert.equal(s.deriveSessionViews(session, project, lib).priceRows[0].status, USER_PRICE)

  const rc = storeLibraryPrices({ rcLibrary: { y16: libraryUserPrice("y16", {}, "rc", "2.56") } })
  assert.equal(savedLibraryItem("y16", rc, "rc").average_price_kg, 1.62)
  assert.deepEqual(storeLibraryPrices(rc), rc)
})

test("saved quotes use average and user prices", () => {
  const saved = { ...project, quoteSaved: true, quoteTotal: 1000, labourPercent: "0", consumablesPercent: "0", transportPercent: "0" }
  assert.equal(s.savedQuoteTotal(saved, pricing), 1200)
  const id = s.deriveSessionViews(session, project, pricing).priceRows[0].id
  assert.equal(s.repriceSavedQuote({ ...saved, drawingSession: { userPrices: { [id]: "15" } } }, pricing).boq.total, 1500)
})

test("no quotation total shows a range", () => {
  const fixture = JSON.parse(readFileSync(new URL("./karandaGolden.fixture.json", import.meta.url), "utf8"))
  const extractionJson = mergeRcCropReads({ textParse: parseRcTextItems(fixture.page.items), crops: fixture.crops, page: fixture.page })
  const karanda = { jobType: "rc_columns", extractionJson, schedule: buildRcColumnSchedule(extractionJson).schedule }
  for (const [p, file] of [[project, pricing], [karanda, {}]]) {
    const views = s.deriveSessionViews(s.createEmptyDrawingSession(), p, file)
    const proof = buildStageProof("price_audit", views, p)
    const totals = [JSON.stringify(proof), views.materialCostLabel, proof.total.qty, s.formatCostSummary(views.priceRows), ...views.priceRows.map((r) => r.totalPriceLabel), ...proof.items.flatMap((i) => [i.qty, i.groups[0].rows[0].working])]
    for (const text of totals) assert.doesNotMatch(text, RANGE)
    for (const row of views.priceRows) {
      assert.equal(row.unitPrice, roundMoney((row.low_price + row.high_price) / 2))
      assert.equal(row.totalPrice, roundMoney(row.quantity * row.average_price))
    }
    assert.equal(typeof views.boq.total, "number")
  }
})

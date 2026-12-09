import assert from "node:assert/strict"
import test from "node:test"
import {
  buildProductionMargin,
  calculateResourceLine,
  calculateValuationLineCost,
  marginPercentTone,
  sumActivityCost,
} from "./dailyProductionCostingMath.mjs"

test("production 0 with costs is a loss and actual rate is N/A", () => {
  const line = calculateResourceLine({
    fuelAllocated: "10",
    fuelPrice: "1.50",
    workedHours: "2",
    standingHours: "1",
    plantHire: "20",
    laborCost: "50",
    materialQty: "4",
    unitPrice: "5",
  })

  assert.equal(line.fuelCost, 15)
  assert.equal(line.plantCost, 60)
  assert.equal(line.materialCost, 20)
  assert.equal(line.totalCost, 145)

  const margin = buildProductionMargin({
    production: 0,
    billRate: 100,
    allowableRate: 80,
    actualCost: sumActivityCost([line]),
  })

  assert.equal(margin.production, 0)
  assert.equal(margin.billCost, 0)
  assert.equal(margin.allowableCost, 0)
  assert.equal(margin.actualCost, 145)
  assert.equal(margin.actualRate, "N/A")
  assert.equal(margin.margin, -145)
  assert.equal(margin.marginPercent, null)
})

test("standing hours are paid with worked hours", () => {
  const line = calculateResourceLine({
    workedHours: "0",
    standingHours: "5",
    plantHire: "10",
  })
  assert.equal(line.plantCost, 50)
})

test("production 0 and cost 0 keeps the rate at 0", () => {
  const margin = buildProductionMargin({
    production: 0,
    billRate: 20,
    allowableRate: 12,
    actualCost: 0,
  })
  assert.equal(margin.actualRate, 0)
  assert.equal(margin.actualCost, 0)
})

test("actual rate is actual cost divided by production", () => {
  const margin = buildProductionMargin({
    production: 10,
    billRate: 20,
    allowableRate: 12,
    actualCost: 100,
  })
  assert.equal(margin.billCost, 200)
  assert.equal(margin.allowableCost, 120)
  assert.equal(margin.actualRate, 10)
  assert.equal(margin.margin, 100)
  assert.equal(margin.marginPercent, 50)
  assert.equal(marginPercentTone(margin.marginPercent), "healthy")
})

test("margin percent is (bill cost - actual cost) / bill cost * 100", () => {
  const margin = buildProductionMargin({
    production: 8,
    billRate: 50,
    allowableRate: 40,
    actualCost: 250,
  })
  assert.equal(margin.billCost, 400)
  assert.equal(margin.actualCost, 250)
  assert.equal(margin.margin, 150)
  assert.equal(margin.marginPercent, 37.5)
  assert.equal(marginPercentTone(margin.marginPercent), "healthy")
})

test("margin percent changes when the production quantity changes", () => {
  const smaller = buildProductionMargin({
    production: 49,
    billRate: 10.33,
    allowableRate: 10.64,
    actualCost: 1878,
  })
  const larger = buildProductionMargin({
    production: 328,
    billRate: 62.7,
    allowableRate: 64.58,
    actualCost: 22800,
  })
  assert.notEqual(smaller.marginPercent, larger.marginPercent)
  assert.equal(smaller.billCost, 506.17)
  assert.equal(larger.billCost, 20565.6)
  assert.ok(smaller.marginPercent < 0)
  assert.ok(larger.marginPercent < 0)
})

test("subcontractor margin uses allowable cost instead of bill cost", () => {
  const margin = buildProductionMargin({
    production: 10,
    billRate: 20,
    allowableRate: 12,
    actualCost: 100,
    mode: "sub",
  })
  assert.equal(margin.billCost, 200)
  assert.equal(margin.allowableCost, 120)
  assert.equal(margin.margin, 20)
  assert.equal(margin.marginPercent, 16.67)
})

test("a passed bill cost is kept instead of production times today's rate", () => {
  const margin = buildProductionMargin({
    production: 30,
    billRate: 20,
    allowableRate: 10,
    actualCost: 100,
    billCost: 150,
    allowableCost: 80,
  })
  assert.equal(margin.production, 30)
  assert.equal(margin.billCost, 150)
  assert.equal(margin.allowableCost, 80)
  assert.equal(margin.actualCost, 100)
  assert.equal(margin.margin, 50)
})

test("margin percent of 15 and below is red", () => {
  assert.equal(marginPercentTone(15), "risk")
  assert.equal(marginPercentTone(8), "risk")
  assert.equal(marginPercentTone(0), "risk")
  assert.equal(marginPercentTone(-10), "risk")
  assert.equal(marginPercentTone(15.01), "healthy")
})

test("valuation line cost uses fuel, plant hire, labour and material", () => {
  const line = calculateValuationLineCost({
    fuelAllocated: "10",
    fuelPrice: "2.04",
    plantHire: "675",
    laborCost: "50",
    materialQty: "4",
    unitPrice: "18",
  })
  assert.equal(line.fuelCost, 20.4)
  assert.equal(line.plantCost, 675)
  assert.equal(line.materialCost, 72)
  assert.equal(line.totalCost, 817.4)
})

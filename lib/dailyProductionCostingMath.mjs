/** Pure daily production costing math. No storage, no rate build-up writes. */

export function parseAmount(value) {
  if (value == null) return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  const text = String(value).trim()
  if (!text) return null
  const parsed = Number(text.replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : null
}

export function roundMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return null
  return Math.round(Number(value) * 100) / 100
}

/**
 * Fuel cost = fuel allocated × fuel price.
 * Plant cost = (worked hours + standing hours) × plant hire rate. Both hour types are paid.
 * Material cost = material qty × unit price.
 * Total cost = fuel + plant + labour + material.
 */
export function calculateResourceLine(line = {}) {
  const fuelAllocated = parseAmount(line.fuelAllocated)
  const fuelPrice = parseAmount(line.fuelPrice)
  const workedHours = parseAmount(line.workedHours)
  const standingHours = parseAmount(line.standingHours)
  const plantHire = parseAmount(line.plantHire)
  const laborCost = parseAmount(line.laborCost)
  const materialQty = parseAmount(line.materialQty)
  const unitPrice = parseAmount(line.unitPrice)

  const fuelCost =
    fuelAllocated != null && fuelPrice != null ? roundMoney(fuelAllocated * fuelPrice) : null

  const plantHours =
    workedHours == null && standingHours == null ? null : (workedHours ?? 0) + (standingHours ?? 0)
  const plantCost =
    plantHours != null && plantHire != null ? roundMoney(plantHours * plantHire) : null

  const materialCost =
    materialQty != null && unitPrice != null ? roundMoney(materialQty * unitPrice) : null

  const parts = [fuelCost, plantCost, laborCost, materialCost]
  const totalCost = parts.every((value) => value == null)
    ? null
    : roundMoney(parts.reduce((sum, value) => sum + (value ?? 0), 0))

  return {
    ...line,
    fuelCost,
    plantHours,
    plantCost,
    materialCost,
    totalCost,
  }
}

export function sumActivityCost(lines) {
  const totals = (lines ?? []).map((line) => line?.totalCost).filter((value) => value != null)
  if (totals.length === 0) return null
  return roundMoney(totals.reduce((sum, value) => sum + value, 0))
}

/** Shown when a rate cannot be cost ÷ production because production is 0 and cost is above 0. */
export const RATE_NOT_APPLICABLE = "N/A"

/**
 * Rate = cost ÷ production.
 * Production 0 and cost 0 → 0.
 * Production 0 and cost above 0 → N/A.
 */
export function rateFromCostAndProduction(cost, production) {
  const output = parseAmount(production)
  const produced = output == null ? 0 : output
  const amount = cost == null || !Number.isFinite(Number(cost)) ? 0 : Number(cost)
  if (produced > 0) return Math.round((amount / produced) * 10000) / 10000
  if (amount > 0) return RATE_NOT_APPLICABLE
  return 0
}

/**
 * Head QS margin for one activity.
 * A passed bill cost or allowable cost is that day's figure, or the sum of those
 * daily figures. Otherwise bill cost = production × bill rate, and allowable
 * cost = production × allowable rate.
 * Actual cost is the valuations total, not production × a build-up rate,
 * unless a sheet actual rate is passed in. That rate is shown as entered.
 * Production 0 and cost 0 keeps the actual rate at 0.
 * Production 0 and cost above 0 shows the actual rate as N/A.
 * Main contractor: margin = bill cost − actual cost.
 * Margin % = (bill cost − actual cost) / bill cost × 100.
 * Subcontractor: margin = allowable cost − actual cost.
 * Margin % = (allowable cost − actual cost) / allowable cost × 100.
 * A zero base cannot be divided, so margin % is blank.
 */
export function buildProductionMargin({
  production,
  billRate,
  allowableRate,
  actualCost,
  billCost: enteredBillCost,
  allowableCost: enteredAllowableCost,
  sheetActualRate,
  mode = "main",
}) {
  const output = parseAmount(production)
  const produced = output == null ? 0 : output
  const bill = parseAmount(billRate)
  const allowable = parseAmount(allowableRate)
  const actual = actualCost == null || !Number.isFinite(Number(actualCost)) ? 0 : Number(actualCost)
  const enteredRate = parseAmount(sheetActualRate)
  const actualRate = enteredRate != null ? enteredRate : rateFromCostAndProduction(actual, produced)
  const allowableCost =
    enteredAllowableCost != null && enteredAllowableCost !== ""
      ? roundMoney(Number(enteredAllowableCost))
      : allowable == null
        ? null
        : roundMoney(produced * allowable)
  const shownActual = roundMoney(actual) ?? 0
  const hasEnteredBill = enteredBillCost != null && enteredBillCost !== ""
  const billCost =
    hasEnteredBill
      ? (roundMoney(Number(enteredBillCost)) ?? 0)
      : bill == null
        ? null
        : (roundMoney(produced * bill) ?? 0)
  const subcontractor = mode === "sub"
  const base = subcontractor ? allowableCost : billCost
  const margin = base == null ? null : roundMoney(base - shownActual)
  const marginPercent =
    base != null && base !== 0 ? roundMoney(((base - shownActual) / base) * 100) : null

  return {
    production: roundMoney(produced) ?? 0,
    allowableRate: allowable,
    allowableCost,
    billRate: bill,
    billCost,
    actualCost: shownActual,
    actualRate,
    margin,
    marginPercent,
  }
}

/**
 * Line cost on a daily valuations row.
 * Fuel cost = fuel allocated × fuel price.
 * Plant cost = plant hire from the rate build-up.
 * Material cost = material qty × unit price.
 * Total = fuel + plant + labour + material.
 */
export function calculateValuationLineCost(line = {}) {
  const fuelAllocated = parseAmount(line.fuelAllocated)
  const fuelPrice = parseAmount(line.fuelPrice)
  const plantHire = parseAmount(line.plantHire)
  const laborCost = parseAmount(line.laborCost)
  const materialQty = parseAmount(line.materialQty)
  const unitPrice = parseAmount(line.unitPrice)

  const fuelCost =
    fuelAllocated != null && fuelPrice != null ? roundMoney(fuelAllocated * fuelPrice) : null
  const plantCost = plantHire != null ? roundMoney(plantHire) : null
  const materialCost =
    materialQty != null && unitPrice != null ? roundMoney(materialQty * unitPrice) : null
  const parts = [fuelCost, plantCost, laborCost, materialCost]
  const totalCost = parts.every((value) => value == null)
    ? null
    : roundMoney(parts.reduce((sum, value) => sum + (value ?? 0), 0))

  return { fuelCost, plantCost, materialCost, totalCost }
}

/** 15% and below is red. Above 15% is healthy. */
export function marginPercentTone(percent) {
  if (percent == null || !Number.isFinite(Number(percent))) return "neutral"
  if (Number(percent) <= 15) return "risk"
  return "healthy"
}

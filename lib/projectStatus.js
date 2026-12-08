import { applyRateBuildUpRates } from "@/lib/actualCostAnalysis"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import { findBoqItemForDescription } from "@/lib/boqData"
import { roundMaterialAmount } from "@/lib/plantCostCalculations"
import { getQsOverviewRowsForPeriod } from "@/lib/qsOverview"

function finiteNumber(value) {
  if (value == null || value === "") return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function roundMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return null
  return Math.round(Number(value) * 100) / 100
}

/** Target cost on the BOQ: bill rate × BOQ quantity, the bill cost shown on the BOQ template. */
function contractSumFor(projectId, boqItem) {
  if (!boqItem) return null
  const rated = applyRateBuildUpRates(projectId, [boqItem])[0]
  const fromBuildUp = finiteNumber(rated?.cost)
  if (fromBuildUp != null) return roundMoney(fromBuildUp)
  const quantity = finiteNumber(boqItem.quantity)
  const rate = finiteNumber(boqItem.billRate ?? boqItem.rate)
  return calculateBoqBillCost(rate, quantity)
}

/**
 * One status line per activity on the project-to-date valuations (margin) table.
 * Quantity done is the cumulative production. Money done is the cumulative actual cost.
 * BOQ quantity and contract sum come from the matching uploaded BOQ line.
 */
export function getProjectStatusRows(projectId) {
  if (!projectId || typeof window === "undefined") return []

  return getQsOverviewRowsForPeriod(projectId, "project-to-date").map((row) => {
    const boq = findBoqItemForDescription(projectId, row.activityDescription, row)
    const boqQuantity = finiteNumber(boq?.quantity)
    const quantityDone = finiteNumber(row.production) ?? 0
    const percentComplete =
      boqQuantity != null && boqQuantity !== 0
        ? roundMaterialAmount((quantityDone / boqQuantity) * 100)
        : null
    const percentLeft =
      percentComplete == null ? null : roundMaterialAmount(100 - percentComplete)
    const contractSum = contractSumFor(projectId, boq)
    const moneyDone = finiteNumber(row.actualCost) ?? 0
    const moneyLeft =
      contractSum != null && moneyDone != null ? roundMoney(contractSum - moneyDone) : null

    return {
      id: row.id,
      activityDescription: row.activityDescription,
      unit: String(row.unit || boq?.unit || "").trim(),
      boqQuantity,
      quantityDone,
      percentComplete,
      percentLeft,
      contractSum,
      moneyDone,
      moneyLeft,
    }
  })
}

export function summarizeProjectStatusRows(rows) {
  const list = Array.isArray(rows) ? rows : []
  let contractSum = 0
  let moneyDone = 0
  let moneyLeft = 0
  let hasContract = false
  let hasDone = false
  let hasLeft = false

  for (const row of list) {
    if (row.contractSum != null) {
      contractSum += row.contractSum
      hasContract = true
    }
    if (row.moneyDone != null) {
      moneyDone += row.moneyDone
      hasDone = true
    }
    if (row.moneyLeft != null) {
      moneyLeft += row.moneyLeft
      hasLeft = true
    }
  }

  return {
    contractSum: hasContract ? roundMoney(contractSum) : null,
    moneyDone: hasDone ? roundMoney(moneyDone) : null,
    moneyLeft: hasLeft ? roundMoney(moneyLeft) : null,
  }
}

import { applyRateBuildUpRates } from "@/lib/actualCostAnalysis"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import {
  canonicalActivityDescription,
  listCanonicalBoqActivities,
} from "@/lib/boqCanonicalDescription"
import { boqBillKey, findBoqItemForBill, findBoqItemForDescription } from "@/lib/boqData"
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
function statusRowFrom(projectId, { boq, valuation }) {
  const description = canonicalActivityDescription(projectId, {
    ...(valuation || {}),
    ...(boq || {}),
    billNo: boq?.itemNo || valuation?.billNo,
    activityDescription: valuation?.activityDescription || boq?.itemName,
  })
  const boqQuantity = finiteNumber(boq?.quantity)
  const quantityDone = finiteNumber(valuation?.production) ?? 0
  const percentComplete =
    boqQuantity != null && boqQuantity !== 0
      ? roundMaterialAmount((quantityDone / boqQuantity) * 100)
      : null
  const percentLeft =
    percentComplete == null ? null : roundMaterialAmount(100 - percentComplete)
  const contractSum = contractSumFor(projectId, boq)
  const moneyDone = finiteNumber(valuation?.actualCost) ?? 0
  const moneyLeft =
    contractSum != null && moneyDone != null ? roundMoney(contractSum - moneyDone) : null

  return {
    id: boq?.boqItemId || boq?.id || valuation?.id || description,
    billNo: String(boq?.itemNo || valuation?.billNo || "").trim(),
    activityDescription: description,
    unit: String(boq?.unit || valuation?.unit || "").trim(),
    boqQuantity,
    quantityDone,
    percentComplete,
    percentLeft,
    contractSum,
    moneyDone,
    moneyLeft,
  }
}

function withUniqueIds(rows) {
  const seen = new Set()
  return rows.map((row, index) => {
    const base = String(row.id || "status")
    const id = seen.has(base) ? `${base}-${index}` : base
    seen.add(id)
    return id === row.id ? row : { ...row, id }
  })
}

export function getProjectStatusRows(projectId) {
  return withUniqueIds(buildProjectStatusRows(projectId))
}

function buildProjectStatusRows(projectId) {
  if (!projectId || typeof window === "undefined") return []

  const valuations = getQsOverviewRowsForPeriod(projectId, "project-to-date").filter(
    (row) => !row?.isSectionTotal && !row?.isBillSummary && !row?.isProjectTotal
  )
  const byBill = new Map()
  const byDescription = new Map()
  const billCounts = new Map()
  for (const row of valuations) {
    const bill = boqBillKey(row.billNo)
    const text = String(row.activityDescription ?? "").trim()
    const billKey = bill && text ? `${bill}::${text}` : bill
    if (billKey && !byBill.has(billKey)) byBill.set(billKey, row)
    if (bill) billCounts.set(bill, (billCounts.get(bill) || 0) + 1)
    if (bill && !byBill.has(bill)) byBill.set(bill, row)
    if (text && !byDescription.has(text)) byDescription.set(text, row)
  }

  const boqItems = listCanonicalBoqActivities(projectId)
  const boqBillCounts = new Map()
  for (const item of boqItems) {
    const bill = boqBillKey(item.itemNo)
    if (bill) boqBillCounts.set(bill, (boqBillCounts.get(bill) || 0) + 1)
  }
  if (boqItems.length > 0) {
    return boqItems.map((item) => {
      const bill = boqBillKey(item.itemNo)
      const text = String(item.activityDescription ?? item.itemName ?? "").trim()
      const uniqueBill = bill && (boqBillCounts.get(bill) || 0) === 1 && (billCounts.get(bill) || 0) <= 1
      const valuation =
        (bill && text && byBill.get(`${bill}::${text}`)) ||
        byDescription.get(text) ||
        (uniqueBill && byBill.get(bill)) ||
        valuations.find((row) => {
          const matched = findBoqItemForDescription(projectId, row.activityDescription, row)
          if (!matched) return false
          const matchedId = String(matched.boqItemId ?? matched.id ?? "")
          const itemId = String(item.boqItemId ?? item.id ?? "")
          if (matchedId && itemId) return matchedId === itemId
          return (
            boqBillKey(matched.itemNo) === bill &&
            String(matched.itemName ?? "").trim() === String(item.itemName ?? "").trim()
          )
        }) ||
        null
      return statusRowFrom(projectId, { boq: item, valuation })
    })
  }

  return valuations.map((row) => {
    const boq =
      findBoqItemForBill(projectId, row.billNo) ||
      findBoqItemForDescription(projectId, row.activityDescription, row)
    return statusRowFrom(projectId, { boq, valuation: row })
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

import {
  getRateBuildUpRates,
  readRateBuildUpMode,
} from "@/lib/actualCostAnalysis"
import { overlayCanonicalActivity } from "@/lib/boqCanonicalDescription"
import { boqBillKey, findBoqItemForBill, findBoqItemForDescription, getProjectBoqs, isMeasurableBoqActivity, normalizeBoqDescription } from "@/lib/boqData"
import { billSectionKey, isBillDisplayRow, withBillSectionTotals } from "@/lib/boqBillSections"
import { readCumulativeValuationRows } from "@/lib/cumulativeValuation"
import { getProductionMarginRowsForDay } from "@/lib/dailyProductionCosting"
import {
  buildProductionMargin,
  marginPercentTone,
} from "@/lib/dailyProductionCostingMath.mjs"
import {
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  roundMaterialAmount,
} from "@/lib/plantCostCalculations"
import {
  ACTUAL_COST_SCHEDULE_TYPE,
  formatMaterialScheduleDate,
  getMaterialScheduleDayIds,
  getMaterialScheduleRows,
  getMaterialScheduleSlotIdsForDay,
} from "@/lib/materialSchedule"
import { getDayIdsInMonth, getDayIdsInWeek } from "@/lib/projectData"
import { VALUATIONS_START_DAY_ID } from "@/lib/dailyFiles"
import { getDailyFiles, getMonthlyFile, getWeeklyFile } from "@/lib/projectFiles"
import { getQsEngineeringHref } from "@/lib/projectRoutes"

export const QS_OVERVIEW_COLUMNS = [
  { key: "date", label: "Date", align: "left" },
  { key: "activityDescription", label: "Activity description", align: "left" },
  { key: "unit", label: "Unit", align: "left" },
  { key: "production", label: "Production", align: "right", numeric: true },
  { key: "allowableRate", label: "Allowable rate", align: "right", numeric: true },
  { key: "allowableCost", label: "Allowable cost", align: "right", numeric: true },
  { key: "billRate", label: "Bill rate", align: "right", numeric: true },
  { key: "billCost", label: "Bill cost", align: "right", numeric: true },
  { key: "directRate", label: "Direct rate", align: "right", numeric: true },
  { key: "directCost", label: "Direct cost", align: "right", numeric: true },
  { key: "actualRate", label: "Actual rate", align: "right", numeric: true },
  { key: "actualCost", label: "Actual cost", align: "right", numeric: true },
  { key: "margin", label: "Margin", align: "right", numeric: true },
  { key: "marginPercent", label: "Margin %", align: "right", numeric: true },
]

const QS_ALLOWABLE_COLUMN_KEYS = new Set(["allowableRate", "allowableCost"])

export function qsOverviewColumnsForMode(mode, options = {}) {
  const columns =
    mode === "sub"
      ? QS_OVERVIEW_COLUMNS
      : QS_OVERVIEW_COLUMNS.filter((column) => !QS_ALLOWABLE_COLUMN_KEYS.has(column.key))
  const withDirect = options.directCost
    ? columns
    : columns.filter((column) => column.key !== "directRate" && column.key !== "directCost")
  if (!options.billNumber) return withDirect
  const next = [...withDirect]
  const dateIndex = next.findIndex((column) => column.key === "date")
  next.splice(dateIndex + 1, 0, { key: "billNo", label: "Bill number", align: "left" })
  return next
}

/** How many leading text columns the totals label should cover. */
export function qsOverviewTotalsLead(columns) {
  const index = (columns ?? []).findIndex((column) => column.numeric)
  return index > 0 ? index : 1
}

/** Project-to-date margin dashboards only include valuations from this day onward. */
export const QS_MARGIN_PROJECT_TO_DATE_START_DAY_ID = VALUATIONS_START_DAY_ID

export const QS_OVERVIEW_PERIODS = [
  {
    period: "daily",
    label: "Daily",
    description: "Daily margins",
    icon: "clock",
  },
  {
    period: "weekly",
    label: "Weekly",
    description: "Weekly margins",
    icon: "calendar-range",
  },
  {
    period: "monthly",
    label: "Monthly",
    description: "Monthly margins",
    icon: "calendar-days",
  },
  {
    period: "project-to-date",
    label: "Project to date",
    description: "From project start",
    icon: "hard-hat",
  },
]

export function getQsOverviewHref(projectId) {
  return `/project/${projectId}/dashboard/qs-overview`
}

export function getQsOverviewPeriodHref(projectId, period) {
  if (period === "project-to-date") return `${getQsOverviewHref(projectId)}/project-to-date`
  return `${getQsOverviewHref(projectId)}/${period}`
}

export function getQsOverviewFileHref(projectId, period, fileId) {
  if (period === "project-to-date") return getQsOverviewPeriodHref(projectId, period)
  return `${getQsOverviewPeriodHref(projectId, period)}/${fileId}`
}

export function getQsOverviewBackHref(projectId) {
  return getQsEngineeringHref(projectId)
}

function numberOrNull(value) {
  if (value == null || value === "") return null
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

/**
 * Head QS margin line from a valuations entry.
 * Bill cost = production quantity entered × bill rate.
 * Actual cost is the Total cost entered on that activity, not the rate build-up cost.
 * Actual rate = actual cost ÷ production.
 */
function buildRowFromValuation(projectId, dayId, row) {
  const description = String(row?.activityDescription ?? "").trim()
  if (!description) return null

  const boq = findBoqItemForDescription(projectId, description, row)
  const production = valuationProduction(row) ?? 0
  const built = getRateBuildUpRates(projectId, description, boq)

  const billRate = built?.billRate ?? numberOrNull(row?.billRate) ?? null
  const allowableRate = built?.allowableRate ?? numberOrNull(row?.allowableRate) ?? null
  const actualCost = numberOrNull(row?.actualCost) ?? numberOrNull(row?.totalCost)
  const margin = buildProductionMargin({
    production,
    billRate,
    allowableRate,
    actualCost,
    billCost: numberOrNull(row?.billCost),
    allowableCost: numberOrNull(row?.allowableCost),
    mode: readRateBuildUpMode(projectId),
  })

  return {
    id: row.id || `${dayId}-${normalizeBoqDescription(description)}`,
    dayId,
    date: row.date || formatMaterialScheduleDate(dayId),
    activityDescription: description,
    unit: String(row.unit || boq?.unit || "").trim(),
    billNo: String(row.billNo || boq?.itemNo || "").trim(),
    boqId: row.boqId || boq?.boqId || "",
    boqItemId: row.boqItemId || boq?.boqItemId || boq?.id || "",
    ...margin,
  }
}

function activityGroupKey(row) {
  const itemId = String(row?.boqItemId ?? "").trim()
  if (itemId) return `id:${itemId}`
  const bill = boqBillKey(row?.billNo)
  const description = normalizeBoqDescription(row?.activityDescription || row?.description)
  if (bill && description) return `bill:${bill}|${description}`
  return description
}

function valuationRowHasResourceCost(row) {
  return ["plantName", "materialDescription", "fuelAllocated", "plantHire", "materialQty", "laborCost"].some(
    (key) => String(row?.[key] ?? "").trim() !== ""
  )
}

/** Daily production typed or calculated on a valuations row. */
function valuationProduction(row) {
  const raw = String(row?.production ?? "").trim()
  const resolved = Number(row?.resolvedProduction)
  if (raw && Number.isFinite(resolved)) return resolved
  if (Number.isFinite(resolved) && resolved !== 0) return resolved
  const parsed = Number(raw.replace(/,/g, ""))
  if (raw && Number.isFinite(parsed)) return parsed
  if (String(row?.productionFormula ?? "").trim() && Number.isFinite(resolved)) return resolved
  return null
}

/** One margin line per activity. Actual cost is the sum of that day's valuation line totals. */
function buildResourceMarginRows(projectId, dayId, rows) {
  const groups = new Map()
  for (const raw of rows) {
    const row = overlayCanonicalActivity(projectId, raw)
    const description = String(row?.activityDescription || "").trim()
    if (!description) continue
    const grouped = rows.some(
      (other) => other.isGroupTotal && other.resourceGroupId && other.resourceGroupId === raw.resourceGroupId
    )
    // Plant and material lines roll into the Total row. The quantity lives on that Total.
    if (grouped && !raw.isGroupTotal) continue
    const produced = valuationProduction(raw)
    if (!raw.isGroupTotal && !valuationRowHasResourceCost(raw) && produced == null) continue
    const key = activityGroupKey(row) || normalizeBoqDescription(description) || description.toLowerCase()
    const current = groups.get(key) || {
      description,
      unit: String(row.unit || "").trim(),
      billNo: String(row.billNo || "").trim(),
      boqId: String(row.boqId || "").trim(),
      boqItemId: String(row.boqItemId || "").trim(),
      production: null,
      actualCost: 0,
      billCost: null,
      allowableCost: null,
    }
    if (!current.unit && row.unit) current.unit = String(row.unit).trim()
    if (!current.billNo && row.billNo) current.billNo = String(row.billNo).trim()
    if (!current.boqItemId && row.boqItemId) current.boqItemId = String(row.boqItemId).trim()
    if (produced != null) {
      current.production = (current.production ?? 0) + produced
    }
    // Actual cost is the valuations Total cost. Resource lines do not carry it.
    const enteredCost = numberOrNull(raw.actualCost) ?? numberOrNull(raw.totalCost) ?? 0
    current.actualCost += enteredCost
    if (raw.billCost != null && raw.billCost !== "") {
      current.billCost = (current.billCost ?? 0) + (Number(raw.billCost) || 0)
    }
    if (raw.allowableCost != null && raw.allowableCost !== "") {
      current.allowableCost = (current.allowableCost ?? 0) + (Number(raw.allowableCost) || 0)
    }
    groups.set(key, current)
  }

  return [...groups.values()].map((group) => {
    const boq = findBoqItemForDescription(projectId, group.description, group)
    const rates = getRateBuildUpRates(projectId, group.description, boq || group)
    const margin = buildProductionMargin({
      production: group.production ?? 0,
      billRate: rates?.billRate ?? null,
      allowableRate: rates?.allowableRate ?? null,
      actualCost: group.actualCost,
      billCost: group.billCost,
      allowableCost: group.allowableCost,
      mode: readRateBuildUpMode(projectId),
    })
    return {
      id: `${dayId}-${activityGroupKey(group) || normalizeBoqDescription(group.description)}`,
      dayId,
      date: formatMaterialScheduleDate(dayId),
      activityDescription: group.description,
      unit: group.unit,
      billNo: group.billNo || boq?.itemNo || "",
      boqId: group.boqId || boq?.boqId || "",
      boqItemId: group.boqItemId || boq?.boqItemId || boq?.id || "",
      fromValuationResources: true,
      ...margin,
    }
  })
}

function getQsValuationRowsForDay(projectId, dayId) {
  if (!projectId || !dayId || typeof window === "undefined") return []

  const slots = getMaterialScheduleSlotIdsForDay(projectId, dayId)
  const scheduleRows = slots.flatMap((slotId) =>
    getMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  )
  const resourceRows = buildResourceMarginRows(projectId, dayId, scheduleRows)
  const covered = new Set(resourceRows.map((row) => activityGroupKey(row)).filter(Boolean))
  const legacy = scheduleRows
    .map((row) => buildRowFromValuation(projectId, dayId, overlayCanonicalActivity(projectId, row)))
    .filter((row) => {
      if (!row || covered.has(activityGroupKey(row))) return false
      return (
        (Number(row.production) || 0) !== 0 ||
        (Number(row.actualCost) || 0) !== 0 ||
        row.billCost != null ||
        row.allowableCost != null
      )
    })
  return [...resourceRows, ...legacy]
}

/** All QS overview lines for one day. Resource totals from valuations entry win. */
export function getQsOverviewRowsForDay(projectId, dayId) {
  const valuationRows = getQsValuationRowsForDay(projectId, dayId)
  if (valuationRows.length > 0) return valuationRows
  if (!projectId || !dayId || typeof window === "undefined") return []
  return getProductionMarginRowsForDay(projectId, dayId)
}

export function getQsOverviewRowsForDayIds(projectId, dayIds) {
  const ids = Array.isArray(dayIds) ? dayIds : []
  return ids
    .slice()
    .sort((a, b) => String(a).localeCompare(String(b)))
    .flatMap((dayId) => getQsOverviewRowsForDay(projectId, dayId))
}

function addKnownAmount(current, key, value) {
  if (value == null || value === "") return
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return
  current[key] = (current[key] ?? 0) + numeric
}

/** One line per activity. Each day's bill cost, allowable cost, production, and actual cost are added. */
function aggregateActivitiesForPeriod(projectId, dayIds, dateLabel) {
  const groups = new Map()
  for (const raw of getQsOverviewRowsForDayIds(projectId, dayIds)) {
    const row = overlayCanonicalActivity(projectId, raw)
    const description = String(row.activityDescription || "").trim()
    const key = activityGroupKey(row) || normalizeBoqDescription(description)
    if (!key) continue
    const current = groups.get(key) || {
      description,
      unit: "",
      billNo: String(row.billNo || "").trim(),
      boqId: String(row.boqId || "").trim(),
      boqItemId: String(row.boqItemId || "").trim(),
      production: 0,
      actualCost: 0,
      billCost: null,
      allowableCost: null,
    }
    if (!current.unit && row.unit) current.unit = String(row.unit).trim()
    if (!current.billNo && row.billNo) current.billNo = String(row.billNo).trim()
    if (!current.boqItemId && row.boqItemId) current.boqItemId = String(row.boqItemId).trim()
    current.production += Number(row.production) || 0
    current.actualCost += Number(row.actualCost) || 0
    addKnownAmount(current, "billCost", row.billCost)
    addKnownAmount(current, "allowableCost", row.allowableCost)
    groups.set(key, current)
  }

  return [...groups.values()]
    .filter(
      (group) =>
        group.production !== 0 ||
        group.actualCost !== 0 ||
        group.billCost != null ||
        group.allowableCost != null
    )
    .sort((left, right) => left.description.localeCompare(right.description))
    .map((group) => {
      const boq = findBoqItemForDescription(projectId, group.description, group)
      const rates = getRateBuildUpRates(projectId, group.description, boq || group)
      const margin = buildProductionMargin({
        production: group.production,
        billRate: rates?.billRate ?? null,
        allowableRate: rates?.allowableRate ?? null,
        actualCost: group.actualCost,
        billCost: group.billCost,
        allowableCost: group.allowableCost,
        mode: readRateBuildUpMode(projectId),
      })
      return {
        id: `${dateLabel}-${activityGroupKey(group) || normalizeBoqDescription(group.description)}`,
        dayId: dateLabel,
        date: dateLabel,
        activityDescription: group.description,
        unit: group.unit,
        billNo: group.billNo || boq?.itemNo || "",
        boqId: group.boqId || boq?.boqId || "",
        boqItemId: group.boqItemId || boq?.boqItemId || boq?.id || "",
        ...margin,
      }
    })
}

function periodDateLabel(projectId, period, fileId) {
  if (period === "weekly") return getWeeklyFile(projectId, fileId)?.label || "This week"
  if (period === "monthly") return getMonthlyFile(projectId, fileId)?.label || "This month"
  return "Project to date"
}

export function summarizeQsOverviewRows(rows, mode = "main") {
  const list = Array.isArray(rows) ? rows : []
  let production = 0
  let allowableCost = 0
  let billCost = 0
  let actualCost = 0

  let directCost = 0
  for (const row of list) {
    if (isBillDisplayRow(row)) continue
    production += Number(row.production) || 0
    allowableCost += Number(row.allowableCost) || 0
    billCost += Number(row.billCost) || 0
    actualCost += Number(row.actualCost) || 0
    directCost += Number(row.directCost) || 0
  }

  const base = mode === "sub" ? allowableCost : billCost
  const margin = roundMaterialAmount(base - actualCost) ?? 0
  const marginPercent =
    base !== 0 ? roundMaterialAmount(((base - actualCost) / base) * 100) : null

  return {
    production: roundMaterialAmount(production) ?? 0,
    allowableCost: roundMaterialAmount(allowableCost) ?? 0,
    billCost: roundMaterialAmount(billCost) ?? 0,
    directCost: roundMaterialAmount(directCost) ?? 0,
    actualCost: roundMaterialAmount(actualCost) ?? 0,
    plannedMargin: roundMaterialAmount(billCost - allowableCost),
    actualMargin: margin,
    margin,
    marginPercent,
  }
}

function cumulativeBillKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/\.+$/, "")
    .toLowerCase()
}

function cumulativeDescriptionsMatch(leftText, rightText) {
  const left = normalizeBoqDescription(leftText)
  const right = normalizeBoqDescription(rightText)
  if (!left || !right) return false
  if (left === right) return true
  const compactLeft = left.replace(/\s+/g, "")
  const compactRight = right.replace(/\s+/g, "")
  if (compactLeft && compactLeft === compactRight) return true
  const shorter = left.length <= right.length ? left : right
  const longer = shorter === left ? right : left
  if (shorter.length >= 24 && longer.startsWith(shorter)) return true
  const compactShorter = compactLeft.length <= compactRight.length ? compactLeft : compactRight
  const compactLonger = compactShorter === compactLeft ? compactRight : compactLeft
  return compactShorter.length >= 24 && compactLonger.startsWith(compactShorter)
}

function boqItemForCumulativeLine(projectId, row) {
  const bill = cumulativeBillKey(row?.billNo)
  if (bill) {
    const byBill = findBoqItemForBill(projectId, bill, row?.description)
    if (byBill) return byBill
  }
  const items = getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])
  const matches = items.filter((item) => cumulativeDescriptionsMatch(item.itemName, row.description))
  return matches.length === 1 ? matches[0] : null
}

/**
 * Daily valuations that the user has saved or edited. An unedited carry-forward
 * copy is not a new entry, so it must not change the opening project-to-date cost.
 */
function savedDailyValuationAdditions(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const additions = []
  for (const dayId of getMaterialScheduleDayIds(projectId)) {
    for (const row of getQsValuationRowsForDay(projectId, dayId)) {
      const overlaid = overlayCanonicalActivity(projectId, row)
      const production = Number(overlaid.production) || 0
      const actualCost = Number(overlaid.actualCost) || 0
      if (!production && !actualCost) continue
      additions.push({
        description: String(overlaid.activityDescription || "").trim(),
        billNo: String(overlaid.billNo || "").trim(),
        boqItemId: String(overlaid.boqItemId || "").trim(),
        production,
        actualCost,
      })
    }
  }
  return additions
}

function assignDailyAdditions(sourceRows, additions) {
  const assigned = (sourceRows ?? []).map(() => ({ production: 0, actualCost: 0, hasEntry: false }))
  for (const item of additions) {
    const itemId = String(item.boqItemId || "").trim()
    const itemBill = cumulativeBillKey(item.billNo)
    let candidates = []
    if (itemId) {
      ;(sourceRows ?? []).forEach((source, index) => {
        if (String(source?.boqItemId || "").trim() === itemId) candidates.push({ index, source })
      })
    }
    if (candidates.length === 0) {
      ;(sourceRows ?? []).forEach((source, index) => {
        const bill = cumulativeBillKey(source?.billNo)
        if (itemBill && bill && bill === itemBill) {
          candidates.push({ index, source })
          return
        }
        if (!cumulativeDescriptionsMatch(item.description, source?.description || source?.activityDescription)) {
          return
        }
        if (bill && itemBill && bill !== itemBill) return
        candidates.push({ index, source })
      })
    }
    if (itemBill) {
      const billed = candidates.filter(
        (candidate) => cumulativeBillKey(candidate.source?.billNo) === itemBill
      )
      if (billed.length) candidates = billed
    }
    const exact = candidates.filter(
      (candidate) =>
        normalizeBoqDescription(candidate.source?.description || candidate.source?.activityDescription) ===
        normalizeBoqDescription(item.description)
    )
    if (exact.length) candidates = exact
    // The same wording can sit on more than one bill. Keep a no-bill daily row
    // on the one matching line that already has a quantity.
    if (candidates.length > 1) {
      const inProgress = candidates.filter(
        (candidate) => numberOrNull(candidate.source?.production) != null
      )
      candidates = inProgress.length === 1 ? inProgress : []
    }
    const chosen = candidates[0]
    if (!chosen) continue
    const bucket = assigned[chosen.index]
    bucket.hasEntry = true
    bucket.production += item.production
    bucket.actualCost += item.actualCost
  }
  return assigned
}

/** Opening actuals stop after bill 1. Later lines take actuals from the valuations entry. */
function hidesOpeningActual(source) {
  const section = billSectionKey(source?.billNo)
  if (section && section !== "1") return true
  return normalizeBoqDescription(source?.description).startsWith("clear the added lanes")
}

function isOpeningBillLine(source) {
  return billSectionKey(source?.billNo) === "1"
}

function roundOpeningRate(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  return Math.round(value * 10000) / 10000
}

/** A fixed share between 65% and 90% for each activity, so it stays the same on every load. */
function openingRateShare(key) {
  let hash = 2166136261
  for (const char of String(key)) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return 0.65 + ((hash >>> 0) % 26) / 100
}

function openingRateFromAllowable(allowableRate, key) {
  if (typeof allowableRate !== "number" || !(allowableRate > 0)) return null
  const exact = allowableRate * openingRateShare(key)
  const low = Math.ceil(allowableRate * 65 - 1e-9) / 100
  const high = Math.floor(allowableRate * 90 + 1e-9) / 100
  if (low > high) return roundOpeningRate(exact)
  return Math.min(high, Math.max(low, roundMaterialAmount(exact)))
}

/**
 * Chadcombe opening balance: production is the cumulative quantity.
 * Bill cost = that quantity × the rate build-up bill rate.
 * Allowable cost = that quantity × the rate build-up allowable rate.
 * Opening actual rate is 65% to 90% of the allowable rate.
 * Opening actual cost = that rate × the opening quantity.
 * From bill 2.1 (Clear the added lanes) downward there is no actual rate and no actual cost.
 * A later saved or edited daily valuation adds its cost and production.
 * Actual rate then becomes actual cost ÷ production.
 */
function buildCumulativeProjectToDateRows(projectId, sourceRows) {
  const mode = readRateBuildUpMode(projectId)
  const dateLabel = "Project to date"
  const additions = savedDailyValuationAdditions(projectId)
  const assigned = assignDailyAdditions(sourceRows, additions)
  const blankActualFrom = (sourceRows ?? []).findIndex((source) => hidesOpeningActual(source))
  return (sourceRows ?? [])
    .map((source, index) => {
      const boq = boqItemForCumulativeLine(projectId, source)
      const billNo = String(boq?.itemNo ?? source?.billNo ?? "").trim()
      const description =
        overlayCanonicalActivity(projectId, {
          ...source,
          billNo,
          activityDescription: source?.description,
        }).activityDescription || String(source?.description ?? "").trim()
      if (!description) return null
      const openingLine = isOpeningBillLine({ ...source, billNo })
      const blankActual = !openingLine || (blankActualFrom >= 0 && index >= blankActualFrom)
      const openingProduction = openingLine ? numberOrNull(source?.production) : null
      const rates = getRateBuildUpRates(projectId, description, {
        ...(boq || {}),
        itemNo: billNo || boq?.itemNo,
        billNo: billNo || source?.billNo,
        itemName: boq?.itemName || description,
      })
      const sheetRate = numberOrNull(source?.actualRate)
      const baseRate = numberOrNull(rates?.allowableRate) || numberOrNull(rates?.billRate)
      const openingRate = blankActual
        ? null
        : openingRateFromAllowable(
            baseRate,
            `${cumulativeBillKey(billNo)}|${normalizeBoqDescription(description)}`
          ) ?? (sheetRate == null ? null : roundOpeningRate(sheetRate))
      const added = assigned[index] || { production: 0, actualCost: 0, hasEntry: false }
      const production =
        openingProduction == null && !added.hasEntry
          ? null
          : (openingProduction ?? 0) + added.production
      const openingCost =
        !blankActual && openingProduction != null && openingRate != null
          ? roundMaterialAmount(openingProduction * openingRate)
          : null
      const dailyCost = added.hasEntry ? added.actualCost : 0
      const actualCost =
        openingCost == null && !added.hasEntry
          ? null
          : (openingCost ?? 0) + dailyCost
      const margin = buildProductionMargin({
        production: production ?? 0,
        billRate: rates?.billRate ?? null,
        allowableRate: rates?.allowableRate ?? null,
        actualCost: actualCost ?? 0,
        // Keep the opening rate until a daily valuation is entered.
        sheetActualRate: added.hasEntry ? null : openingRate,
        mode,
      })
      if (openingRate == null && !added.hasEntry) margin.actualRate = null
      const directRate = typeof rates?.actualRate === "number" ? rates.actualRate : null
      margin.directRate = directRate
      margin.directCost =
        production == null || directRate == null ? null : roundMaterialAmount(production * directRate)
      if (production == null) {
        margin.production = null
        margin.billCost = null
        margin.allowableCost = null
        margin.actualCost = null
        margin.margin = null
        margin.marginPercent = null
      } else if (actualCost == null) {
        margin.actualCost = null
        margin.actualRate = null
        margin.margin = null
        margin.marginPercent = null
      }
      return {
        id: `${dateLabel}-${cumulativeBillKey(billNo)}-${normalizeBoqDescription(description)}`,
        dayId: dateLabel,
        date: dateLabel,
        activityDescription: description,
        unit: String(boq?.unit || source.unit || "").trim(),
        billNo,
        boqId: boq?.boqId || "",
        boqItemId: boq?.boqItemId || boq?.id || "",
        fromCumulative: true,
        ...margin,
      }
    })
    .filter(Boolean)
}

function alignCumulativeRowsToBoq(projectId, rows) {
  const list = Array.isArray(rows) ? rows : []
  const unused = [...list]
  const takeCumulative = (item) => {
    const bill = cumulativeBillKey(item.itemNo)
    const text = normalizeBoqDescription(item.itemName)
    const index = unused.findIndex((row) => {
      const rowBill = cumulativeBillKey(row?.billNo)
      if (bill && rowBill && bill !== rowBill) return false
      const rowText = normalizeBoqDescription(row?.description || row?.activityDescription)
      if (!text || !rowText) return Boolean(bill && rowBill === bill)
      if (rowText === text) return true
      const shorter = rowText.length <= text.length ? rowText : text
      const longer = shorter === rowText ? text : rowText
      return shorter.length >= 24 && longer.startsWith(shorter)
    })
    if (index < 0 && bill) {
      const billOnly = unused.findIndex((row) => cumulativeBillKey(row?.billNo) === bill)
      if (billOnly >= 0) {
        const sameBillCount = unused.filter((row) => cumulativeBillKey(row?.billNo) === bill).length
        if (sameBillCount === 1) return unused.splice(billOnly, 1)[0]
      }
      return null
    }
    if (index < 0) return null
    return unused.splice(index, 1)[0]
  }
  const aligned = []
  for (const boq of getProjectBoqs(projectId)) {
    for (const item of boq.items ?? []) {
      if (!isMeasurableBoqActivity(item)) continue
      const bill = cumulativeBillKey(item.itemNo)
      const existing = takeCumulative(item)
      if (existing) {
        aligned.push(
          overlayCanonicalActivity(projectId, {
            ...existing,
            billNo: item.itemNo,
            boqId: item.boqId,
            boqItemId: item.boqItemId || item.id,
          })
        )
        continue
      }
      aligned.push(
        overlayCanonicalActivity(projectId, {
          id: `boq-missing-${bill || "line"}-${item.boqItemId || item.id || aligned.length}`,
          dayId: "Project to date",
          date: "Project to date",
          activityDescription: item.itemName,
          description: item.itemName,
          unit: item.unit,
          billNo: item.itemNo,
          production: null,
          actualCost: null,
          fromCumulative: true,
        })
      )
    }
  }
  for (const row of unused) {
    aligned.push(overlayCanonicalActivity(projectId, row))
  }
  const result = aligned.length > 0 ? aligned : list.map((row) => overlayCanonicalActivity(projectId, row))
  const seen = new Set()
  return result.map((row, index) => {
    const id = seen.has(row.id) ? `${row.id}-${index}` : row.id
    seen.add(id)
    return id === row.id ? row : { ...row, id }
  })
}

function hasValuationData(row) {
  return (Number(row?.production) || 0) !== 0 || (Number(row?.actualCost) || 0) !== 0
}

/** Section totals carry a margin once that section has valuation data. */
function withSectionMargins(projectId, rows) {
  const mode = readRateBuildUpMode(projectId)
  const sections = new Map()
  const activities = rows.filter((row) => !isBillDisplayRow(row))
  for (const row of activities) {
    const key = billSectionKey(row.billNo)
    if (!key) continue
    if (!sections.has(key)) sections.set(key, [])
    sections.get(key).push(row)
  }
  const marginOf = (list) => {
    if (!list?.some(hasValuationData)) return {}
    const totals = summarizeQsOverviewRows(list, mode)
    return { margin: totals.margin, marginPercent: totals.marginPercent }
  }
  return rows.map((row) => {
    if (row.isProjectTotal) return { ...row, ...marginOf(activities) }
    if ((row.isSectionTotal || row.isBillSummary) && row.sectionKey) {
      return { ...row, ...marginOf(sections.get(row.sectionKey)) }
    }
    return row
  })
}

export function getQsOverviewRowsForPeriod(projectId, period, fileId) {
  if (period === "daily") {
    return getQsOverviewRowsForDay(projectId, fileId).map((row) => overlayCanonicalActivity(projectId, row))
  }
  if (period === "weekly") {
    return aggregateActivitiesForPeriod(
      projectId,
      getDayIdsInWeek(projectId, fileId),
      periodDateLabel(projectId, period, fileId)
    ).map((row) => overlayCanonicalActivity(projectId, row))
  }
  if (period === "monthly") {
    return aggregateActivitiesForPeriod(
      projectId,
      getDayIdsInMonth(projectId, fileId),
      periodDateLabel(projectId, period, fileId)
    ).map((row) => overlayCanonicalActivity(projectId, row))
  }
  if (period === "project-to-date") {
    const cumulative = readCumulativeValuationRows(projectId)
    if (cumulative.length > 0) {
      if (typeof window === "undefined") return []
      return withSectionMargins(
        projectId,
        withBillSectionTotals(
          alignCumulativeRowsToBoq(projectId, buildCumulativeProjectToDateRows(projectId, cumulative)),
          { billOf: (row) => row.billNo }
        )
      )
    }
    // Same days as the project-to-date valuations entry, from the project start.
    return withSectionMargins(
      projectId,
      withBillSectionTotals(
        aggregateActivitiesForPeriod(
          projectId,
          getDailyFiles(projectId).map((file) => file.id),
          periodDateLabel(projectId, period, fileId)
        ).map((row) => overlayCanonicalActivity(projectId, row)),
        { billOf: (row) => row.billNo }
      )
    )
  }
  return []
}

export function marginToneClass(value) {
  if (value == null || Number.isNaN(Number(value))) return "text-zinc-700"
  if (Number(value) > 0) return "text-emerald-700"
  if (Number(value) < 0) return "text-red-700"
  return "text-zinc-700"
}

/** 15% and below is red. Above 15% is green. */
export function marginToneClassFromPercent(percent) {
  const tone = marginPercentTone(percent)
  if (tone === "healthy") return "bg-emerald-50 font-semibold text-emerald-800"
  if (tone === "risk" || tone === "loss" || tone === "watch") return "bg-red-50 font-semibold text-red-700"
  return "text-zinc-900"
}

export function marginPercentStyle(percent) {
  const tone = marginPercentTone(percent)
  if (tone === "healthy") return "background:#ecfdf5;color:#065f46;font-weight:600;"
  if (tone === "watch") return "background:#fffbeb;color:#92400e;font-weight:600;"
  if (tone === "risk") return "background:#fef2f2;color:#b91c1c;font-weight:600;"
  if (tone === "loss") return "background:#450a0a;color:#ffffff;font-weight:600;"
  return ""
}

export function formatQsOverviewCell(key, value) {
  if (value == null || value === "") return "—"
  if (
    key === "allowableCost" ||
    key === "billCost" ||
    key === "actualCost" ||
    key === "directCost" ||
    key === "margin" ||
    key === "plannedMargin" ||
    key === "actualMargin"
  ) {
    return formatMaterialCurrencyAmount(value)
  }
  if (key === "actualRate" && value === "N/A") return "N/A"
  if (key === "allowableRate" || key === "billRate" || key === "actualRate" || key === "directRate") {
    return formatMaterialRate(value)
  }
  if (key === "marginPercent") {
    const numeric = Number(value)
    if (!Number.isFinite(numeric)) return "—"
    return `${roundMaterialAmount(numeric)}%`
  }
  if (key === "production") return String(value)
  return String(value)
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export function buildQsOverviewSiteReportHtml(projectId, period, fileId, label) {
  const mode = readRateBuildUpMode(projectId)
  const columns = qsOverviewColumnsForMode(mode, {
    billNumber: period === "project-to-date",
    directCost: period === "project-to-date",
  })
  const rows = getQsOverviewRowsForPeriod(projectId, period, fileId)
  const totals = summarizeQsOverviewRows(rows, mode)
  if (!rows.length) {
    return `
      <p><strong>${escapeHtml(label)}</strong></p>
      <p>No valuation entries for this period.</p>
      <p>These figures roll from the valuations entry and update automatically after Save.</p>`
  }

  const totalKeys = new Set(["production", "allowableCost", "billCost", "directCost", "actualCost", "margin", "marginPercent"])
  const body = rows
    .map((row) => {
      const marginStyle = marginPercentStyle(row.marginPercent)
      const cell = "border:1px solid #d4d4d8;padding:8px 10px;"
      return `<tr>${columns
        .map((column) => {
          const right = column.align === "left" ? cell : `${cell}text-align:right;`
          const tone = column.key === "margin" || column.key === "marginPercent" ? marginStyle : ""
          const missing = column.key === "actualRate" && row.actualRate === "N/A" ? "color:#dc2626;font-weight:700;" : ""
          const value = column.key === "unit" ? row.unit || "—" : row[column.key]
          return `<td style="${right}${tone}${missing}">${escapeHtml(formatQsOverviewCell(column.key, value))}</td>`
        })
        .join("")}</tr>`
    })
    .join("")

  const footerMarginStyle = marginPercentStyle(totals.marginPercent)
  const totalsLead = qsOverviewTotalsLead(columns)
  const footer = columns
    .map((column, index) => {
      if (index === 0) {
        return `<td colspan="${totalsLead}" style="border:1px solid #d4d4d8;padding:8px 10px;font-weight:600;">Totals</td>`
      }
      if (index < totalsLead) return ""
      const tone = column.key === "margin" || column.key === "marginPercent" ? footerMarginStyle : ""
      const text = totalKeys.has(column.key) ? formatQsOverviewCell(column.key, totals[column.key]) : ""
      return `<td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;${tone}">${escapeHtml(text)}</td>`
    })
    .join("")
  const fromCumulative = rows.some((row) => row.fromCumulative)
  const marginSentence =
    mode === "sub"
      ? "Margin = allowable cost − actual cost. Margin % = (allowable cost − actual cost) / allowable cost × 100."
      : "Margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100."
  const sourceSentence = fromCumulative
    ? "For bills 1.1 to 1.26, production is the Chadcombe cumulative quantity. The opening actual rate is 65% to 90% of the allowable rate, and actual cost is that rate × production. After bill 1.26, actual production and actual cost come from the valuations entry. A later saved or edited daily valuation adds its production and actual cost, and the actual rate becomes actual cost ÷ production. Bill cost = production × the rate build-up bill rate. Allowable cost = production × the rate build-up allowable rate. Direct cost = production × the rate build-up direct rate. This sheet applies to Chadcombe only."
    : "On a daily margin table, production, bill cost, and actual cost are that day's valuations entry. Bill cost = that day's production × bill rate. Allowable cost = allowable % × bill cost. Actual cost is that day's valuations total. On weekly, monthly, and project-to-date tables those daily figures are added from the project start. Project-to-date actual cost is the project-to-date valuations total. Actual rate = actual cost ÷ production. When production is 0 and cost is 0, the rate is 0. When production is 0 and cost is above 0, the rate is N/A."

  return `
    <p><strong>${escapeHtml(label)}</strong></p>
    <table style="width:100%;min-width:1100px;border-collapse:collapse;margin:12px 0;">
      <thead>
        <tr>
          ${columns
            .map(
              (col) =>
                `<th style="border:1px solid #d4d4d8;padding:8px 10px;text-align:${col.align === "left" ? "left" : "right"};background:#f4f4f5;">${escapeHtml(col.label)}</th>`
            )
            .join("")}
        </tr>
      </thead>
      <tbody>${body}</tbody>
      <tfoot>
        <tr>${footer}</tr>
      </tfoot>
    </table>
    <p>${sourceSentence} ${marginSentence}</p>`
}

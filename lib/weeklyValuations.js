import {
  getRateBuildUpRates,
  readRateBuildUpMode,
  withRateBuildUpLookupCache,
} from "@/lib/actualCostAnalysis"
import { overlayCanonicalActivity } from "@/lib/boqCanonicalDescription"
import { boqBillKey, findBoqItemForBill, findBoqItemForDescription, normalizeBoqDescription } from "@/lib/boqData"
import { dayIdFromDate, parseDayId } from "@/lib/dailyFiles"
import { getProductionMarginRowsForDay, listCostingDayIds } from "@/lib/dailyProductionCosting"
import { buildProductionMargin, parseAmount } from "@/lib/dailyProductionCostingMath.mjs"
import {
  ACTUAL_COST_SCHEDULE_TYPE,
  getMaterialScheduleRows,
  listEnteredValuationSlots,
} from "@/lib/materialSchedule"
import { getValuationStartDate, isWeekPeriodComplete } from "@/lib/periodFiles"
import { formatMaterialAmount, roundMaterialAmount } from "@/lib/plantCostCalculations"
import { formatQsOverviewCell } from "@/lib/qsOverview"
import { getProjectEffectiveThroughDate } from "@/lib/projectRegistry"
import { addDays, createWeekFile, getWeekBoundsForDay, weekIdFromStart } from "@/lib/weeklyFiles"

export function weeklyCellText(key, value) {
  if (key === "production" && value != null && value !== "") return formatMaterialAmount(value)
  return formatQsOverviewCell(key, value)
}

export function weeklyColumnLabel(column, mode) {
  if (column.key === "margin") return mode === "sub" ? "Margin (allowable − actual)" : "Margin (bill − actual)"
  if (column.key === "marginPercent") return mode === "sub" ? "Margin % of allowable" : "Margin % of bill"
  return column.label
}

function weekFileForDay(dayId, start) {
  const bounds = getWeekBoundsForDay(parseDayId(dayId), start)
  if (!bounds) return null
  const id = weekIdFromStart(bounds.weekStart)
  return createWeekFile({ ...bounds, inProgress: !isWeekPeriodComplete(id) })
}

export function getWeekDayIds(weekId) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(weekId || ""))) return []
  const start = parseDayId(weekId)
  return Array.from({ length: 7 }, (_, index) => dayIdFromDate(addDays(start, index)))
}

function enteredDays(projectId) {
  const slots = listEnteredValuationSlots(projectId)
  const days = new Set(slots.keys())
  for (const dayId of listCostingDayIds(projectId)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayId)) days.add(dayId)
  }
  return { slots, days }
}

/** Every week from the first valuations day to today, newest first. */
export function getWeeklyValuationFiles(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const start = getValuationStartDate(projectId)
  const startId = dayIdFromDate(start)
  const files = new Map()
  const add = (dayId) => {
    if (dayId < startId) return
    const file = weekFileForDay(dayId, start)
    if (file && !files.has(file.id)) files.set(file.id, file)
  }

  const throughId = getProjectEffectiveThroughDate(projectId)
  for (let cursor = start, guard = 0; dayIdFromDate(cursor) <= throughId && guard < 1000; guard += 1) {
    add(dayIdFromDate(cursor))
    cursor = addDays(cursor, 7)
  }
  for (const dayId of enteredDays(projectId).days) add(dayId)

  return [...files.values()].sort((left, right) => right.id.localeCompare(left.id))
}

export function getWeeklyValuationFile(projectId, weekId) {
  if (typeof window === "undefined" || !projectId) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(weekId || ""))) return null
  const file = weekFileForDay(weekId, getValuationStartDate(projectId))
  return file?.id === weekId ? file : null
}

function activityKey(row) {
  const itemId = String(row?.boqItemId ?? "").trim()
  if (itemId) return `id:${itemId}`
  const bill = boqBillKey(row?.billNo)
  const description = normalizeBoqDescription(row?.activityDescription)
  return bill ? `bill:${bill}|${description}` : description
}

function enteredProduction(row) {
  const raw = String(row?.production ?? "").trim()
  const resolved = Number(row?.resolvedProduction)
  if (raw) return Number.isFinite(resolved) ? resolved : parseAmount(raw)
  return Number.isFinite(resolved) && resolved !== 0 ? resolved : null
}

function dailyActivities(projectId, dayId, slotIds) {
  const rows = (slotIds ?? []).flatMap((slotId) =>
    getMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  )
  const totals = new Set(
    rows.filter((row) => row.isGroupTotal && row.resourceGroupId).map((row) => row.resourceGroupId)
  )
  const activities = []
  for (const raw of rows) {
    if (!raw.isGroupTotal && raw.resourceGroupId && totals.has(raw.resourceGroupId)) continue
    if (!String(raw.activityDescription ?? "").trim()) continue
    const production = enteredProduction(raw)
    const actualCost = parseAmount(raw.actualCost) ?? parseAmount(raw.totalCost) ?? 0
    if (production == null && actualCost === 0) continue
    activities.push({ ...overlayCanonicalActivity(projectId, raw), production: production ?? 0, actualCost })
  }
  if (activities.length > 0) return activities
  return getProductionMarginRowsForDay(projectId, dayId)
    .filter((row) => (Number(row.production) || 0) !== 0 || (Number(row.actualCost) || 0) !== 0)
    .map((row) => overlayCanonicalActivity(projectId, row))
}

function compareBills(left, right) {
  const a = boqBillKey(left.billNo)
  const b = boqBillKey(right.billNo)
  if (a && b && a !== b) return a.localeCompare(b, undefined, { numeric: true })
  if (a && !b) return -1
  if (!a && b) return 1
  return left.activityDescription.localeCompare(right.activityDescription)
}

/** Shared lookups so several weeks can be built in one pass. */
export function createWeeklyValuationContext(projectId) {
  return {
    projectId,
    mode: readRateBuildUpMode(projectId),
    ...enteredDays(projectId),
    rates: new Map(),
  }
}

function ratesFor(context, key, group) {
  if (context.rates.has(key)) return context.rates.get(key)
  const { projectId } = context
  const boq =
    findBoqItemForBill(projectId, group.billNo, group.activityDescription) ||
    findBoqItemForDescription(projectId, group.activityDescription, group)
  const rates = getRateBuildUpRates(projectId, group.activityDescription, boq || group)
  const result = { boq, rates }
  context.rates.set(key, result)
  return result
}

/**
 * One line per activity entered in daily valuations during the week.
 * Production and actual cost add up across the week.
 * Bill, allowable, and direct costs are the rate build-up rate × the week's production.
 */
export function getWeeklyValuationRows(projectId, weekId, context = null) {
  if (typeof window === "undefined" || !projectId) return []
  return withRateBuildUpLookupCache(() => buildWeeklyValuationRows(projectId, weekId, context))
}

function buildWeeklyValuationRows(projectId, weekId, context) {
  const ctx = context || createWeeklyValuationContext(projectId)
  const label = getWeeklyValuationFile(projectId, weekId)?.label || weekId
  const groups = new Map()

  for (const dayId of getWeekDayIds(weekId)) {
    if (!ctx.days.has(dayId)) continue
    for (const row of dailyActivities(projectId, dayId, ctx.slots.get(dayId))) {
      const description = String(row.activityDescription ?? "").trim()
      const key = activityKey(row)
      if (!description || !key) continue
      const group = groups.get(key) || {
        activityDescription: description,
        unit: "",
        billNo: "",
        boqId: "",
        boqItemId: "",
        production: 0,
        actualCost: 0,
      }
      group.unit ||= String(row.unit ?? "").trim()
      group.billNo ||= String(row.billNo ?? "").trim()
      group.boqId ||= String(row.boqId ?? "").trim()
      group.boqItemId ||= String(row.boqItemId ?? "").trim()
      group.production += Number(row.production) || 0
      group.actualCost += Number(row.actualCost) || 0
      groups.set(key, group)
    }
  }

  return [...groups]
    .map(([key, group]) => {
      const { boq, rates } = ratesFor(ctx, key, group)
      const margin = buildProductionMargin({
        production: group.production,
        billRate: rates?.billRate ?? null,
        allowableRate: rates?.allowableRate ?? null,
        actualCost: group.actualCost,
        mode: ctx.mode,
      })
      const directRate = parseAmount(rates?.actualRate)
      return {
        id: `${weekId}-${key}`,
        dayId: weekId,
        date: label,
        activityDescription: group.activityDescription,
        unit: group.unit || String(boq?.unit ?? "").trim(),
        billNo: group.billNo || String(boq?.itemNo ?? "").trim(),
        boqId: group.boqId || boq?.boqId || "",
        boqItemId: group.boqItemId || boq?.boqItemId || boq?.id || "",
        ...margin,
        directRate,
        directCost: directRate == null ? null : roundMaterialAmount(margin.production * directRate),
      }
    })
    .sort(compareBills)
}

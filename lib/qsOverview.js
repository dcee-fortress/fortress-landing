import {
  getRateBuildUpRates,
  indexDisplayedBuildUpActualRates,
  lookupDisplayedBuildUpActualRate,
  readRateBuildUpMode,
} from "@/lib/actualCostAnalysis"
import { findBoqItemForDescription, getProjectBoqs, normalizeBoqDescription } from "@/lib/boqData"
import { readCumulativeValuationRows } from "@/lib/cumulativeValuation"
import { getProductionMarginRowsForDay } from "@/lib/dailyProductionCosting"
import {
  buildProductionMargin,
  calculateValuationLineCost,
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
  readRawMaterialScheduleRows,
  rowHasValuationEntryData,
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
  { key: "actualRate", label: "Actual rate", align: "right", numeric: true },
  { key: "actualCost", label: "Actual cost", align: "right", numeric: true },
  { key: "margin", label: "Margin", align: "right", numeric: true },
  { key: "marginPercent", label: "Margin %", align: "right", numeric: true },
]

const QS_ALLOWABLE_COLUMN_KEYS = new Set(["allowableRate", "allowableCost"])

export function qsOverviewColumnsForMode(mode) {
  if (mode === "sub") return QS_OVERVIEW_COLUMNS
  return QS_OVERVIEW_COLUMNS.filter((column) => !QS_ALLOWABLE_COLUMN_KEYS.has(column.key))
}

/** Project-to-date margin dashboards only include valuations from this day onward. */
export const QS_MARGIN_PROJECT_TO_DATE_START_DAY_ID = VALUATIONS_START_DAY_ID

export const QS_OVERVIEW_PERIODS = [
  {
    period: "daily",
    label: "Daily",
    description: "QS overview for each daily valuations entry",
    icon: "clock",
  },
  {
    period: "weekly",
    label: "Weekly",
    description: "Rolled weekly QS overview from valuations entry",
    icon: "calendar-range",
  },
  {
    period: "monthly",
    label: "Monthly",
    description: "Rolled monthly QS overview from valuations entry",
    icon: "calendar-days",
  },
  {
    period: "project-to-date",
    label: "Project to date",
    description: "Bill cost, production, allowable cost, and actual cost added up from each day's valuations",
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
    ...margin,
  }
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
  for (const row of rows) {
    const description = String(row?.activityDescription || "").trim()
    if (!description) continue
    const grouped = rows.some(
      (other) => other.isGroupTotal && other.resourceGroupId && other.resourceGroupId === row.resourceGroupId
    )
    // Plant and material lines roll into the Total row. The quantity lives on that Total.
    if (grouped && !row.isGroupTotal) continue
    const produced = valuationProduction(row)
    if (!row.isGroupTotal && !valuationRowHasResourceCost(row) && produced == null) continue
    const key = normalizeBoqDescription(description) || description.toLowerCase()
    const current = groups.get(key) || {
      description,
      unit: String(row.unit || "").trim(),
      production: null,
      actualCost: 0,
      billCost: null,
      allowableCost: null,
    }
    if (!current.unit && row.unit) current.unit = String(row.unit).trim()
    if (produced != null) {
      current.production = (current.production ?? 0) + produced
    }
    // Actual cost is the valuations Total cost. Resource lines do not carry it.
    const enteredCost = numberOrNull(row.actualCost) ?? numberOrNull(row.totalCost) ?? 0
    current.actualCost += enteredCost
    if (row.billCost != null && row.billCost !== "") {
      current.billCost = (current.billCost ?? 0) + (Number(row.billCost) || 0)
    }
    if (row.allowableCost != null && row.allowableCost !== "") {
      current.allowableCost = (current.allowableCost ?? 0) + (Number(row.allowableCost) || 0)
    }
    groups.set(key, current)
  }

  return [...groups.values()].map((group) => {
    const rates = getRateBuildUpRates(projectId, group.description)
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
      id: `${dayId}-${normalizeBoqDescription(group.description)}`,
      dayId,
      date: formatMaterialScheduleDate(dayId),
      activityDescription: group.description,
      unit: group.unit,
      fromValuationResources: true,
      ...margin,
    }
  })
}

/** All QS overview lines for one day. Resource totals from valuations entry win. */
export function getQsOverviewRowsForDay(projectId, dayId) {
  if (!projectId || !dayId || typeof window === "undefined") return []

  const slots = getMaterialScheduleSlotIdsForDay(projectId, dayId)
  const scheduleRows = slots.flatMap((slotId) =>
    getMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  )
  const resourceRows = buildResourceMarginRows(projectId, dayId, scheduleRows)
  const covered = new Set(
    resourceRows.map((row) => normalizeBoqDescription(row.activityDescription))
  )
  const legacy = scheduleRows
    .map((row) => buildRowFromValuation(projectId, dayId, row))
    .filter((row) => {
      if (!row || covered.has(normalizeBoqDescription(row.activityDescription))) return false
      return (
        (Number(row.production) || 0) !== 0 ||
        (Number(row.actualCost) || 0) !== 0 ||
        row.billCost != null ||
        row.allowableCost != null
      )
    })
  const valuationRows = [...resourceRows, ...legacy]
  if (valuationRows.length > 0) return valuationRows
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
  for (const row of getQsOverviewRowsForDayIds(projectId, dayIds)) {
    const description = String(row.activityDescription || "").trim()
    const key = normalizeBoqDescription(description)
    if (!key) continue
    const current = groups.get(key) || {
      description,
      unit: "",
      production: 0,
      actualCost: 0,
      billCost: null,
      allowableCost: null,
    }
    if (!current.unit && row.unit) current.unit = String(row.unit).trim()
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
      const rates = getRateBuildUpRates(projectId, group.description)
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
        id: `${dateLabel}-${normalizeBoqDescription(group.description)}`,
        dayId: dateLabel,
        date: dateLabel,
        activityDescription: group.description,
        unit: group.unit,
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

  for (const row of list) {
    production += Number(row.production) || 0
    allowableCost += Number(row.allowableCost) || 0
    billCost += Number(row.billCost) || 0
    actualCost += Number(row.actualCost) || 0
  }

  const base = mode === "sub" ? allowableCost : billCost
  const margin = roundMaterialAmount(base - actualCost) ?? 0
  const marginPercent =
    base !== 0 ? roundMaterialAmount(((base - actualCost) / base) * 100) : null

  return {
    production: roundMaterialAmount(production) ?? 0,
    allowableCost: roundMaterialAmount(allowableCost) ?? 0,
    billCost: roundMaterialAmount(billCost) ?? 0,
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
  const shorter = left.length <= right.length ? left : right
  const longer = shorter === left ? right : left
  return shorter.length >= 24 && longer.startsWith(shorter)
}

function boqItemForCumulativeLine(projectId, row) {
  const bill = cumulativeBillKey(row?.billNo)
  if (!bill) return null
  const items = getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])
  return (
    items.find(
      (item) =>
        cumulativeBillKey(item.itemNo) === bill &&
        cumulativeDescriptionsMatch(item.itemName, row.description)
    ) ?? null
  )
}

function valuationLineActualCost(row) {
  const computed = calculateValuationLineCost(row).totalCost
  if (computed != null) return computed
  return numberOrNull(row?.actualCost) ?? numberOrNull(row?.totalCost) ?? 0
}

/**
 * Saved daily valuations only. An unedited carry-forward copy is not a new entry,
 * so it must not change the opening project-to-date cost.
 */
function savedDailyValuationAdditions(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const additions = []
  for (const dayId of getMaterialScheduleDayIds(projectId)) {
    for (const slotId of getMaterialScheduleSlotIdsForDay(projectId, dayId)) {
      const rows = readRawMaterialScheduleRows(
        projectId,
        dayId,
        slotId,
        ACTUAL_COST_SCHEDULE_TYPE
      ).filter((row) => rowHasValuationEntryData(row) || row?.isGroupTotal)
      const buckets = new Map()
      for (const row of rows) {
        const description = String(row?.activityDescription || "").trim()
        if (!description || /^grand total$/i.test(description)) continue
        const key = `${cumulativeBillKey(row.billNo)}|${normalizeBoqDescription(description)}`
        const bucket = buckets.get(key) || {
          description,
          billNo: String(row.billNo || "").trim(),
          production: 0,
          resourceCost: 0,
          ownCost: 0,
          sawResource: false,
        }
        const grouped =
          row.resourceGroupId &&
          rows.some(
            (other) =>
              other.isGroupTotal &&
              other.resourceGroupId &&
              other.resourceGroupId === row.resourceGroupId
          )
        const cost = valuationLineActualCost(row)
        if (grouped && !row.isGroupTotal) {
          bucket.sawResource = true
          if (cost) bucket.resourceCost += cost
        } else {
          const produced = valuationProduction(row)
          if (produced != null) bucket.production += produced
          if (!grouped && cost) bucket.ownCost += cost
        }
        buckets.set(key, bucket)
      }
      for (const bucket of buckets.values()) {
        const actualCost = bucket.sawResource ? bucket.resourceCost : bucket.ownCost
        if (!bucket.production && !actualCost) continue
        additions.push({
          description: bucket.description,
          billNo: bucket.billNo,
          production: bucket.production,
          actualCost,
        })
      }
    }
  }
  return additions
}

function assignDailyAdditions(sourceRows, additions) {
  const assigned = (sourceRows ?? []).map(() => ({ production: 0, actualCost: 0, hasEntry: false }))
  for (const item of additions) {
    const itemBill = cumulativeBillKey(item.billNo)
    let candidates = []
    ;(sourceRows ?? []).forEach((source, index) => {
      if (!cumulativeDescriptionsMatch(item.description, source?.description)) return
      const bill = cumulativeBillKey(source?.billNo)
      if (bill && itemBill && bill !== itemBill) return
      candidates.push({ index, source })
    })
    if (itemBill) {
      const billed = candidates.filter(
        (candidate) => cumulativeBillKey(candidate.source?.billNo) === itemBill
      )
      if (billed.length) candidates = billed
    }
    const exact = candidates.filter(
      (candidate) =>
        normalizeBoqDescription(candidate.source?.description) ===
        normalizeBoqDescription(item.description)
    )
    if (exact.length) candidates = exact
    // The same wording can sit on more than one bill. A daily row with no bill
    // number is added once, onto the line that already has a quantity.
    if (candidates.length > 1) {
      const inProgress = candidates.filter(
        (candidate) => numberOrNull(candidate.source?.production) != null
      )
      candidates = inProgress.length ? [inProgress[0]] : [candidates[0]]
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

/**
 * Chadcombe opening balance: production is the cumulative quantity, and the actual
 * rate is the rate build-up actual rate. Bill and allowable costs use that build-up.
 * A later saved daily valuation adds its cost and production. Actual rate then
 * becomes actual cost ÷ production. The Excel sheet rate is not used.
 * Another project has no sheet, so its project-to-date table stays a sum of daily entries.
 */
function buildCumulativeProjectToDateRows(projectId, sourceRows) {
  const mode = readRateBuildUpMode(projectId)
  const dateLabel = "Project to date"
  const additions = savedDailyValuationAdditions(projectId)
  const assigned = assignDailyAdditions(sourceRows, additions)
  const buildUpRates = indexDisplayedBuildUpActualRates(projectId)
  return (sourceRows ?? [])
    .map((source, index) => {
      const description = String(source?.description ?? "").trim()
      if (!description) return null
      const openingProduction = numberOrNull(source?.production)
      const boq = boqItemForCumulativeLine(projectId, source)
      const rates = getRateBuildUpRates(projectId, description, {
        ...(boq || {}),
        itemNo: source?.billNo || boq?.itemNo,
        billNo: source?.billNo || boq?.itemNo,
        itemName: boq?.itemName || description,
      })
      const pricedRate =
        typeof rates?.actualRate === "number" && rates.actualRate > 0 ? rates.actualRate : null
      // The rate build-up column wins. A second filled line supplies the rate when this bill's own line is blank.
      const buildUpRate =
        lookupDisplayedBuildUpActualRate(buildUpRates, description, source?.billNo) ?? pricedRate
      const added = assigned[index] || { production: 0, actualCost: 0, hasEntry: false }
      const production =
        openingProduction == null && !added.hasEntry
          ? null
          : (openingProduction ?? 0) + added.production
      // Opening actual cost uses the rate build-up actual rate. A saved daily cost is added on top.
      const openingCost =
        production != null && buildUpRate != null ? roundMaterialAmount(production * buildUpRate) : null
      const dailyCost = added.actualCost > 0 ? added.actualCost : 0
      const actualCost =
        openingCost == null && !dailyCost ? null : (openingCost ?? 0) + dailyCost
      const margin = buildProductionMargin({
        production: production ?? 0,
        billRate: rates?.billRate ?? null,
        allowableRate: rates?.allowableRate ?? null,
        actualCost: actualCost ?? 0,
        // Show the rate build-up actual rate as it is. After a daily cost is saved,
        // the rate becomes the new actual cost divided by production.
        sheetActualRate: dailyCost ? null : buildUpRate,
        mode,
      })
      if (buildUpRate == null && !dailyCost) margin.actualRate = null
      if (production == null) {
        margin.production = null
        margin.billCost = null
        margin.allowableCost = null
        margin.actualCost = null
        margin.margin = null
        margin.marginPercent = null
      } else if (actualCost == null) {
        margin.actualCost = null
        margin.margin = null
        margin.marginPercent = null
      }
      return {
        id: `${dateLabel}-${cumulativeBillKey(source.billNo)}-${normalizeBoqDescription(description)}`,
        dayId: dateLabel,
        date: dateLabel,
        activityDescription: description,
        unit: String(source.unit || boq?.unit || "").trim(),
        billNo: String(source.billNo ?? "").trim(),
        fromCumulative: true,
        ...margin,
      }
    })
    .filter(Boolean)
}

export function getQsOverviewRowsForPeriod(projectId, period, fileId) {
  if (period === "daily") return getQsOverviewRowsForDay(projectId, fileId)
  if (period === "weekly") {
    return aggregateActivitiesForPeriod(
      projectId,
      getDayIdsInWeek(projectId, fileId),
      periodDateLabel(projectId, period, fileId)
    )
  }
  if (period === "monthly") {
    return aggregateActivitiesForPeriod(
      projectId,
      getDayIdsInMonth(projectId, fileId),
      periodDateLabel(projectId, period, fileId)
    )
  }
  if (period === "project-to-date") {
    const cumulative = readCumulativeValuationRows(projectId)
    if (cumulative.length > 0) {
      if (typeof window === "undefined") return []
      return buildCumulativeProjectToDateRows(projectId, cumulative)
    }
    // Same days as the project-to-date valuations entry, from the project start.
    return aggregateActivitiesForPeriod(
      projectId,
      getDailyFiles(projectId).map((file) => file.id),
      periodDateLabel(projectId, period, fileId)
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
    key === "margin" ||
    key === "plannedMargin" ||
    key === "actualMargin"
  ) {
    return formatMaterialCurrencyAmount(value)
  }
  if (key === "actualRate" && value === "N/A") return "N/A"
  if (key === "allowableRate" || key === "billRate" || key === "actualRate") {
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
  const columns = qsOverviewColumnsForMode(mode)
  const rows = getQsOverviewRowsForPeriod(projectId, period, fileId)
  const totals = summarizeQsOverviewRows(rows, mode)
  if (!rows.length) {
    return `
      <p><strong>${escapeHtml(label)}</strong></p>
      <p>No valuation entries for this period.</p>
      <p>These figures roll from the valuations entry and update automatically after Save.</p>`
  }

  const totalKeys = new Set(["production", "allowableCost", "billCost", "actualCost", "margin", "marginPercent"])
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
  const footer = columns
    .map((column, index) => {
      if (index === 0) {
        return `<td colspan="3" style="border:1px solid #d4d4d8;padding:8px 10px;font-weight:600;">Totals</td>`
      }
      if (index < 3) return ""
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
    ? "Production starts as the Chadcombe cumulative quantity. The opening actual rate is the rate build-up actual rate, and opening actual cost is that rate × production. Bill cost = production × bill rate. Allowable cost = production × allowable rate. A saved daily valuation adds its cost and production, and the actual rate becomes actual cost ÷ production. This sheet applies to Chadcombe only."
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

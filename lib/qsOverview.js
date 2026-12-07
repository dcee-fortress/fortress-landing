import { getRateBuildUpRates } from "@/lib/actualCostAnalysis"
import { findBoqItemForDescription, normalizeBoqDescription } from "@/lib/boqData"
import { getProductionMarginRowsForDay } from "@/lib/dailyProductionCosting"
import { buildProductionMargin, marginPercentTone } from "@/lib/dailyProductionCostingMath.mjs"
import {
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  roundMaterialAmount,
} from "@/lib/plantCostCalculations"
import {
  ACTUAL_COST_SCHEDULE_TYPE,
  formatMaterialScheduleDate,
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
  { key: "actualRate", label: "Actual rate", align: "right", numeric: true },
  { key: "actualCost", label: "Actual cost", align: "right", numeric: true },
  { key: "margin", label: "Margin", align: "right", numeric: true },
  { key: "marginPercent", label: "Margin %", align: "right", numeric: true },
]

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
  const production = numberOrNull(row?.resolvedProduction ?? row?.production) ?? 0
  const built = getRateBuildUpRates(projectId, description, boq)

  const billRate = built?.billRate ?? numberOrNull(row?.billRate) ?? null
  const allowableRate = built?.allowableRate ?? numberOrNull(row?.allowableRate) ?? billRate
  const actualCost = numberOrNull(row?.actualCost) ?? numberOrNull(row?.totalCost)
  const margin = buildProductionMargin({
    production,
    billRate,
    allowableRate,
    actualCost,
    billCost: numberOrNull(row?.billCost),
    allowableCost: numberOrNull(row?.allowableCost),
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

/** One margin line per activity. Actual cost is the sum of that day's valuation line totals. */
function buildResourceMarginRows(projectId, dayId, rows) {
  const groups = new Map()
  for (const row of rows) {
    const description = String(row?.activityDescription || "").trim()
    if (!description) continue
    const grouped = rows.some(
      (other) => other.isGroupTotal && other.resourceGroupId && other.resourceGroupId === row.resourceGroupId
    )
    if (grouped && !row.isGroupTotal) continue
    if (!row.isGroupTotal && !valuationRowHasResourceCost(row)) continue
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
    if (String(row.production ?? "").trim() !== "") {
      current.production =
        (current.production ?? 0) + (Number(row.resolvedProduction ?? row.production) || 0)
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

export function summarizeQsOverviewRows(rows) {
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

  const margin = roundMaterialAmount(billCost - actualCost) ?? 0
  const marginPercent =
    billCost !== 0 ? roundMaterialAmount(((billCost - actualCost) / billCost) * 100) : null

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
  const rows = getQsOverviewRowsForPeriod(projectId, period, fileId)
  const totals = summarizeQsOverviewRows(rows)
  if (!rows.length) {
    return `
      <p><strong>${escapeHtml(label)}</strong></p>
      <p>No valuation entries for this period.</p>
      <p>These figures roll from the valuations entry and update automatically after Save.</p>`
  }

  const body = rows
    .map((row) => {
      const marginStyle = marginPercentStyle(row.marginPercent)
      const cell = "border:1px solid #d4d4d8;padding:8px 10px;"
      const right = `${cell}text-align:right;`
      return `<tr>
        <td style="${cell}">${escapeHtml(row.date)}</td>
        <td style="${cell}">${escapeHtml(row.activityDescription)}</td>
        <td style="${cell}">${escapeHtml(row.unit || "—")}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("production", row.production))}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("allowableRate", row.allowableRate))}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("allowableCost", row.allowableCost))}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("billRate", row.billRate))}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("billCost", row.billCost))}</td>
        <td style="${right}${row.actualRate === "N/A" ? "color:#dc2626;font-weight:700;" : ""}">${escapeHtml(formatQsOverviewCell("actualRate", row.actualRate))}</td>
        <td style="${right}">${escapeHtml(formatQsOverviewCell("actualCost", row.actualCost))}</td>
        <td style="${right}${marginStyle}">${escapeHtml(formatQsOverviewCell("margin", row.margin))}</td>
        <td style="${right}${marginStyle}">${escapeHtml(formatQsOverviewCell("marginPercent", row.marginPercent))}</td>
      </tr>`
    })
    .join("")

  const footerMarginStyle = marginPercentStyle(totals.marginPercent)

  return `
    <p><strong>${escapeHtml(label)}</strong></p>
    <table style="width:100%;min-width:1100px;border-collapse:collapse;margin:12px 0;">
      <thead>
        <tr>
          ${QS_OVERVIEW_COLUMNS.map(
            (col) =>
              `<th style="border:1px solid #d4d4d8;padding:8px 10px;text-align:${col.align === "left" ? "left" : "right"};background:#f4f4f5;">${escapeHtml(col.label)}</th>`
          ).join("")}
        </tr>
      </thead>
      <tbody>${body}</tbody>
      <tfoot>
        <tr>
          <td colspan="3" style="border:1px solid #d4d4d8;padding:8px 10px;font-weight:600;">Totals</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;">${escapeHtml(formatQsOverviewCell("production", totals.production))}</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;"></td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;">${escapeHtml(formatQsOverviewCell("allowableCost", totals.allowableCost))}</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;"></td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;">${escapeHtml(formatQsOverviewCell("billCost", totals.billCost))}</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;"></td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;">${escapeHtml(formatQsOverviewCell("actualCost", totals.actualCost))}</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;${footerMarginStyle}">${escapeHtml(formatQsOverviewCell("margin", totals.margin))}</td>
          <td style="border:1px solid #d4d4d8;padding:8px 10px;text-align:right;font-weight:600;${footerMarginStyle}">${escapeHtml(formatQsOverviewCell("marginPercent", totals.marginPercent))}</td>
        </tr>
      </tfoot>
    </table>
    <p>On a daily margin table, production, bill cost, allowable cost, and actual cost are that day's valuations entry. Bill cost = that day's production × bill rate. Allowable cost = that day's production × allowable rate. Actual cost is that day's valuations total. On weekly, monthly, and project-to-date tables those daily figures are added from the project start. Project-to-date actual cost is the project-to-date valuations total. Actual rate = actual cost ÷ production. When production is 0 and cost is 0, the rate is 0. When production is 0 and cost is above 0, the rate is N/A. Margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100.</p>`
}

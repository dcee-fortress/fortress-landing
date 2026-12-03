import { getTodayDayId } from "@/lib/dailyFiles"
import { formatDayLabelFromId } from "@/lib/progressReportGenerator"
import {
  createMonthFile,
  getMonthIdForDay,
  getProjectStartDate,
  isMonthPeriodComplete,
  isWeekPeriodComplete,
} from "@/lib/periodFiles"
import {
  parsePlantCostAmount,
  roundMaterialAmount,
  roundMaterialUnitPrice,
} from "@/lib/plantCostCalculations"
import { groupBySimilarDescription } from "@/lib/similarDescriptions"
import { createLocalStorageCache } from "@/lib/storageCache"
import { createWeekFile, getWeekBoundsForDay, parseDayId, weekIdFromStart } from "@/lib/weeklyFiles"

export const MATERIAL_ANALYSIS_STORAGE_KEY = "grove-material-analysis"

const DAY_ID = /^\d{4}-\d{2}-\d{2}$/
const MANUAL_FILES_KEY = "__manualDailyFiles__"
const DELETED_DAYS_KEY = "__deletedDays__"
const EPOCH_KEY = "__epoch__"

const cache = createLocalStorageCache(MATERIAL_ANALYSIS_STORAGE_KEY, {})

export const MATERIAL_ANALYSIS_DASHBOARD_COLUMNS = [
  { key: "description", label: "Material description", align: "left", kind: "text" },
  { key: "plannedQuantity", label: "Material planned", align: "right", kind: "number" },
  { key: "plannedCost", label: "Material planned cost", align: "right", kind: "computed" },
  { key: "receivedQuantity", label: "Cumulative material received", align: "right", kind: "number" },
  { key: "receivedCost", label: "Material received cost", align: "right", kind: "computed" },
  { key: "balanceQuantity", label: "Balance of material left", align: "right", kind: "number" },
  { key: "balanceCost", label: "Balance of material left cost", align: "right", kind: "computed" },
  { key: "onSiteQuantity", label: "Material on site", align: "right", kind: "number" },
  { key: "onSiteCost", label: "Material on site cost", align: "right", kind: "computed" },
  { key: "usedQuantity", label: "Material used", align: "right", kind: "number" },
  { key: "usedCost", label: "Material used cost", align: "right", kind: "computed" },
  { key: "leftOnSiteQuantity", label: "Material left on site", align: "right", kind: "number" },
  { key: "leftOnSiteCost", label: "Material left on site cost", align: "right", kind: "computed" },
]

function dayKey(projectId, dayId) {
  return `${projectId}::${dayId}`
}

function qty(value) {
  const parsed = parsePlantCostAmount(value)
  return parsed === null ? 0 : roundMaterialAmount(parsed) ?? 0
}

function money(value) {
  const parsed = parsePlantCostAmount(value)
  return parsed === null ? 0 : roundMaterialUnitPrice(parsed) ?? 0
}

function newRowId() {
  return `ma-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function readStore() {
  const store = cache.read()
  return store && typeof store === "object" ? store : {}
}

function readIdList(store, key, projectId) {
  const bucket = store?.[key]
  if (!bucket || typeof bucket !== "object") return []
  const ids = bucket[projectId]
  return Array.isArray(ids) ? ids.filter((id) => DAY_ID.test(String(id))) : []
}

function writeProjectBucket(store, key, projectId, value) {
  return {
    ...store,
    [key]: {
      ...(store[key] && typeof store[key] === "object" ? store[key] : {}),
      [projectId]: value,
    },
  }
}

function writeManualDayIds(store, projectId, ids) {
  return writeProjectBucket(
    store,
    MANUAL_FILES_KEY,
    projectId,
    [...ids].filter((id) => DAY_ID.test(String(id))).sort((left, right) => right.localeCompare(left))
  )
}

export function createMaterialAnalysisRow() {
  return {
    id: newRowId(),
    description: "",
    supplier: "",
    plannedQty: "",
    unitPrice: "",
    receivedQty: "",
    usedQty: "",
  }
}

export function prepareMaterialAnalysisRow(row) {
  const plannedQty = row?.plannedQty ?? ""
  const unitPrice = row?.unitPrice ?? ""
  const receivedQty = row?.receivedQty ?? ""
  const usedQty = row?.usedQty ?? ""
  const price = money(unitPrice)
  const planned = qty(plannedQty)
  const received = qty(receivedQty)
  const used = qty(usedQty)
  const left = qty(received - used)
  return {
    id: row?.id || newRowId(),
    description: String(row?.description ?? ""),
    supplier: String(row?.supplier ?? ""),
    plannedQty,
    plannedQtyFormula: String(row?.plannedQtyFormula ?? ""),
    unitPrice,
    unitPriceFormula: String(row?.unitPriceFormula ?? ""),
    plannedCost: money(planned * price),
    receivedQty,
    receivedQtyFormula: String(row?.receivedQtyFormula ?? ""),
    receivedCost: money(received * price),
    usedQty,
    usedQtyFormula: String(row?.usedQtyFormula ?? ""),
    usedCost: money(used * price),
    leftQty: left,
    leftCost: money(left * price),
  }
}

function rowHasEntry(row) {
  return Boolean(
    String(row?.description || "").trim() ||
      String(row?.supplier || "").trim() ||
      qty(row?.plannedQty) ||
      qty(row?.receivedQty) ||
      qty(row?.usedQty) ||
      money(row?.unitPrice)
  )
}

function buildFile(dayId) {
  return {
    id: dayId,
    dayId,
    label: formatDayLabelFromId(dayId) || dayId,
    date: dayId,
    isToday: dayId === getTodayDayId(),
  }
}

export function getMaterialAnalysisDailyFiles(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const store = readStore()
  const deleted = new Set(readIdList(store, DELETED_DAYS_KEY, projectId))
  return readIdList(store, MANUAL_FILES_KEY, projectId)
    .filter((dayId) => !deleted.has(dayId))
    .map(buildFile)
}

export function getMaterialAnalysisDailyFile(projectId, dayId) {
  if (!projectId || !dayId) return null
  return getMaterialAnalysisDailyFiles(projectId).find((file) => file.id === dayId) ?? null
}

export async function createMaterialAnalysisDailyFileForToday(projectId) {
  if (typeof window === "undefined" || !projectId) {
    return { ok: false, message: "Missing project." }
  }
  const dayId = getTodayDayId()
  let store = { ...readStore() }
  const deleted = new Set(readIdList(store, DELETED_DAYS_KEY, projectId))
  const manual = new Set(readIdList(store, MANUAL_FILES_KEY, projectId))
  if (manual.has(dayId) && !deleted.has(dayId)) {
    return { ok: true, dayId, alreadyExists: true, file: buildFile(dayId) }
  }
  deleted.delete(dayId)
  manual.add(dayId)
  store = writeManualDayIds(store, projectId, manual)
  store = writeProjectBucket(store, DELETED_DAYS_KEY, projectId, [...deleted].sort())
  store = writeProjectBucket(store, EPOCH_KEY, projectId, Date.now())
  await cache.write(store)
  return { ok: true, dayId, alreadyExists: false, file: buildFile(dayId) }
}

export async function deleteMaterialAnalysisDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) {
    return { ok: false, message: "Missing project or day." }
  }
  let store = { ...readStore() }
  const deleted = new Set(readIdList(store, DELETED_DAYS_KEY, projectId))
  const manual = new Set(readIdList(store, MANUAL_FILES_KEY, projectId))
  delete store[dayKey(projectId, dayId)]
  manual.delete(dayId)
  deleted.add(dayId)
  store = writeManualDayIds(store, projectId, manual)
  store = writeProjectBucket(store, DELETED_DAYS_KEY, projectId, [...deleted].sort())
  store = writeProjectBucket(store, EPOCH_KEY, projectId, Date.now())
  await cache.write(store)
  return { ok: true }
}

function readRawRows(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return []
  const raw = readStore()[dayKey(projectId, dayId)]
  return Array.isArray(raw) ? raw : []
}

export function getMaterialAnalysisEntryRows(projectId, dayId) {
  const rows = readRawRows(projectId, dayId).map(prepareMaterialAnalysisRow)
  return rows.length > 0 ? rows : [createMaterialAnalysisRow()]
}

export function saveMaterialAnalysisEntryRows(projectId, dayId, rows) {
  if (typeof window === "undefined" || !projectId || !dayId) return Promise.resolve()
  let store = { ...readStore() }
  const cleaned = (Array.isArray(rows) ? rows : []).map(prepareMaterialAnalysisRow)
  const key = dayKey(projectId, dayId)
  if (!cleaned.some(rowHasEntry)) delete store[key]
  else store[key] = cleaned
  const manual = new Set(readIdList(store, MANUAL_FILES_KEY, projectId))
  manual.add(dayId)
  store = writeManualDayIds(store, projectId, manual)
  store = writeProjectBucket(store, EPOCH_KEY, projectId, Date.now())
  return cache.write(store)
}

function savedRows(projectId, dayId) {
  return readRawRows(projectId, dayId).map(prepareMaterialAnalysisRow).filter(rowHasEntry)
}

export function materialAnalysisDayHasData(projectId, dayId) {
  return savedRows(projectId, dayId).length > 0
}

export function getMaterialAnalysisDataDayIds(projectId) {
  return getMaterialAnalysisDailyFiles(projectId)
    .map((file) => file.id)
    .filter((dayId) => materialAnalysisDayHasData(projectId, dayId))
    .sort((left, right) => left.localeCompare(right))
}

function add(current, amount, rounder) {
  return rounder(current + amount) ?? current
}

export function getMaterialAnalysisDashboardLines(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const source = []
  for (const dayId of dayIds || []) {
    for (const row of savedRows(projectId, dayId)) {
      const description = String(row.description || "").trim()
      if (!description) continue
      source.push({
        description,
        plannedQuantity: qty(row.plannedQty),
        plannedCost: money(row.plannedCost),
        receivedQuantity: qty(row.receivedQty),
        receivedCost: money(row.receivedCost),
        usedQuantity: qty(row.usedQty),
        usedCost: money(row.usedCost),
      })
    }
  }

  return groupBySimilarDescription(source, (line) => line.description)
    .map((group, index) => {
      const totals = group.items.reduce(
        (sum, line) => ({
          plannedQuantity: add(sum.plannedQuantity, line.plannedQuantity, roundMaterialAmount),
          plannedCost: add(sum.plannedCost, line.plannedCost, roundMaterialUnitPrice),
          receivedQuantity: add(sum.receivedQuantity, line.receivedQuantity, roundMaterialAmount),
          receivedCost: add(sum.receivedCost, line.receivedCost, roundMaterialUnitPrice),
          usedQuantity: add(sum.usedQuantity, line.usedQuantity, roundMaterialAmount),
          usedCost: add(sum.usedCost, line.usedCost, roundMaterialUnitPrice),
        }),
        {
          plannedQuantity: 0,
          plannedCost: 0,
          receivedQuantity: 0,
          receivedCost: 0,
          usedQuantity: 0,
          usedCost: 0,
        }
      )
      const balanceQuantity = qty(totals.plannedQuantity - totals.receivedQuantity)
      const balanceCost = money(totals.plannedCost - totals.receivedCost)
      const leftOnSiteQuantity = qty(totals.receivedQuantity - totals.usedQuantity)
      const leftOnSiteCost = money(totals.receivedCost - totals.usedCost)
      return {
        id: `analysis-${index}`,
        description: group.description,
        ...totals,
        balanceQuantity,
        balanceCost,
        onSiteQuantity: totals.receivedQuantity,
        onSiteCost: totals.receivedCost,
        leftOnSiteQuantity,
        leftOnSiteCost,
      }
    })
    .filter(
      (row) =>
        row.plannedQuantity ||
        row.receivedQuantity ||
        row.usedQuantity ||
        row.plannedCost ||
        row.receivedCost ||
        row.usedCost
    )
    .sort((left, right) => left.description.localeCompare(right.description))
}

export function getMaterialAnalysisRows(projectId) {
  return getMaterialAnalysisDashboardLines(projectId, getMaterialAnalysisDataDayIds(projectId))
}

function weekMeta(projectId, dayId) {
  const bounds = getWeekBoundsForDay(parseDayId(dayId), getProjectStartDate(projectId))
  if (!bounds) {
    return { id: dayId, label: formatDayLabelFromId(dayId) || dayId }
  }
  const id = weekIdFromStart(bounds.weekStart)
  const file = createWeekFile({
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    weekNumber: bounds.weekNumber,
    inProgress: !isWeekPeriodComplete(id),
  })
  return { id: file.id, label: file.label }
}

function monthMeta(dayId) {
  const monthId = getMonthIdForDay(dayId)
  const [year, month] = monthId.split("-").map(Number)
  const file = createMonthFile(year, month, !isMonthPeriodComplete(monthId))
  return { id: file.id, label: file.label }
}

/** Weeks or months that have a daily material analysis entry. */
export function listMaterialAnalysisPeriods(projectId, mode) {
  const groups = new Map()
  for (const dayId of getMaterialAnalysisDataDayIds(projectId)) {
    const meta = mode === "monthly" ? monthMeta(dayId) : weekMeta(projectId, dayId)
    const group = groups.get(meta.id) || { id: meta.id, label: meta.label, dayIds: [] }
    group.dayIds.push(dayId)
    groups.set(meta.id, group)
  }
  return [...groups.values()].sort((left, right) => right.id.localeCompare(left.id))
}

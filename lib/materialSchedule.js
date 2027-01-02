import { getGroveItem, removeGroveItem } from "@/lib/groveClientStore"
import { SITE_ACTIVITIES } from "@/lib/activities"
import { rememberMaterialScheduleDescriptions } from "@/lib/boqDescriptionMemory"
import { canonicalActivityDescription } from "@/lib/boqCanonicalDescription"
import { findBoqItemForBill, findBoqItemForDescription, listBoqItemsMatchingDescription } from "@/lib/boqData"
import { preferHeadedDescription } from "@/lib/boqSubItemDescriptions"
import {
  buildUpResourceLineKey,
  getRateBuildUpRates,
  listBoqAnalysisItems,
  readRateBuildUpMode,
} from "@/lib/actualCostAnalysis"
import {
  ACTUAL_COST_ON_SITE_LABEL,
} from "@/lib/earnedValueTable"
import { addDays, dayIdFromDate, parseDayId, VALUATIONS_START_DAY_ID } from "@/lib/dailyFiles"
import {
  buildResolvedNumericGrid,
  evaluateFormula,
  isFormula,
  resolveNumericField,
} from "@/lib/materialScheduleFormulas"
import {
  calculateDailyRate,
  calculateFuelCost,
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  parsePlantCostAmount,
  roundMaterialAmount,
} from "@/lib/plantCostCalculations"
import { buildProductionMargin, calculateValuationLineCost, rateFromCostAndProduction } from "@/lib/dailyProductionCostingMath.mjs"
import {
  listBuildUpMaterialQuantities,
  listRateBuildUpResourceLines,
  materialsUsedForProduction,
} from "@/lib/dailyProductionCosting"
import { descriptionsMatch } from "@/lib/similarDescriptions"
import { createLocalStorageCache } from "@/lib/storageCache"
import { markSharedStorageLocalWrite } from "@/lib/sharedStorageGuard"
import {
  defaultFuelAllocated,
  defaultLaborCost,
  overlayPricingOnResourceLine,
} from "@/lib/ratePresets"

export const MATERIAL_SCHEDULE_STORAGE_KEY = "grove-material-schedules"
export const MATERIAL_SCHEDULE_DRAFTS_STORAGE_KEY = "grove-material-schedule-drafts"

const materialScheduleStore = createLocalStorageCache(MATERIAL_SCHEDULE_STORAGE_KEY, {})
const materialScheduleDraftStore = createLocalStorageCache(MATERIAL_SCHEDULE_DRAFTS_STORAGE_KEY, {})

export const ACTUAL_COST_SCHEDULE_TYPE = "value-earned"

export const MATERIAL_SCHEDULE_TYPES = {
  [ACTUAL_COST_SCHEDULE_TYPE]: {
    label: ACTUAL_COST_ON_SITE_LABEL,
    shortLabel: ACTUAL_COST_ON_SITE_LABEL,
    field: "valueEarned",
  },
}

export const MATERIAL_SCHEDULE_COLUMNS = [
  { key: "date", label: "Date", align: "left", editable: true, columnLetter: "A" },
  {
    key: "activityDescription",
    label: "Activity description",
    align: "left",
    editable: true,
    columnLetter: "B",
  },
  { key: "details", label: "Details", align: "left", editable: true, columnLetter: "C" },
  { key: "plantName", label: "Plant name", align: "left", editable: true, columnLetter: "D" },
  {
    key: "fuelAllocated",
    label: "Fuel allocated",
    align: "right",
    editable: true,
    numeric: true,
    columnLetter: "E",
  },
  {
    key: "fuelPrice",
    label: "Fuel price",
    align: "right",
    editable: true,
    numeric: true,
    columnLetter: "F",
  },
  {
    key: "fuelCost",
    label: "Fuel cost",
    align: "right",
    editable: true,
    numeric: true,
    computed: true,
    columnLetter: "G",
  },
  {
    key: "plantHire",
    label: "Plant hire",
    align: "right",
    editable: true,
    numeric: true,
    columnLetter: "H",
  },
  {
    key: "laborCost",
    label: "Labor cost",
    align: "right",
    editable: true,
    numeric: true,
    columnLetter: "I",
  },
  {
    key: "totalCost",
    label: "Total cost",
    align: "right",
    editable: true,
    numeric: true,
    computed: true,
    columnLetter: "J",
  },
  { key: "unit", label: "Unit", align: "left", editable: false, columnLetter: "K" },
  {
    key: "production",
    label: "Production",
    align: "right",
    editable: true,
    numeric: true,
    columnLetter: "L",
  },
  {
    key: "rate",
    label: "Rate",
    align: "right",
    editable: true,
    numeric: true,
    computed: true,
    columnLetter: "M",
  },
]

export const SIMPLIFIED_VALUATION_START_DAY_ID = "2026-11-14"

const SIMPLIFIED_VALUATION_COLUMNS = [
  { key: "billNo", label: "Bill number", align: "left", editable: false },
  { key: "activityDescription", label: "Bill description", align: "left", editable: false },
  { key: "plantName", label: "Plant name", align: "left", editable: true },
  { key: "fuelAllocated", label: "Fuel allocated", align: "right", editable: true, numeric: true },
  { key: "fuelPrice", label: "Fuel price", align: "right", editable: false, numeric: true },
  { key: "fuelCost", label: "Fuel cost", align: "right", editable: false, numeric: true, computed: true },
  { key: "plantHire", label: "Plant hire", align: "right", editable: true, numeric: true },
  { key: "plantCost", label: "Plant cost", align: "right", editable: false, numeric: true, computed: true },
  { key: "laborCost", label: "Labor cost", align: "right", editable: true, numeric: true },
  { key: "materialDescription", label: "Material description", align: "left", editable: false },
  { key: "materialUnit", label: "Unit", align: "left", editable: false },
  { key: "materialQty", label: "Material qty", align: "right", editable: true, numeric: true },
  { key: "unitPrice", label: "Unit price", align: "right", editable: false, numeric: true },
  { key: "materialCost", label: "Material cost", align: "right", editable: false, numeric: true, computed: true },
  { key: "totalCost", label: "Total cost", align: "right", editable: false, numeric: true, computed: true },
  { key: "unit", label: "Unit", align: "left", editable: false },
  { key: "production", label: "Daily production", align: "right", editable: true, numeric: true },
  { key: "actualRate", label: "Actual rate", align: "right", editable: false, numeric: true, computed: true },
]

const MATERIAL_FORMULA_FIELDS = [
  "fuelAllocated",
  "fuelPrice",
  "fuelCost",
  "plantHire",
  "laborCost",
  "materialQty",
  "unitPrice",
  "totalCost",
  "production",
  "rate",
]

export function getMaterialFormulaFieldKey(columnKey) {
  return `${columnKey}Formula`
}

export function formatMaterialScheduleDate(dayId) {
  const date = dayId ? parseDayId(dayId) : new Date()
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
}

function emptyFormulaFields() {
  return Object.fromEntries(MATERIAL_FORMULA_FIELDS.map((key) => [getMaterialFormulaFieldKey(key), ""]))
}

export function isValidMaterialScheduleType(type) {
  return type in MATERIAL_SCHEDULE_TYPES
}

export function getMaterialScheduleHref(projectId, dayId, slotId, scheduleType) {
  return `/project/${projectId}/dashboard/daily-value/${dayId}/hourly/${slotId}/material-schedule/${scheduleType}`
}

export function getHourlyDashboardHref(projectId, dayId) {
  return `/project/${projectId}/dashboard/daily-value/${dayId}`
}

function readStore() {
  return materialScheduleStore.read()
}

function notifyValuationsChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("rodcroft-valuations-change"))
  }
}

function writeStore(store) {
  const pending = materialScheduleStore.write(store)
  markSharedStorageLocalWrite(MATERIAL_SCHEDULE_STORAGE_KEY)
  notifyValuationsChange()
  if (typeof window !== "undefined") {
    const notify = () => window.dispatchEvent(new Event("grove-shared-storage-change"))
    if (pending && typeof pending.then === "function") pending.then(notify, notify)
    else notify()
  }
  return pending
}

function readDraftStore() {
  return materialScheduleDraftStore.read()
}

function writeDraftStore(store) {
  materialScheduleDraftStore.write(store)
  markSharedStorageLocalWrite(MATERIAL_SCHEDULE_DRAFTS_STORAGE_KEY)
}

function serializeDraftRows(rows, dayId) {
  const defaultDate = formatMaterialScheduleDate(dayId)

  return dedupeRowsById(
    rows.map((row) =>
      serializeMaterialRow({
        ...row,
        date: rowBelongsToDay(row, dayId) ? row.date?.trim() || defaultDate : defaultDate,
      })
    )
  )
}

export function removeMaterialSchedulesBeforeDay(projectId, beforeDayId) {
  if (typeof window === "undefined" || !projectId || !beforeDayId) return false
  const prefix = `${projectId}::`
  const store = readStore()
  const drafts = readDraftStore()
  let changed = false

  for (const bucket of [store, drafts]) {
    for (const key of Object.keys(bucket ?? {})) {
      if (!key.startsWith(prefix)) continue
      const dayId = key.slice(prefix.length).split("::")[0]
      if (!isDayId(dayId) || dayId >= beforeDayId) continue
      delete bucket[key]
      changed = true
    }
  }

  if (!changed) return false
  writeStore(store)
  writeDraftStore(drafts)
  return true
}

export function removeMaterialSchedulesForProject(projectId) {
  const store = readStore()
  const draftStore = readDraftStore()
  const prefix = `${projectId}::`

  for (const key of Object.keys(store)) {
    if (key.startsWith(prefix)) {
      delete store[key]
    }
  }

  for (const key of Object.keys(draftStore)) {
    if (key.startsWith(prefix)) {
      delete draftStore[key]
    }
  }

  writeStore(store)
  writeDraftStore(draftStore)
}

export function invalidateMaterialScheduleCaches() {
  materialScheduleStore.invalidate()
  materialScheduleDraftStore.invalidate()
}

export function clearAllMaterialSchedules() {
  if (typeof window === "undefined") return
  removeGroveItem(MATERIAL_SCHEDULE_STORAGE_KEY)
  removeGroveItem(MATERIAL_SCHEDULE_DRAFTS_STORAGE_KEY)
  invalidateMaterialScheduleCaches()
}

export function purgeTargetCostMaterialSchedules() {
  if (typeof window === "undefined") return false

  const store = readStore()
  const draftStore = readDraftStore()
  let changed = false

  for (const key of Object.keys(store)) {
    if (key.endsWith("::target-earned-value")) {
      delete store[key]
      changed = true
    }
  }

  for (const key of Object.keys(draftStore)) {
    if (key.endsWith("::target-earned-value")) {
      delete draftStore[key]
      changed = true
    }
  }

  if (changed) {
    writeStore(store)
    writeDraftStore(draftStore)
  }

  return changed
}

function dedupeRowsById(rows) {
  const byId = new Map()

  for (const row of rows ?? []) {
    if (!row || typeof row !== "object") continue
    const id = typeof row.id === "string" && row.id ? row.id : `mat-anon-${byId.size}`
    byId.set(id, { ...row, id })
  }

  return [...byId.values()]
}

function scheduleKey(projectId, dayId, slotId, scheduleType) {
  return `${projectId}::${dayId}::${slotId}::${scheduleType}`
}

function isDayId(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))
}

export function usesSimplifiedValuationEntry(dayId) {
  return isDayId(dayId) && dayId >= SIMPLIFIED_VALUATION_START_DAY_ID
}

export function getMaterialScheduleColumns(dayId) {
  if (!usesSimplifiedValuationEntry(dayId)) return MATERIAL_SCHEDULE_COLUMNS
  return SIMPLIFIED_VALUATION_COLUMNS
}

function parseMaterialDateToDayId(dateStr) {
  const trimmed = String(dateStr ?? "").trim()
  if (!trimmed) return null

  const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (!match) return null

  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  if (!day || !month || !year) return null

  const parsed = new Date(year, month - 1, day)
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null
  }

  return dayIdFromDate(parsed)
}

function rowBelongsToDay(row, dayId) {
  const rowDayId = parseMaterialDateToDayId(row.date)
  if (!rowDayId) return true
  return rowDayId === dayId
}

function filterRowsForDay(rows, dayId) {
  return rows.filter((row) => rowBelongsToDay(migrateLegacyRow(row), dayId))
}

function parseScheduleStoreKey(key) {
  const parts = key.split("::")
  if (parts.length === 3) {
    return {
      projectId: parts[0],
      dayId: null,
      slotId: parts[1],
      scheduleType: parts[2],
      legacy: true,
    }
  }

  if (parts.length === 4 && isDayId(parts[1])) {
    return {
      projectId: parts[0],
      dayId: parts[1],
      slotId: parts[2],
      scheduleType: parts[3],
      legacy: false,
    }
  }

  return null
}

export function migrateLegacyMaterialScheduleKeys() {
  if (typeof window === "undefined") return false

  const store = readStore()
  let changed = false

  for (const key of Object.keys(store)) {
    const parsed = parseScheduleStoreKey(key)
    if (!parsed?.legacy) continue

    const rows = store[key]
    delete store[key]
    changed = true

    if (!Array.isArray(rows) || rows.length === 0) {
      continue
    }

    const rowsByDay = new Map()
    for (const row of rows.map(migrateLegacyRow)) {
      const rowDayId = parseMaterialDateToDayId(row.date)
      if (!rowDayId) continue

      const bucket = rowsByDay.get(rowDayId) ?? []
      bucket.push(row)
      rowsByDay.set(rowDayId, bucket)
    }

    for (const [rowDayId, dayRows] of rowsByDay) {
      const nextKey = scheduleKey(parsed.projectId, rowDayId, parsed.slotId, parsed.scheduleType)
      if (!store[nextKey]?.length) {
        store[nextKey] = dayRows.map(serializeMaterialRow)
      }
    }
  }

  if (changed) {
    writeStore(store)
  }

  return changed
}

export function scrubMisdatedMaterialScheduleRows() {
  if (typeof window === "undefined") return false

  const store = readStore()
  let changed = false

  for (const key of Object.keys(store)) {
    const parsed = parseScheduleStoreKey(key)
    if (!parsed || parsed.legacy || !parsed.dayId) continue

    const rows = store[key]
    if (!Array.isArray(rows) || rows.length === 0) continue

    const filtered = filterRowsForDay(rows, parsed.dayId)
    if (filtered.length === rows.length) continue

    changed = true
    if (filtered.length === 0) {
      delete store[key]
    } else {
      store[key] = filtered.map(serializeMaterialRow)
    }
  }

  if (changed) {
    writeStore(store)
  }

  return changed
}

function parseNumber(value) {
  const parsed = Number(String(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : 0
}

export function normalizeDescription(description) {
  return String(description ?? "").trim().toLowerCase()
}

function normalizeActivityDescription(row) {
  return (
    row.activityDescription?.trim() ||
    row.description?.trim() ||
    row.activityDone?.trim() ||
    ""
  )
}

function descriptionToId(description) {
  const normalized = String(description ?? "").trim()
  if (!normalized) return `activity-${Math.random().toString(36).slice(2, 9)}`
  return normalized.toLowerCase().replace(/\s+/g, "-")
}

function migrateFormulaFields(row) {
  const next = {
    ...emptyFormulaFields(),
    ...row,
  }

  for (const key of MATERIAL_FORMULA_FIELDS) {
    const formulaKey = getMaterialFormulaFieldKey(key)
    if (isFormula(row[key]) && !row[formulaKey]) {
      next[formulaKey] = String(row[key]).trim()
      const evaluated = evaluateFormula(row[key])
      next[key] = evaluated === null ? "" : String(evaluated)
    }
  }

  return next
}

function migrateLegacyRow(row) {
  const activityDescription = normalizeActivityDescription(row)
  const plantName = row.plantName?.trim() || row.materialEquipment?.trim() || ""

  if (row.date !== undefined && activityDescription) {
    return migrateFormulaFields({
      ...row,
      activityDescription,
      plantName,
      fuelAllocated: row.fuelAllocated ?? "",
      fuelPrice: row.fuelPrice ?? "",
      fuelCost: row.fuelCost ?? "",
      plantHire: row.plantHire ?? "",
      laborCost: row.laborCost ?? "",
      production: row.production ?? "",
      unit: row.unit ?? "",
      totalCost: row.totalCost ?? "",
      rate: row.rate ?? "",
    })
  }

  if (row.activityId) {
    const activity = SITE_ACTIVITIES.find(
      (item) => item.description.toLowerCase().replace(/\s+/g, "-") === row.activityId
    )
    if (activity) {
      const legacyTotal = parseNumber(row.totalCost ?? row.amount ?? 0)
      return migrateFormulaFields({
        ...row,
        date: row.date ?? "",
        activityDescription: activity.description,
        plantName: plantName || (row.material ?? ""),
        fuelAllocated: "",
        fuelPrice: "",
        fuelCost: "",
        plantHire: legacyTotal,
        laborCost: "",
        production: parseNumber(row.quantity),
        unit: row.unit ?? "",
        totalCost: "",
        rate: "",
      })
    }
  }

  const legacyTotal = parseNumber(row.totalCost ?? row.amount ?? 0)
  if (legacyTotal > 0 || activityDescription) {
    return migrateFormulaFields({
      ...row,
      date: row.date ?? "",
      activityDescription,
      plantName,
      fuelAllocated: row.fuelAllocated ?? "",
      fuelPrice: row.fuelPrice ?? "",
      fuelCost: row.fuelCost ?? "",
      plantHire: row.plantHire ?? (legacyTotal || ""),
      laborCost: row.laborCost ?? "",
      production: row.production ?? parseNumber(row.quantity),
      unit: row.unit ?? "",
      totalCost: row.totalCost ?? "",
      rate: row.rate ?? "",
    })
  }

  return migrateFormulaFields(row)
}

export function calculateMaterialTotalCost(fuelCost, plantHire, laborCost) {
  if (fuelCost === null && plantHire === null && laborCost === null) {
    return null
  }

  return (
    Math.round(((fuelCost ?? 0) + (plantHire ?? 0) + (laborCost ?? 0)) * 100) / 100
  )
}

export const DEFAULT_VALUATION_FUEL_PRICE = "1.96"

/** Carry-forward templates begin on Thursday 5 Nov 2026 (from Wednesday’s rows) and every day after. */
export const VALUATION_CARRY_FORWARD_START_DAY_ID = VALUATIONS_START_DAY_ID

export function createMaterialRow(activityDescription = "", dayId = null) {
  return {
    id: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: formatMaterialScheduleDate(dayId),
    activityDescription,
    details: "",
    plantName: "",
    fuelAllocated: "",
    fuelPrice: DEFAULT_VALUATION_FUEL_PRICE,
    fuelCost: "",
    plantHire: "",
    plantCost: "",
    laborCost: "",
    materialDescription: "",
    materialUnit: "",
    materialQty: "",
    unitPrice: "",
    materialCost: "",
    totalCost: "",
    unit: "",
    production: "",
    rate: "",
    resourceGroupId: "",
    ...emptyFormulaFields(),
  }
}

/** True when a row has cost/production entry values that should roll to dashboards. */
export function rowHasValuationEntryData(row) {
  const raw = migrateLegacyRow(row)

  for (const key of ["fuelAllocated", "fuelCost", "plantHire", "laborCost", "materialQty", "production", "rate"]) {
    if (String(raw[getMaterialFormulaFieldKey(key)] ?? "").trim()) return true
    if (String(raw[key] ?? "").trim() !== "") return true
  }

  return false
}

/** Any valuations-entry row that should copy onto the next day, including text-only rows. */
function rowHasTemplateContent(row) {
  const raw = migrateLegacyRow(row)
  if (String(raw.activityDescription ?? "").trim()) return true
  if (String(raw.details ?? "").trim()) return true
  if (String(raw.plantName ?? "").trim()) return true
  if (String(raw.unit ?? "").trim()) return true

  for (const key of ["fuelAllocated", "fuelCost", "plantHire", "laborCost", "totalCost", "production", "rate"]) {
    if (String(raw[getMaterialFormulaFieldKey(key)] ?? "").trim()) return true
    if (String(raw[key] ?? "").trim() !== "") return true
  }

  if (String(raw.fuelPriceFormula ?? "").trim()) return true
  const price = String(raw.fuelPrice ?? "").trim()
  return Boolean(price) && price !== DEFAULT_VALUATION_FUEL_PRICE
}

export function dayUsesValuationCarryForward(dayId) {
  return Boolean(dayId) && String(dayId) >= VALUATION_CARRY_FORWARD_START_DAY_ID
}

function previousCalendarDayId(dayId) {
  const date = parseDayId(dayId)
  if (Number.isNaN(date.getTime())) return null
  return dayIdFromDate(addDays(date, -1))
}

function nextCalendarDayId(dayId) {
  const date = parseDayId(dayId)
  if (Number.isNaN(date.getTime())) return null
  return dayIdFromDate(addDays(date, 1))
}

function valuationDayIsUserOwned(projectId, dayId, slotId, scheduleType) {
  if (readCarryMeta(projectId, dayId, slotId, scheduleType)?.edited) return true
  return rowsHaveTemplateContent(readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType))
}

function valuationRollHorizonDayId() {
  return nextCalendarDayId(dayIdFromDate(new Date()))
}

/**
 * Copy this exact entry onto each later day the user has not edited or saved.
 * Those copies stay in the entry draft. Dashboards keep reading the saved store.
 */
function rollSavedValuationForward(projectId, dayId, slotId, scheduleType, savedRows) {
  if (scheduleType !== ACTUAL_COST_SCHEDULE_TYPE || typeof window === "undefined") return
  const horizon = valuationRollHorizonDayId()
  const draftStore = { ...readDraftStore() }
  let sourceRows = savedRows
  let cursor = nextCalendarDayId(dayId)
  let changed = false

  for (let step = 0; cursor && cursor <= horizon && step < 90; step += 1) {
    if (!dayUsesValuationCarryForward(cursor)) break
    if (valuationDayIsUserOwned(projectId, cursor, slotId, scheduleType)) break

    const key = scheduleKey(projectId, cursor, slotId, scheduleType)
    const metaKey = carryMetaKey(projectId, cursor, slotId, scheduleType)
    const templateRows = reuseCarryRowIds(
      buildCarryForwardValuationRows(sourceRows, cursor),
      draftStore[key]
    )
    const sameContent =
      Array.isArray(draftStore[key]) &&
      draftStore[metaKey]?.edited === false &&
      valuationContentFingerprint(draftStore[key]) === valuationContentFingerprint(templateRows)

    if (!sameContent) {
      draftStore[key] = serializeDraftRows(templateRows, cursor)
      draftStore[metaKey] = { edited: false }
      changed = true
    }

    sourceRows = templateRows
    cursor = nextCalendarDayId(cursor)
  }

  if (changed) writeDraftStore(draftStore)
}

function listValuationSlotIds(projectId) {
  const ids = new Set()
  const prefix = `${projectId}::`

  for (const store of [readStore(), readDraftStore()]) {
    for (const key of Object.keys(store ?? {})) {
      if (!key.startsWith(prefix) || key.endsWith("::meta")) continue
      const parsed = parseScheduleStoreKey(key)
      if (parsed?.scheduleType !== ACTUAL_COST_SCHEDULE_TYPE || !parsed.slotId) continue
      ids.add(parsed.slotId)
    }
  }

  return [...ids]
}

let rollingUneditedValuations = false

/** Fill every unedited day through tomorrow from the last edited or saved entry. */
export function ensureUneditedValuationsRolled(projectId) {
  if (typeof window === "undefined" || !projectId || rollingUneditedValuations) return
  rollingUneditedValuations = true
  try {
    const horizon = valuationRollHorizonDayId()
    const slotIds = listValuationSlotIds(projectId)
    const start =
      previousCalendarDayId(VALUATION_CARRY_FORWARD_START_DAY_ID) ||
      VALUATION_CARRY_FORWARD_START_DAY_ID

    for (const slotId of slotIds) {
      let cursor = start
      for (let step = 0; cursor && cursor <= horizon && step < 120; step += 1) {
        if (valuationDayIsUserOwned(projectId, cursor, slotId, ACTUAL_COST_SCHEDULE_TYPE)) {
          rollSavedValuationForward(
            projectId,
            cursor,
            slotId,
            ACTUAL_COST_SCHEDULE_TYPE,
            latestValuationRows(projectId, cursor, slotId, ACTUAL_COST_SCHEDULE_TYPE)
          )
        }
        cursor = nextCalendarDayId(cursor)
      }
    }
  } finally {
    rollingUneditedValuations = false
  }
}

function rowsHaveTemplateContent(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) => rowHasTemplateContent(row))
}

function rowsHaveValuationDescriptions(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) =>
    String(row?.activityDescription ?? "").trim()
  )
}

function rowsHaveValuationEntryValues(rows) {
  return (Array.isArray(rows) ? rows : []).some((row) => rowHasValuationEntryData(row))
}

function valuationDescriptionFingerprint(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) =>
      String(row?.activityDescription ?? "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .sort()
    .join("|")
}

function carryMetaKey(projectId, dayId, slotId, scheduleType) {
  return `${scheduleKey(projectId, dayId, slotId, scheduleType)}::meta`
}

function readCarryMeta(projectId, dayId, slotId, scheduleType) {
  const meta = readDraftStore()?.[carryMetaKey(projectId, dayId, slotId, scheduleType)]
  return meta && typeof meta === "object" ? meta : null
}

function valuationContentFingerprint(rows) {
  const keys = [
    "activityDescription",
    "details",
    "plantName",
    "unit",
    "fuelAllocated",
    "fuelPrice",
    "fuelCost",
    "plantHire",
    "laborCost",
    "totalCost",
    "production",
    "rate",
  ]

  return (Array.isArray(rows) ? rows : [])
    .map(migrateLegacyRow)
    .filter(rowHasTemplateContent)
    .map((row) =>
      keys
        .map((key) => {
          const formula = String(row[getMaterialFormulaFieldKey(key)] ?? "").trim()
          return `${key}:${formula || String(row[key] ?? "").trim()}`
        })
        .join(",")
    )
    .join("|")
}

function hasSavedMaterialSchedule(projectId, dayId, slotId, scheduleType) {
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)
  return Array.isArray(readStore()?.[key])
}

function latestValuationRows(projectId, dayId, slotId, scheduleType) {
  const draftRows = readMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType)
  const meta = readCarryMeta(projectId, dayId, slotId, scheduleType)
  const rawRows = readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)

  if (draftRows !== null && meta?.edited) return collapseDuplicatedCarry(draftRows)

  if (hasSavedMaterialSchedule(projectId, dayId, slotId, scheduleType)) {
    if (
      draftRows !== null &&
      meta == null &&
      rowsHaveTemplateContent(draftRows) &&
      valuationContentFingerprint(draftRows) !== valuationContentFingerprint(rawRows)
    ) {
      return collapseDuplicatedCarry(draftRows)
    }
    return rawRows
  }

  if (draftRows !== null && meta == null && rowsHaveTemplateContent(draftRows)) {
    return collapseDuplicatedCarry(draftRows)
  }
  return rowsHaveTemplateContent(rawRows) ? rawRows : collapseDuplicatedCarry(draftRows ?? rawRows)
}

/**
 * Nearest earlier day whose valuations entry should be copied.
 * An edited day wins over an older saved day, so Friday follows Thursday's edits.
 */
function findPreviousValuationTemplateDayId(projectId, dayId, slotId, scheduleType) {
  let cursor = previousCalendarDayId(dayId)

  for (let step = 0; cursor && step < 120; step += 1) {
    const meta = readCarryMeta(projectId, cursor, slotId, scheduleType)
    const rawRows = readRawMaterialScheduleRows(projectId, cursor, slotId, scheduleType)

    if (meta?.edited) return cursor
    if (rowsHaveTemplateContent(rawRows)) return cursor

    // An unsaved copy is only a placeholder. Keep walking to the day that was edited or saved.
    cursor = previousCalendarDayId(cursor)
  }

  return null
}

function slotIdsWithValuationTemplate(projectId, dayId) {
  const prefix = `${projectId}::${dayId}::`
  const ids = new Set()

  for (const store of [readDraftStore(), readStore()]) {
    for (const [key, rows] of Object.entries(store ?? {})) {
      if (!key.startsWith(prefix) || key.endsWith("::meta")) continue
      const parsed = parseScheduleStoreKey(key)
      if (!parsed?.slotId || parsed.dayId !== dayId) continue
      if (!Array.isArray(rows) || !rows.some((row) => rowHasTemplateContent(row))) continue
      ids.add(parsed.slotId)
    }
  }

  return [...ids]
}

/** Slot ids from the nearest earlier day that has valuations entries. */
export function getPreviousValuationSlotIds(projectId, dayId) {
  if (!projectId || !dayId) return []
  let cursor = previousCalendarDayId(dayId)

  for (let step = 0; cursor && step < 120; step += 1) {
    const ids = slotIdsWithValuationTemplate(projectId, cursor)
    if (ids.length > 0) return ids
    cursor = previousCalendarDayId(cursor)
  }

  return []
}

function carriedFuelPrice(row) {
  const formula = String(row?.[getMaterialFormulaFieldKey("fuelPrice")] ?? "").trim()
  const price = String(row?.fuelPrice ?? "").trim()
  return {
    fuelPrice: price || (formula ? "" : DEFAULT_VALUATION_FUEL_PRICE),
    fuelPriceFormula: formula,
  }
}

function copyCarriedField(row, key) {
  const formulaKey = getMaterialFormulaFieldKey(key)
  return {
    [key]: String(row?.[key] ?? "").trim(),
    [formulaKey]: String(row?.[formulaKey] ?? "").trim(),
  }
}

function collapseDuplicatedCarry(rows) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length % 2 !== 0) return rows
  const half = rows.length / 2
  const label = (row) => String(row?.activityDescription ?? "").trim()
  const left = rows.slice(0, half)
  const right = rows.slice(half)
  if (!left.every((row, index) => label(row) === label(right[index]))) return rows
  return left
}

function reuseCarryRowIds(templateRows, existingRows) {
  return templateRows.map((row, index) => {
    const existingId = existingRows?.[index]?.id
    return existingId ? { ...row, id: existingId } : row
  })
}

/** Full previous-day valuations row → next-day template (new ids/date). */
export function buildCarryForwardValuationRows(sourceRows, dayId) {
  return (Array.isArray(sourceRows) ? sourceRows : [])
    .map(migrateLegacyRow)
    .filter((row) => rowHasTemplateContent(row))
    .map((row) => {
      const fuel = carriedFuelPrice(row)
      return {
        ...createMaterialRow("", dayId),
        activityDescription: String(row.activityDescription ?? "").trim(),
        details: String(row.details ?? "").trim(),
        plantName: String(row.plantName ?? "").trim(),
        unit: String(row.unit ?? "").trim(),
        ...copyCarriedField(row, "fuelAllocated"),
        fuelPrice: fuel.fuelPrice,
        fuelPriceFormula: fuel.fuelPriceFormula,
        ...copyCarriedField(row, "fuelCost"),
        ...copyCarriedField(row, "plantHire"),
        ...copyCarriedField(row, "laborCost"),
        ...copyCarriedField(row, "totalCost"),
        ...copyCarriedField(row, "production"),
        ...copyCarriedField(row, "rate"),
        resourceGroupId: String(row.resourceGroupId || ""),
        sourceRowId: String(row.sourceRowId || ""),
        isGroupTotal: Boolean(row.isGroupTotal),
        omittedSourceRowIds: Array.isArray(row.omittedSourceRowIds) ? row.omittedSourceRowIds : [],
        omittedSignatures: Array.isArray(row.omittedSignatures) ? row.omittedSignatures : [],
        materialDescription: String(row.materialDescription || "").trim(),
        materialUnit: String(row.materialUnit || "").trim(),
        unitPrice: String(row.unitPrice ?? "").trim(),
      }
    })
}

function readMaterialScheduleEditorRowsWithoutCarry(projectId, dayId, slotId, scheduleType) {
  const draft = readMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType)
  if (draft !== null) {
    return draft
  }

  return readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
}

export function applyValuationCarryForward(projectId, dayId, slotId, scheduleType, currentRows = []) {
  if (!dayUsesValuationCarryForward(dayId)) return currentRows

  const rawRows = readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
  const storedDraftRows = readMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType)
  const draftRows = collapseDuplicatedCarry(storedDraftRows)
  const meta = readCarryMeta(projectId, dayId, slotId, scheduleType)

  // A saved day with real entries keeps those entries. A blank saved row still rolls forward.
  // Later edits in the draft become the next day's template.
  if (rowsHaveTemplateContent(rawRows)) {
    if (draftRows !== null && meta?.edited) return draftRows
    if (
      draftRows !== null &&
      meta == null &&
      rowsHaveTemplateContent(draftRows) &&
      valuationContentFingerprint(draftRows) !== valuationContentFingerprint(rawRows)
    ) {
      return draftRows
    }
    return rawRows
  }

  const previousDayId = findPreviousValuationTemplateDayId(projectId, dayId, slotId, scheduleType)
  const previousRows = previousDayId
    ? latestValuationRows(projectId, previousDayId, slotId, scheduleType)
    : []
  const templateRows = reuseCarryRowIds(
    buildCarryForwardValuationRows(previousRows, dayId),
    draftRows
  )

  // Only an edit made on this day stays. An older unsaved page is replaced by the previous day.
  const keepsOwnDraft = draftRows !== null && meta?.edited === true

  if (keepsOwnDraft) return draftRows

  if (typeof window !== "undefined" && previousDayId) {
    const unchanged =
      storedDraftRows !== null &&
      storedDraftRows.length === templateRows.length &&
      valuationContentFingerprint(draftRows) === valuationContentFingerprint(templateRows)
    if (!unchanged || !meta) {
      writeMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType, templateRows, {
        edited: false,
      })
    }
  }

  return templateRows.length > 0 ? templateRows : currentRows
}

/** Copy the previous day's valuations template onto this day. Save publishes it as today's valuations. */
export function copyYesterdayValuationTemplate(projectId, dayId, slotId, scheduleType) {
  if (!projectId || !dayId || typeof window === "undefined") return []
  const previousDayId = findPreviousValuationTemplateDayId(projectId, dayId, slotId, scheduleType)
  if (!previousDayId) return []
  const previousRows = latestValuationRows(projectId, previousDayId, slotId, scheduleType)
  const copied = stampBoqRates(
    projectId,
    buildCarryForwardValuationRows(previousRows, dayId),
    dayId
  )
  const nextRows = usesSimplifiedValuationEntry(dayId)
    ? syncValuationGroupsFromBuildUp(projectId, copied, dayId)
    : copied
  writeMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType, nextRows, { edited: false })
  return nextRows
}

function hasManualNumericValue(raw, key) {
  const value = raw?.[key]
  return value !== undefined && value !== null && String(value).trim() !== "" && !isFormula(value)
}

function valuationRowDayId(raw, fallbackDayId = null) {
  return parseMaterialDateToDayId(raw?.date) || (isDayId(fallbackDayId) ? fallbackDayId : null)
}

function matchBoqItemFromSavedHistory(projectId, description) {
  const needle = String(description ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
  if (!needle) return null
  const ids = new Set()
  for (const row of getMaterialScheduleHistoryRows(projectId)) {
    const id = String(row?.boqItemId ?? "").trim()
    if (!id) continue
    const text = String(row?.activityDescription ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
    if (!text) continue
    if (text === needle || (needle.length >= 24 && (text.startsWith(needle) || needle.startsWith(text)))) {
      ids.add(id)
    }
  }
  if (ids.size !== 1) return null
  return findBoqItemForDescription(projectId, description, { boqItemId: [...ids][0] })
}

function matchBoqItemByPlant(projectId, row, description) {
  const plant = String(row?.plantName ?? "").trim().toLowerCase()
  if (!plant) return null
  const matches = listBoqItemsMatchingDescription(projectId, description)
  if (matches.length < 2) return matches[0] ?? null
  const hits = matches.filter((item) =>
    listRateBuildUpResourceLines(projectId, item.itemName).some(
      (line) => String(line.plantName ?? "").trim().toLowerCase() === plant
    )
  )
  return hits.length === 1 ? hits[0] : null
}

function stampBoqRateOnRow(projectId, row, fallbackDayId = null) {
  const dated = {
    ...row,
    date:
      String(row?.date ?? "").trim() ||
      (isDayId(fallbackDayId) ? formatMaterialScheduleDate(fallbackDayId) : row?.date ?? ""),
  }
  const dayId = valuationRowDayId(dated, fallbackDayId)
  const description = normalizeActivityDescription(dated)
  const match =
    findBoqItemForBill(projectId, dated.billNo, description) ||
    findBoqItemForDescription(projectId, description, dated) ||
    matchBoqItemByPlant(projectId, dated, description) ||
    matchBoqItemFromSavedHistory(projectId, description)
  const canonical = canonicalActivityDescription(projectId, {
    ...dated,
    billNo: dated.billNo || match?.itemNo,
    activityDescription: description,
  })
  const headed = canonical || preferHeadedDescription(description, match?.itemName)
  if (headed && headed !== description) dated.activityDescription = headed
  const simplified =
    usesSimplifiedValuationEntry(dayId) || usesSimplifiedValuationEntry(fallbackDayId)
  const linked = match
    ? {
        ...dated,
        boqId: match.boqId,
        boqItemId: match.boqItemId || match.id,
        billNo: match.itemNo ?? "",
      }
    : dated
  if (!simplified) return linked

  // Same description as rate build-up — rates appear even if the BOQ was removed.
  const built = getRateBuildUpRates(projectId, description, match)
  const billRate = built?.billRate ?? null
  const allowableRate = built?.allowableRate ?? null
  if (!match && billRate == null && allowableRate == null) {
    return linked
  }
  // Bill and allowable rates come from the rate build-up. Actual rate does not:
  // it is the valuations Total cost divided by the production entered on that Total row.
  return {
    ...linked,
    rate: billRate != null ? String(billRate) : "",
    rateFormula: "",
    billRate: billRate != null ? String(billRate) : "",
    allowableRate: allowableRate != null ? String(allowableRate) : "",
    unit: String(match?.unit ?? "").trim() || String(row?.unit ?? "").trim(),
  }
}

function stampBoqRates(projectId, rawRows, fallbackDayId = null) {
  if (!projectId || typeof window === "undefined" || !Array.isArray(rawRows)) return rawRows
  return rawRows.map((row) => stampBoqRateOnRow(projectId, row, fallbackDayId))
}

function computeDerivedValues(rawRows, resolvedGrid, rowIndex, fallbackDayId = null, projectId = null) {
  const raw = migrateLegacyRow(rawRows[rowIndex])
  const production = resolveNumericField(rawRows, resolvedGrid, rowIndex, "production")
  const simplified =
    usesSimplifiedValuationEntry(fallbackDayId) ||
    usesSimplifiedValuationEntry(valuationRowDayId(raw))

  if (simplified) {
    const built = projectId
      ? getRateBuildUpRates(projectId, normalizeActivityDescription(raw), raw)
      : null
    const billRate = built?.billRate ?? null
    const allowableRate = built?.allowableRate ?? null
    const billCost =
      production != null && billRate != null ? roundMaterialAmount(production * billRate) : null
    const allowableCost =
      production != null && allowableRate != null
        ? roundMaterialAmount(production * allowableRate)
        : null
    const lineCost = calculateValuationLineCost({
      fuelAllocated: resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelAllocated"),
      fuelPrice: resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelPrice"),
      plantHire: resolveNumericField(rawRows, resolvedGrid, rowIndex, "plantHire"),
      laborCost: resolveNumericField(rawRows, resolvedGrid, rowIndex, "laborCost"),
      materialQty: resolveNumericField(rawRows, resolvedGrid, rowIndex, "materialQty"),
      unitPrice: resolveNumericField(rawRows, resolvedGrid, rowIndex, "unitPrice"),
    })
    // Actual cost is this row's total cost.
    // Production 0 and cost 0 → rate 0. Production 0 and cost above 0 → N/A.
    const actualCost = lineCost.totalCost
    const analysisRate = actualCost == null ? null : rateFromCostAndProduction(actualCost, production)

    resolvedGrid[rowIndex] = {
      fuelAllocated: resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelAllocated"),
      fuelPrice: resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelPrice"),
      plantHire: resolveNumericField(rawRows, resolvedGrid, rowIndex, "plantHire"),
      laborCost: resolveNumericField(rawRows, resolvedGrid, rowIndex, "laborCost"),
      materialQty: resolveNumericField(rawRows, resolvedGrid, rowIndex, "materialQty"),
      unitPrice: resolveNumericField(rawRows, resolvedGrid, rowIndex, "unitPrice"),
      production: roundMaterialAmount(production) ?? 0,
      fuelCost: lineCost.fuelCost,
      plantCost: lineCost.plantCost,
      materialCost: lineCost.materialCost,
      allowableRate: roundMaterialAmount(allowableRate),
      billRate: roundMaterialAmount(billRate),
      allowableCost,
      billCost,
      actualCost,
      actualRate: analysisRate,
      totalCost: lineCost.totalCost,
      rate: roundMaterialAmount(billRate),
    }
    return
  }

  const fuelAllocated = resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelAllocated")
  const fuelPrice = resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelPrice")
  const plantHire = resolveNumericField(rawRows, resolvedGrid, rowIndex, "plantHire")
  const laborCost = resolveNumericField(rawRows, resolvedGrid, rowIndex, "laborCost")

  let fuelCost = null
  if (raw.fuelCostFormula || hasManualNumericValue(raw, "fuelCost")) {
    fuelCost = resolveNumericField(rawRows, resolvedGrid, rowIndex, "fuelCost")
  } else {
    fuelCost = calculateFuelCost(fuelAllocated, fuelPrice)
  }

  let totalCost = null
  if (raw.totalCostFormula || hasManualNumericValue(raw, "totalCost")) {
    totalCost = resolveNumericField(rawRows, resolvedGrid, rowIndex, "totalCost")
  } else {
    totalCost = calculateMaterialTotalCost(fuelCost, plantHire, laborCost)
  }

  let rate = null
  if (raw.rateFormula || hasManualNumericValue(raw, "rate")) {
    rate = resolveNumericField(rawRows, resolvedGrid, rowIndex, "rate")
  } else {
    rate = calculateDailyRate(totalCost, production)
  }

  resolvedGrid[rowIndex] = {
    fuelAllocated,
    fuelPrice,
    plantHire,
    laborCost,
    production: roundMaterialAmount(production) ?? 0,
    fuelCost: roundMaterialAmount(fuelCost) ?? 0,
    totalCost: roundMaterialAmount(totalCost) ?? 0,
    rate: roundMaterialAmount(rate),
  }
}

function applyActivityGroupTotals(rawRows, resolvedGrid, mode = "main") {
  const groups = new Map()
  rawRows.forEach((row, index) => {
    const id = String(row?.resourceGroupId || "")
    if (!id) return
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(index)
  })

  for (const indexes of groups.values()) {
    const totalIndex = indexes.find((index) => rawRows[index]?.isGroupTotal)
    if (totalIndex == null) continue
    let sum = 0
    let any = false
    for (const index of indexes) {
      if (index === totalIndex) continue
      const value = resolvedGrid[index]?.totalCost
      if (value == null) continue
      any = true
      sum += Number(value) || 0
      resolvedGrid[index] = {
        ...resolvedGrid[index],
        totalCost: null,
        actualCost: null,
        actualRate: null,
        billCost: null,
        allowableCost: null,
        production: 0,
      }
    }
    const production = Number(resolvedGrid[totalIndex]?.production) || 0
    const totalCost = any ? roundMaterialAmount(sum) : null
    // Actual cost is the Total row's total cost. Actual rate = that cost ÷ production.
    // Margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100.
    const margin = buildProductionMargin({
      production,
      billRate: resolvedGrid[totalIndex]?.billRate ?? null,
      allowableRate: resolvedGrid[totalIndex]?.allowableRate ?? null,
      actualCost: totalCost ?? 0,
      mode,
    })
    resolvedGrid[totalIndex] = {
      ...resolvedGrid[totalIndex],
      fuelCost: null,
      plantCost: null,
      materialCost: null,
      totalCost,
      actualCost: totalCost == null ? margin.actualCost : totalCost,
      actualRate: margin.actualRate,
      billCost: margin.billCost,
      allowableCost: margin.allowableCost,
      margin: margin.margin,
      marginPercent: margin.marginPercent,
      production: margin.production,
    }
  }
}

export function normalizeMaterialScheduleRows(rawRows, projectId = null, dayId = null) {
  const prepared = stampBoqRates(projectId, rawRows, dayId)
  const migratedRows = prepared.map(migrateLegacyRow)
  const resolvedGrid = buildResolvedNumericGrid(migratedRows, (rows, grid, rowIndex) =>
    computeDerivedValues(rows, grid, rowIndex, dayId, projectId)
  )
  applyActivityGroupTotals(migratedRows, resolvedGrid, readRateBuildUpMode(projectId))

  return migratedRows.map((raw, rowIndex) => {
    const resolved = resolvedGrid[rowIndex] ?? {}

    return {
      id: raw.id ?? createMaterialRow().id,
      date: raw.date ?? "",
      activityDescription: normalizeActivityDescription(raw),
      boqId: raw.boqId ?? "",
      boqItemId: raw.boqItemId ?? "",
      billNo: raw.billNo ?? "",
      details: raw.details ?? "",
      plantName: raw.plantName ?? "",
      materialDescription: raw.materialDescription ?? "",
      materialUnit: raw.materialUnit ?? "",
      materialQty: raw.materialQty ?? "",
      unitPrice: raw.unitPrice ?? "",
      unit: raw.unit ?? "",
      fuelAllocated: raw.fuelAllocated ?? "",
      fuelPrice: raw.fuelPrice ?? "",
      fuelCostInput: raw.fuelCost ?? "",
      plantHire: raw.plantHire ?? "",
      laborCost: raw.laborCost ?? "",
      resourceGroupId: raw.resourceGroupId ?? "",
      sourceRowId: raw.sourceRowId ?? "",
      isGroupTotal: Boolean(raw.isGroupTotal),
      totalCostInput: raw.totalCost ?? "",
      production: raw.production ?? "",
      rateInput: raw.rate ?? "",
      allowableRate: resolved.allowableRate,
      billRate: resolved.billRate,
      allowableCost: resolved.allowableCost,
      billCost: resolved.billCost,
      actualCost: resolved.actualCost,
      actualRate: resolved.actualRate,
      fuelCost: resolved.fuelCost ?? null,
      plantCost: resolved.plantCost ?? null,
      materialCost: resolved.materialCost ?? null,
      totalCost: resolved.totalCost ?? 0,
      rate: resolved.rate,
      resolvedProduction: resolved.production ?? 0,
    }
  })
}

function collectValuationSlotIds(store, projectId, dayId, { editedOnly = false } = {}) {
  const prefix = `${projectId}::${dayId}::`
  const typeSuffix = `::${ACTUAL_COST_SCHEDULE_TYPE}`
  const slots = []
  for (const key of Object.keys(store ?? {})) {
    if (!key.startsWith(prefix) || !key.endsWith(typeSuffix)) continue
    if (editedOnly) {
      const meta = store[`${key}::meta`]
      if (!meta?.edited) continue
    }
    const parts = key.split("::")
    if (parts.length < 4) continue
    const rows = store[key]
    if (!Array.isArray(rows) || rows.length === 0) continue
    slots.push(parts[parts.length - 2])
  }
  return slots
}

/** Slot ids with a saved valuations entry, or a draft for a day that is not saved yet. */
export function getMaterialScheduleSlotIdsForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return []
  const saved = new Set(collectValuationSlotIds(readStore(), projectId, dayId))
  const drafts = readDraftStore()
  const slots = new Set(saved)
  for (const slotId of collectValuationSlotIds(drafts, projectId, dayId)) {
    const meta = drafts?.[`${projectId}::${dayId}::${slotId}::${ACTUAL_COST_SCHEDULE_TYPE}::meta`]
    if (meta?.edited || !saved.has(slotId)) slots.add(slotId)
  }
  return [...slots].sort((a, b) => a.localeCompare(b))
}

export function normalizeMaterialRow(row, rowIndex = 0, allRawRows = null) {
  const rawRows = allRawRows ?? [row]
  return normalizeMaterialScheduleRows(rawRows)[rowIndex] ?? normalizeMaterialScheduleRows([row])[0]
}

function serializeMaterialRow(row) {
  const migrated = migrateLegacyRow(row)

  return {
    id: migrated.id ?? createMaterialRow().id,
    date: migrated.date ?? "",
    activityDescription: migrated.activityDescription ?? "",
    boqId: migrated.boqId ?? "",
    boqItemId: migrated.boqItemId ?? "",
    billNo: migrated.billNo ?? "",
    details: migrated.details ?? "",
    plantName: migrated.plantName ?? "",
    materialDescription: migrated.materialDescription ?? "",
    materialUnit: migrated.materialUnit ?? "",
    materialQty: migrated.materialQty ?? "",
    materialQtyFormula: migrated.materialQtyFormula ?? "",
    unitPrice: migrated.unitPrice ?? "",
    unitPriceFormula: migrated.unitPriceFormula ?? "",
    resourceGroupId: migrated.resourceGroupId ?? "",
    sourceRowId: migrated.sourceRowId ?? "",
    isGroupTotal: Boolean(migrated.isGroupTotal),
    omittedSourceRowIds: Array.isArray(migrated.omittedSourceRowIds)
      ? migrated.omittedSourceRowIds
      : [],
    omittedSignatures: Array.isArray(migrated.omittedSignatures) ? migrated.omittedSignatures : [],
    fuelAllocated: migrated.fuelAllocated ?? "",
    fuelPrice: migrated.fuelPrice ?? "",
    fuelCost: migrated.fuelCost ?? "",
    plantHire: migrated.plantHire ?? "",
    laborCost: migrated.laborCost ?? "",
    totalCost: migrated.totalCost ?? "",
    unit: migrated.unit ?? "",
    production: migrated.production ?? "",
    rate: migrated.rate ?? "",
    allowableRate: migrated.allowableRate ?? "",
    billRate: migrated.billRate ?? "",
    fuelAllocatedFormula: migrated.fuelAllocatedFormula ?? "",
    fuelPriceFormula: migrated.fuelPriceFormula ?? "",
    fuelCostFormula: migrated.fuelCostFormula ?? "",
    plantHireFormula: migrated.plantHireFormula ?? "",
    laborCostFormula: migrated.laborCostFormula ?? "",
    totalCostFormula: migrated.totalCostFormula ?? "",
    productionFormula: migrated.productionFormula ?? "",
    rateFormula: migrated.rateFormula ?? "",
    materialQtyFormula: migrated.materialQtyFormula ?? "",
    unitPriceFormula: migrated.unitPriceFormula ?? "",
  }
}

export function readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType) {
  const store = readStore()
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)
  const rows = store[key]

  if (!Array.isArray(rows) || rows.length === 0) {
    return []
  }

  return dedupeRowsById(filterRowsForDay(rows, dayId).map(migrateLegacyRow))
}

export function readMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType) {
  if (typeof window === "undefined") return null

  const store = readDraftStore()
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)

  if (!Object.prototype.hasOwnProperty.call(store, key)) {
    return null
  }

  const rows = store[key]
  if (!Array.isArray(rows)) {
    return null
  }

  return dedupeRowsById(filterRowsForDay(rows, dayId).map(migrateLegacyRow))
}

export function writeMaterialScheduleDraftRows(
  projectId,
  dayId,
  slotId,
  scheduleType,
  rows,
  { edited = true } = {}
) {
  if (typeof window === "undefined") return

  const store = readDraftStore()
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)
  store[key] = serializeDraftRows(rows, dayId)
  store[carryMetaKey(projectId, dayId, slotId, scheduleType)] = { edited: Boolean(edited) }
  writeDraftStore(store)

  if (edited) {
    rollSavedValuationForward(projectId, dayId, slotId, scheduleType, rows)
    notifyValuationsChange()
  }
}

export function clearMaterialScheduleDraft(projectId, dayId, slotId, scheduleType) {
  if (typeof window === "undefined") return

  const store = readDraftStore()
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)
  const metaKey = carryMetaKey(projectId, dayId, slotId, scheduleType)

  if (!Object.prototype.hasOwnProperty.call(store, key) && !Object.prototype.hasOwnProperty.call(store, metaKey)) {
    return
  }

  delete store[key]
  delete store[metaKey]
  writeDraftStore(store)
}

function blankGroupLine(description, dayId, groupId, link = {}) {
  return {
    ...createMaterialRow(description, dayId),
    resourceGroupId: groupId,
    boqId: link.boqId ?? "",
    boqItemId: link.boqItemId ?? "",
    billNo: link.billNo ?? "",
    production: "",
    unit: "",
    isGroupTotal: false,
  }
}

function groupTotalRow(description, dayId, groupId, link, previous) {
  const previousId = String(previous?.id || "")
  const totalId =
    previous?.isGroupTotal && previousId && previousId !== String(groupId)
      ? previousId
      : `${groupId}-total`
  return {
    ...createMaterialRow(description, dayId),
    id: totalId,
    resourceGroupId: groupId,
    sourceRowId: "",
    isGroupTotal: true,
    activityDescription: description,
    boqId: link.boqId ?? previous?.boqId ?? "",
    boqItemId: link.boqItemId ?? previous?.boqItemId ?? "",
    billNo: link.billNo ?? previous?.billNo ?? "",
    plantName: "",
    fuelAllocated: "",
    fuelPrice: "",
    plantHire: "",
    laborCost: "",
    materialDescription: "",
    materialUnit: "",
    materialQty: "",
    unitPrice: "",
    unit: String(previous?.unit || link.unit || "").trim(),
    production: previous?.production ?? "",
    omittedSourceRowIds: Array.isArray(previous?.omittedSourceRowIds)
      ? previous.omittedSourceRowIds
      : [],
    omittedSignatures: Array.isArray(previous?.omittedSignatures) ? previous.omittedSignatures : [],
  }
}

function collectGroupOmissions(block) {
  const sources = new Set()
  const signatures = new Set()
  for (const row of block ?? []) {
    for (const id of row?.omittedSourceRowIds ?? []) {
      const text = String(id || "").trim()
      if (text) sources.add(text)
    }
    for (const signature of row?.omittedSignatures ?? []) {
      const text = String(signature || "")
      if (text.replace(/\u0001/g, "")) signatures.add(text)
    }
  }
  return { sources, signatures }
}

function meaningfulResourceSignature(row) {
  const signature = buildUpResourceLineKey(row)
  return signature.replace(/\u0001/g, "") ? signature : ""
}

/** Remove one valuations row. A plant row stays deleted. The Total row removes that activity. */
export function deleteValuationEntryRow(rows, rowId) {
  const current = Array.isArray(rows) ? rows : []
  const target = current.find((row) => row.id === rowId)
  if (!target) return current
  const groupId = String(target.resourceGroupId || "")
  if (target.isGroupTotal && groupId) {
    return current.filter((row) => String(row.resourceGroupId || "") !== groupId)
  }
  const next = current.filter((row) => row.id !== rowId)
  if (!groupId) return next
  const sourceId = String(target.sourceRowId || "").trim()
  const signature = meaningfulResourceSignature(target)
  if (!sourceId && !signature) return next
  const stampAt = next.findIndex(
    (row) => String(row.resourceGroupId || "") === groupId && row.isGroupTotal
  )
  const fallback = next.findIndex((row) => String(row.resourceGroupId || "") === groupId)
  const at = stampAt >= 0 ? stampAt : fallback
  if (at < 0) return next
  const row = next[at]
  const copy = next.slice()
  copy[at] = {
    ...row,
    omittedSourceRowIds: [
      ...new Set([...(row.omittedSourceRowIds || []), sourceId].filter(Boolean)),
    ],
    omittedSignatures: [
      ...new Set([...(row.omittedSignatures || []), signature].filter(Boolean)),
    ],
  }
  return copy
}

/**
 * One activity becomes its rate-build-up plant and material rows, then a Total row.
 * Total cost, unit and daily production live only on Total.
 */
export function syncValuationGroupsFromBuildUp(projectId, rows, dayId = null) {
  if (!projectId || !Array.isArray(rows) || typeof window === "undefined") return rows
  const result = []
  let index = 0

  while (index < rows.length) {
    const start = rows[index]
    const description =
      canonicalActivityDescription(projectId, start) || String(start?.activityDescription || "").trim()
    const groupId = String(start?.resourceGroupId || "")
    if (!description || start?.isGroupTotal) {
      if (!start?.isGroupTotal) result.push(start)
      index += 1
      continue
    }

    const block = []
    if (groupId) {
      while (index < rows.length && String(rows[index]?.resourceGroupId || "") === groupId) {
        block.push(rows[index])
        index += 1
      }
    } else {
      block.push(start)
      index += 1
    }

    const omissions = collectGroupOmissions(block)
    const lines = listRateBuildUpResourceLines(projectId, description)
      .map((line) => overlayPricingOnResourceLine(projectId, line))
      .filter((line) => {
      const named =
        String(line.plantName || "").trim() || String(line.materialDescription || "").trim()
      if (!named) return false
      const sourceId = String(line.sourceRowId || "").trim()
      if (sourceId && omissions.sources.has(sourceId)) return false
      const signature = buildUpResourceLineKey(line)
      if (signature.replace(/\u0001/g, "") && omissions.signatures.has(signature)) return false
      return true
    })
    const members = block.filter((row) => !row.isGroupTotal)
    const previousTotal = block.find((row) => row.isGroupTotal)
    const leader = members[0] || start
    const keptGroupId = groupId || leader.id || `grp-${Date.now()}`
    const link = {
      boqId: leader.boqId,
      boqItemId: leader.boqItemId,
      billNo: leader.billNo,
      unit: previousTotal?.unit || leader.unit || lines[0]?.activityUnit || "",
    }
    if (lines.length === 0 && (omissions.sources.size > 0 || omissions.signatures.size > 0)) {
      result.push(
        groupTotalRow(description, dayId, keptGroupId, link, {
          ...(previousTotal || leader),
          omittedSourceRowIds: [...omissions.sources],
          omittedSignatures: [...omissions.signatures],
        })
      )
      continue
    }

    if (lines.length === 0) {
      const only = members[0] || leader
      result.push({
        ...blankGroupLine(description, dayId, keptGroupId, link),
        ...only,
        id: only?.id || `mat-${keptGroupId}-0`,
        resourceGroupId: keptGroupId,
        isGroupTotal: false,
        production: "",
        unit: "",
      })
    } else {
      const usedIds = new Set()
      lines.forEach((line, lineIndex) => {
        const sourceId = String(line.sourceRowId || "").trim()
        const signature = buildUpResourceLineKey(line)
        const matches = members.filter((row) => {
          if (sourceId && String(row.sourceRowId || "").trim() === sourceId) return true
          return (
            signature.replace(/\u0001/g, "") &&
            buildUpResourceLineKey(row) === signature
          )
        })
        const prev =
          matches.sort(
            (left, right) =>
              ["fuelAllocated", "laborCost", "materialQty", "plantHire", "fuelCost"].filter((key) =>
                String(right?.[key] ?? "").trim()
              ).length -
              ["fuelAllocated", "laborCost", "materialQty", "plantHire", "fuelCost"].filter((key) =>
                String(left?.[key] ?? "").trim()
              ).length
          )[0] || members[lineIndex]
        let id = String(prev?.id || `mat-${keptGroupId}-${lineIndex}`)
        if (!id || usedIds.has(id) || id === `${keptGroupId}-total`) {
          id = `mat-${keptGroupId}-${lineIndex}`
        }
        usedIds.add(id)
        result.push({
          ...blankGroupLine(description, dayId, keptGroupId, link),
          ...(prev || {}),
          id,
          resourceGroupId: keptGroupId,
          sourceRowId: line.sourceRowId || "",
          isGroupTotal: false,
          activityDescription: description,
          plantName:
            prev && String(prev.plantName ?? "").trim() !== ""
              ? prev.plantName
              : String(line.plantName || "").trim(),
          fuelPrice: String(line.fuelPrice ?? "").trim(),
          plantHire:
            prev && String(prev.plantHire ?? "").trim() !== ""
              ? prev.plantHire
              : String(line.plantHire ?? "").trim(),
          materialDescription: String(line.materialDescription || "").trim(),
          materialUnit: String(line.materialUnit || "").trim(),
          unitPrice: String(line.unitPrice ?? "").trim(),
          fuelAllocated:
            prev && String(prev.fuelAllocated ?? "").trim() !== ""
              ? prev.fuelAllocated
              : defaultFuelAllocated(
                  projectId,
                  line.plantName,
                  line.fuelAllocated,
                  line.fuelAllocatedFormula
                ).value,
          fuelAllocatedFormula:
            prev && String(prev.fuelAllocatedFormula ?? "").trim() !== ""
              ? prev.fuelAllocatedFormula
              : defaultFuelAllocated(
                  projectId,
                  line.plantName,
                  line.fuelAllocated,
                  line.fuelAllocatedFormula
                ).formula,
          laborCost:
            prev && String(prev.laborCost ?? "").trim() !== ""
              ? prev.laborCost
              : defaultLaborCost(projectId, line.plantName, line.laborCost, line.laborCostFormula)
                  .value,
          laborCostFormula:
            prev && String(prev.laborCostFormula ?? "").trim() !== ""
              ? prev.laborCostFormula
              : defaultLaborCost(projectId, line.plantName, line.laborCost, line.laborCostFormula)
                  .formula,
          materialQty: prev?.materialQty ?? "",
          materialQtyFormula: prev?.materialQtyFormula ?? "",
          production: "",
          unit: "",
          boqId: link.boqId ?? "",
          boqItemId: link.boqItemId ?? "",
          billNo: link.billNo ?? "",
        })
      })
    }

    result.push(
      groupTotalRow(description, dayId, keptGroupId, link, {
        ...(previousTotal || leader),
        omittedSourceRowIds: [...omissions.sources],
        omittedSignatures: [...omissions.signatures],
      })
    )
  }

  return assignUniqueMaterialRowIds(result)
}

function assignUniqueMaterialRowIds(rows) {
  const seen = new Set()
  return rows.map((row, index) => {
    let id = String(row?.id || "")
    if (!id || seen.has(id)) {
      const base = row?.isGroupTotal
        ? `${row.resourceGroupId || "grp"}-total`
        : `mat-${row?.resourceGroupId || "row"}-${index}`
      id = seen.has(base) ? `${base}-${index}` : base
    }
    seen.add(id)
    if (id === row?.id) return row
    return { ...row, id }
  })
}

/** @deprecated use syncValuationGroupsFromBuildUp */
export function applyRolledBuildUpFields(projectId, rows) {
  return syncValuationGroupsFromBuildUp(projectId, rows)
}

let editorDepth = 0

export function readMaterialScheduleEditorRows(projectId, dayId, slotId, scheduleType) {
  if (editorDepth > 6) {
    throw new Error("RECURSE readMaterialScheduleEditorRows " + projectId + " " + dayId + " " + slotId)
  }
  editorDepth += 1
  try {
    if (typeof window === "undefined") {
      return readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
    }

    const current = stampBoqRates(
      projectId,
      readMaterialScheduleEditorRowsWithoutCarry(projectId, dayId, slotId, scheduleType),
      dayId
    )
    // The rolled template stays in the entry draft. Dashboards update only after Save.
    const carried = stampBoqRates(
      projectId,
      applyValuationCarryForward(projectId, dayId, slotId, scheduleType, current),
      dayId
    )
    if (!usesSimplifiedValuationEntry(dayId)) return carried
    const withDescriptions = ensureValuationDescriptionsFromBoq(projectId, dayId, carried)
    return syncValuationGroupsFromBuildUp(projectId, withDescriptions, dayId)
  } finally {
    editorDepth -= 1
  }
}

/** Blank valuations entry lists every measurable BOQ activity so the description is already in the cell. */
function ensureValuationDescriptionsFromBoq(projectId, dayId, rows) {
  const hasDescription = (rows ?? []).some(
    (row) => !row?.isGroupTotal && String(row?.activityDescription ?? "").trim()
  )
  if (hasDescription) return rows
  const items = listBoqAnalysisItems(projectId)
  if (!items.length) return rows
  return items.map((item, index) => {
    const description = canonicalActivityDescription(projectId, {
      ...item,
      billNo: item.itemNo,
      activityDescription: item.itemName,
    }) || String(item.itemName ?? "").trim()
    const id = `val-boq-${String(item.boqItemId || item.id || index).replace(/[^a-zA-Z0-9_-]/g, "")}`
    return {
      ...createMaterialRow(description, dayId),
      id,
      activityDescription: description,
      boqId: item.boqId ?? "",
      boqItemId: item.boqItemId || item.id || "",
      billNo: String(item.itemNo ?? "").trim(),
      unit: String(item.unit ?? "").trim(),
    }
  })
}

let historyRowsCache = { projectId: "", savedRaw: null, draftRaw: null, rows: [] }

/** Every saved and draft row in the project's material schedules, for entry suggestions. */
export function getMaterialScheduleHistoryRows(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const savedRaw = getGroveItem(MATERIAL_SCHEDULE_STORAGE_KEY)
  const draftRaw = getGroveItem(MATERIAL_SCHEDULE_DRAFTS_STORAGE_KEY)
  if (
    historyRowsCache.projectId === projectId &&
    historyRowsCache.savedRaw === savedRaw &&
    historyRowsCache.draftRaw === draftRaw
  ) {
    return historyRowsCache.rows
  }
  const prefix = `${projectId}::`
  const rows = []
  for (const store of [readStore(), readDraftStore()]) {
    for (const [key, list] of Object.entries(store ?? {})) {
      if (!key.startsWith(prefix) || !Array.isArray(list)) continue
      for (const row of list) {
        if (row && typeof row === "object") rows.push(migrateLegacyRow(row))
      }
    }
  }
  historyRowsCache = { projectId, savedRaw, draftRaw, rows }
  return rows
}

/**
 * Rows behind Head QS and the other rollups.
 * An edited valuations draft wins over the last save, then plant and material
 * lines are rolled in the same way as the entry screen so the Total cost is present.
 */
let reportingValuationRows = false

function readValuationRowsForReports(projectId, dayId, slotId, scheduleType) {
  if (typeof window === "undefined") {
    return readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
  }
  const saved = readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
  const draft = readMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType)
  const meta = readCarryMeta(projectId, dayId, slotId, scheduleType)
  const draftHasRows = Array.isArray(draft) && draft.length > 0
  // Dashboards only count a saved day, or a draft the user has actually edited.
  // An unedited carry-forward copy stays on the entry screen and does not roll.
  const source = draftHasRows && meta?.edited ? draft : saved
  if (!usesSimplifiedValuationEntry(dayId) || reportingValuationRows) return source
  reportingValuationRows = true
  try {
    return syncValuationGroupsFromBuildUp(projectId, source, dayId)
  } finally {
    reportingValuationRows = false
  }
}

export function getMaterialScheduleRows(projectId, dayId, slotId, scheduleType) {
  return normalizeMaterialScheduleRows(
    readValuationRowsForReports(projectId, dayId, slotId, scheduleType),
    projectId,
    dayId
  )
}

/** Fuel allocated on valuations entry, summed as fuel consumed. */
export function getValuationEntryFuelConsumed(projectId, dayIds) {
  const days = new Set()
  let quantity = 0
  for (const row of listValuationRowsForDays(projectId, dayIds)) {
    const text = String(row.fuelAllocated ?? "").trim()
    if (!text) continue
    const amount = Number(text.replace(/[^0-9.-]/g, ""))
    if (!Number.isFinite(amount)) continue
    days.add(row.dayId)
    quantity += amount
  }
  const rounded = Math.round(quantity * 100) / 100
  return {
    days,
    lines: days.size
      ? [{ id: "fuel-valuation-entry", description: "Fuel", unit: "litres", quantity: rounded }]
      : [],
  }
}

function enteredProduction(row) {
  if (!row || row.isGroupTotal === false && String(row.resourceGroupId || "").trim()) return null
  const resolved = row.resolvedProduction
  if (typeof resolved === "number" && resolved !== 0) return resolved
  const raw = row.production
  if (raw == null || String(raw).trim() === "") return null
  const parsed = isFormula(raw) ? evaluateFormula(raw) : parsePlantCostAmount(raw)
  return typeof parsed === "number" && parsed !== 0 ? parsed : null
}

function enteredMaterialQty(row) {
  const raw = row?.materialQty
  if (raw == null || String(raw).trim() === "") return null
  const parsed = isFormula(raw) ? evaluateFormula(raw) : parsePlantCostAmount(raw)
  return typeof parsed === "number" ? parsed : null
}

/**
 * Materials used by the activities entered on one valuations day.
 * Each activity's production scales the material quantities from its rate build-up.
 * A material qty typed on the valuation line is that day's quantity for that material.
 */
function valuationRowsEnteredOnDay(projectId, dayId, slotId) {
  const saved = readRawMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  const draft = readMaterialScheduleDraftRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  const meta = readCarryMeta(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  const savedEntered = saved.some((row) => rowHasValuationEntryData(row))
  const draftEntered =
    Array.isArray(draft) &&
    draft.length > 0 &&
    meta?.edited === true &&
    draft.some((row) => rowHasValuationEntryData(row))
  if (draftEntered) return draft
  if (savedEntered) return saved
  return []
}

export function getValuationMaterialUsedForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return []
  const used = []
  for (const slotId of getMaterialScheduleSlotIdsForDay(projectId, dayId)) {
    const entered = valuationRowsEnteredOnDay(projectId, dayId, slotId)
    if (entered.length === 0) continue
    const rows = normalizeMaterialScheduleRows(entered, projectId, dayId)
    const buckets = new Map()
    rows.forEach((row, index) => {
      const groupId = String(row.resourceGroupId || "").trim()
      const key = groupId || `row-${index}`
      if (!buckets.has(key)) buckets.set(key, [])
      buckets.get(key).push(row)
    })

    for (const block of buckets.values()) {
      const total = block.find((row) => row.isGroupTotal)
      const productionSource =
        total || block.find((row) => !String(row.resourceGroupId || "").trim() && enteredProduction(row))
      const production = enteredProduction(productionSource)
      if (production == null) continue
      const leader = total || productionSource || block[0]
      const scaled = materialsUsedForProduction(
        listBuildUpMaterialQuantities(
          projectId,
          leader.activityDescription,
          leader.billNo
        ),
        production
      )
      const lines = scaled.map((item) => ({ ...item }))
      for (const row of block) {
        if (row.isGroupTotal) continue
        const name = String(row.materialDescription || "").trim()
        const qty = enteredMaterialQty(row)
        if (!name || qty == null) continue
        const hit = lines.find((item) => descriptionsMatch(item.description, name))
        if (hit) hit.used = qty
        else lines.push({ description: name, used: qty })
      }
      for (const line of lines) {
        if (!line.description || !line.used) continue
        used.push(line)
      }
    }
  }
  return used
}

/** Saved valuations-entry rows for the given days, including plant and material lines. */
export function listValuationRowsForDays(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const wanted = new Set(dayIds || [])
  const rows = []
  for (const dayId of wanted) {
    for (const slotId of getMaterialScheduleSlotIdsForDay(projectId, dayId)) {
      for (const row of getMaterialScheduleRows(
        projectId,
        dayId,
        slotId,
        ACTUAL_COST_SCHEDULE_TYPE
      )) {
        rows.push({ ...row, dayId })
      }
    }
  }
  return rows
}

export function saveMaterialScheduleRows(projectId, dayId, slotId, scheduleType, rows, { rememberDescriptions = true } = {}) {
  const store = readStore()
  const key = scheduleKey(projectId, dayId, slotId, scheduleType)
  const defaultDate = formatMaterialScheduleDate(dayId)

  const rowsToSave = stampBoqRates(projectId, rows, dayId)
  store[key] = dedupeRowsById(
    rowsToSave.map((row) =>
      serializeMaterialRow({
        ...row,
        date: rowBelongsToDay(row, dayId)
          ? row.date?.trim() || defaultDate
          : defaultDate,
      })
    )
  )
  clearMaterialScheduleDraft(projectId, dayId, slotId, scheduleType)
  rollSavedValuationForward(projectId, dayId, slotId, scheduleType, store[key])

  if (rememberDescriptions) {
    rememberMaterialScheduleDescriptions(
      projectId,
      normalizeMaterialScheduleRows(store[key]).map((row) => row.activityDescription).filter(Boolean)
    )
  }
  return writeStore(store)
}

export function hasScheduleTypeData(projectId, dayId, slotId, scheduleType) {
  return readRawMaterialScheduleRows(projectId, dayId, slotId, scheduleType).some((row) =>
    rowHasValuationEntryData(row)
  )
}

export function hasMaterialScheduleDataForSlot(projectId, dayId, slotId) {
  return Object.keys(MATERIAL_SCHEDULE_TYPES).some((scheduleType) =>
    hasScheduleTypeData(projectId, dayId, slotId, scheduleType)
  )
}

/** True when this day has saved valuations entry values, or a draft sitting on an unsaved day. */
export function hasMaterialScheduleDataForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return false
  return getMaterialScheduleSlotIdsForDay(projectId, dayId).some((slotId) => {
    const saved = readRawMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
    const draft = readMaterialScheduleDraftRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
    const meta = readCarryMeta(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
    const draftHasRows = Array.isArray(draft) && draft.length > 0
    const source = draftHasRows && meta?.edited ? draft : saved
    return source.some((row) => rowHasValuationEntryData(row))
  })
}

/**
 * Fast day total for list rollups — sums actual-cost schedules without
 * rebuilding hourly activities for every day.
 */
export function getActualCostTotalForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return 0
  let total = 0

  for (const slotId of getMaterialScheduleSlotIdsForDay(projectId, dayId)) {
    const rows = getMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
    for (const row of rows) {
      total += usesSimplifiedValuationEntry(dayId) ? (row.actualCost ?? 0) : (row.totalCost ?? 0)
    }
  }

  return Math.round(total * 100) / 100
}

/**
 * Every actual-cost schedule row for the given days, oldest day first, as
 * `{ description, valueEarned, production }`. Sums to the same total as
 * `getActualCostTotalForDay` across those days.
 */
export function getActualCostActivitiesForDays(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const scheduleKeys = [...new Set(dayIds || [])]
    .sort((a, b) => String(a).localeCompare(String(b)))
    .flatMap((dayId) =>
      getMaterialScheduleSlotIdsForDay(projectId, dayId).map((slotId) => ({ dayId, slotId }))
    )

  return scheduleKeys.flatMap(({ dayId, slotId }) =>
    getMaterialScheduleRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE).map((row) => ({
      date: String(row.date ?? "").trim() || formatMaterialScheduleDate(dayId),
      dayId,
      description: row.activityDescription?.trim() ?? "",
      valueEarned: usesSimplifiedValuationEntry(dayId) ? (row.actualCost ?? 0) : (row.totalCost ?? 0),
      production: row.resolvedProduction ?? parsePlantCostAmount(row.production) ?? 0,
    }))
  )
}

/** Day ids that have at least one material schedule entry. */
function addValuationDayIds(dayIds, store, projectId) {
  const prefix = `${projectId}::`
  const typeSuffix = `::${ACTUAL_COST_SCHEDULE_TYPE}`
  for (const key of Object.keys(store ?? {})) {
    if (!key.startsWith(prefix) || !key.endsWith(typeSuffix)) continue
    const parts = key.split("::")
    if (parts.length < 4) continue
    const rows = store[key]
    if (!Array.isArray(rows) || rows.length === 0) continue
    const dayId = parts[1]
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayId)) dayIds.add(dayId)
  }
}

/** Days and slots the user saved or edited. Unedited carry-forward copies are left out. */
export function listEnteredValuationSlots(projectId) {
  const byDay = new Map()
  if (typeof window === "undefined" || !projectId) return byDay
  const prefix = `${projectId}::`
  const typeSuffix = `::${ACTUAL_COST_SCHEDULE_TYPE}`
  const saved = readStore() ?? {}
  const drafts = readDraftStore() ?? {}
  const add = (key) => {
    if (!key.startsWith(prefix) || !key.endsWith(typeSuffix)) return
    const parts = key.split("::")
    if (parts.length < 4 || !/^\d{4}-\d{2}-\d{2}$/.test(parts[1])) return
    const slots = byDay.get(parts[1]) || new Set()
    slots.add(parts[parts.length - 2])
    byDay.set(parts[1], slots)
  }
  for (const [key, rows] of Object.entries(saved)) {
    if (Array.isArray(rows) && rows.length > 0) add(key)
  }
  for (const [key, rows] of Object.entries(drafts)) {
    if (Array.isArray(rows) && rows.length > 0 && drafts[`${key}::meta`]?.edited) add(key)
  }
  return new Map([...byDay].map(([dayId, slots]) => [dayId, [...slots].sort()]))
}

export function getMaterialScheduleDayIds(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const dayIds = new Set()
  addValuationDayIds(dayIds, readStore(), projectId)
  addValuationDayIds(dayIds, readDraftStore(), projectId)
  return [...dayIds]
}

export function getTotalCostByActivityDescription(
  projectId,
  dayId,
  slotId,
  scheduleType,
  activityDescription
) {
  const key = normalizeDescription(activityDescription)
  if (!key) return 0

  return getMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
    .filter((row) => normalizeDescription(row.activityDescription) === key)
    .reduce((sum, row) => {
      const earned = usesSimplifiedValuationEntry(dayId)
        ? (row.actualCost ?? 0)
        : (row.totalCost ?? 0)
      return sum + (Number(earned) || 0)
    }, 0)
}

export function getProductionByActivityDescription(
  projectId,
  dayId,
  slotId,
  scheduleType,
  activityDescription
) {
  const key = normalizeDescription(activityDescription)
  if (!key) return 0

  return getMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
    .filter((row) => normalizeDescription(row.activityDescription) === key)
    .reduce((sum, row) => {
      const production = row.resolvedProduction ?? parsePlantCostAmount(row.production) ?? 0
      return Math.round((sum + production) * 100) / 100
    }, 0)
}

export function getActivityDescriptionsForSlot(projectId, dayId, slotId) {
  const descriptions = new Map()

  for (const scheduleType of Object.keys(MATERIAL_SCHEDULE_TYPES)) {
    for (const row of getMaterialScheduleRows(projectId, dayId, slotId, scheduleType)) {
      const trimmed = row.activityDescription.trim()
      if (trimmed) {
        descriptions.set(normalizeDescription(trimmed), trimmed)
      }
    }
  }

  if (descriptions.size === 0) {
    return []
  }

  return [...descriptions.values()]
}

export function syncActivitiesFromMaterialSchedules(projectId, dayId, slot) {
  if (!hasMaterialScheduleDataForSlot(projectId, dayId, slot.id)) {
    return []
  }

  const useActual = hasScheduleTypeData(projectId, dayId, slot.id, ACTUAL_COST_SCHEDULE_TYPE)
  const descriptions = getActivityDescriptionsForSlot(projectId, dayId, slot.id)

  return descriptions
    .map((activityDescription) => {
      const valueEarned = useActual
        ? getTotalCostByActivityDescription(
            projectId,
            dayId,
            slot.id,
            ACTUAL_COST_SCHEDULE_TYPE,
            activityDescription
          )
        : 0
      const production = useActual
        ? getProductionByActivityDescription(
            projectId,
            dayId,
            slot.id,
            ACTUAL_COST_SCHEDULE_TYPE,
            activityDescription
          )
        : 0

      return {
        id: descriptionToId(activityDescription),
        date: formatMaterialScheduleDate(dayId),
        dayId,
        description: activityDescription,
        valueEarned,
        production,
      }
    })
    .filter(
      (activity) =>
        (parsePlantCostAmount(activity.valueEarned) ?? 0) > 0 ||
        (parsePlantCostAmount(activity.production) ?? 0) > 0
    )
}

export function getMaterialScheduleTableHeaders() {
  return MATERIAL_SCHEDULE_COLUMNS.map((column) => column.label)
}

export function getMaterialCellAddress(columnKey, rowIndex) {
  const columnLetter = MATERIAL_SCHEDULE_COLUMNS.find((column) => column.key === columnKey)?.columnLetter
  if (!columnLetter) return ""
  return `${columnLetter}${rowIndex + 1}`
}

export function getMaterialRawFieldKey(columnKey) {
  if (columnKey === "fuelCost") return "fuelCost"
  if (columnKey === "totalCost") return "totalCost"
  if (columnKey === "rate") return "rate"
  return columnKey
}

export function formatMaterialScheduleDisplayValue(columnKey, value) {
  if (isFormula(value)) {
    return String(value)
  }

  const numeric = parsePlantCostAmount(value)
  if (numeric === null) {
    return String(value ?? "")
  }

  if (columnKey === "production" || columnKey === "fuelAllocated") {
    return formatMaterialAmount(numeric)
  }

  if (
    columnKey === "fuelCost" ||
    columnKey === "totalCost" ||
    columnKey === "rate" ||
    columnKey === "fuelPrice" ||
    columnKey === "plantHire" ||
    columnKey === "laborCost"
  ) {
    return formatMaterialCurrencyAmount(numeric)
  }

  return formatMaterialAmount(numeric)
}

export function formatMaterialScheduleResolvedValue(row, key) {
  if (key === "rate" || key === "allowableRate" || key === "billRate" || key === "actualRate") {
    if (row[key] == null || row[key] === "") return "—"
    return formatMaterialRate(row[key])
  }

  if (key === "allowableCost" || key === "billCost" || key === "actualCost") {
    if (row[key] === null || row[key] === undefined) return "—"
    return formatMaterialCurrencyAmount(row[key])
  }

  if (key === "fuelCost" || key === "plantCost" || key === "materialCost") {
    if (row[key] == null) return "—"
    return formatMaterialCurrencyAmount(row[key])
  }

  if (key === "totalCost") {
    if (row.totalCost == null) return "—"
    return formatMaterialCurrencyAmount(row.totalCost ?? 0)
  }

  if (key === "production") {
    const value = row.resolvedProduction ?? parsePlantCostAmount(row.production)
    if (value === null || value === undefined) return "—"
    return formatMaterialAmount(value)
  }

  return "—"
}

export function formatMaterialScheduleComputedValue(row, key) {
  return formatMaterialScheduleResolvedValue(row, key)
}

export { isNumericMaterialColumn } from "@/lib/materialScheduleFormulas"
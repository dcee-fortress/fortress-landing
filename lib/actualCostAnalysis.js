import { flushGroveStoreSnapshot, getGroveItem } from "@/lib/groveClientStore"
import {
  getBoqById,
  getProjectBoqs,
  isMeasurableBoqActivity,
  normalizeBoqDescription,
  updateProjectBoqItems,
} from "@/lib/boqData"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import { descriptionsShareHeading } from "@/lib/boqSubItemDescriptions"
import { descriptionNumbers } from "@/lib/similarDescriptions"
import { sanitizeBoqItemDescription } from "@/lib/boqNumberedRows"
import { evaluateFormula, isFormula } from "@/lib/materialScheduleFormulas"
import {
  calculateDailyPlantCost,
  calculateDailyRate,
  calculateFuelCost,
  parsePlantCostAmount,
  roundMaterialAmount,
} from "@/lib/plantCostCalculations"
import {
  applyRateBuildUpMemoryToRow,
  expandRateBuildUpMemoryGroup,
  listRateBuildUpMemoryEntries,
  RATE_BUILD_UP_MEMORY_KEY,
  rememberRateBuildUpRows,
} from "@/lib/rateBuildUpMemory"
import { createLocalStorageCache } from "@/lib/storageCache"
import { getZimBuildSuggestion } from "@/lib/zimBuildQs"

export const ACTUAL_COST_ANALYSIS_STORAGE_KEY = "grove-actual-cost-analysis"

const storeCache = createLocalStorageCache(ACTUAL_COST_ANALYSIS_STORAGE_KEY, {})

function readStore() {
  const store = storeCache.read()
  return store && typeof store === "object" ? store : {}
}

function writeStore(store) {
  const pending = storeCache.write(store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("rodcroft-valuations-change"))
  }
  return pending
}

function numberFrom(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null
  if (isFormula(value)) return evaluateFormula(value)
  return parsePlantCostAmount(value)
}

function numberFromRow(row, key) {
  const formula = row?.[`${key}Formula`]
  if (isFormula(formula)) return evaluateFormula(formula)
  return numberFrom(row?.[key])
}

function costTotal(parts) {
  if (parts.every((value) => value == null)) return null
  return roundMaterialAmount(parts.reduce((sum, value) => sum + (value ?? 0), 0))
}

function billCostForProduction(billRate, production) {
  if (typeof billRate !== "number" || typeof production !== "number") return null
  return roundMaterialAmount(billRate * production)
}

function percentOf(base, percent) {
  if (base == null || percent == null) return null
  return roundMaterialAmount(base * (Number(percent) / 100))
}

/** direct rate × (1 + percent/100). A blank percent is 0. */
function ratePlusPercent(baseRate, percent) {
  if (typeof baseRate !== "number" || !Number.isFinite(baseRate)) return null
  const pct = Number(percent)
  const applied = Number.isFinite(pct) ? pct : 0
  return roundMaterialAmount(baseRate + baseRate * (applied / 100))
}

/**
 * Main contractor keeps bill rate on cost, then allowable as a percent of that bill.
 * Subcontractor: allowable rate = (direct rate × overheads %) + direct rate.
 * Bill rate = (allowable rate × profit %) + allowable rate.
 * Both costs are that rate × daily production.
 */
function commercialRates({
  mode,
  totalCost,
  production,
  actualRate,
  overheadPercent,
  profitPercent,
  allowablePercent,
}) {
  if (mode === RATE_BUILD_UP_MODE_SUB) {
    const allowableRate = ratePlusPercent(actualRate, overheadPercent)
    const allowableCost = billCostForProduction(allowableRate, production)
    const billRate = ratePlusPercent(allowableRate, profitPercent)
    const billCost = billCostForProduction(billRate, production)
    return { billRate, billCost, allowableRate, allowableCost }
  }
  const overheadsAmount = percentOf(totalCost, overheadPercent)
  const profitAmount = percentOf(totalCost, profitPercent)
  const billBase =
    totalCost == null && overheadsAmount == null && profitAmount == null
      ? null
      : (totalCost ?? 0) + (overheadsAmount ?? 0) + (profitAmount ?? 0)
  const billRate = calculateDailyRate(billBase, production)
  const billCost = billCostForProduction(billRate, production)
  return {
    billRate,
    billCost,
    allowableRate: percentOf(billRate, allowablePercent),
    allowableCost: percentOf(billCost, allowablePercent),
    overheadsAmount,
    profitAmount,
  }
}

export const RATE_BUILD_UP_COLUMNS = [
  { key: "billNo", label: "Bill number", align: "left" },
  { key: "activityDescription", label: "Activity description", align: "left" },
  { key: "plantName", label: "Plant name", align: "left" },
  { key: "fuelAllocated", label: "Fuel allocated", align: "right", numeric: true },
  { key: "fuelPrice", label: "Fuel price", align: "right", numeric: true },
  { key: "fuelCost", label: "Fuel cost", align: "right", numeric: true, computed: true },
  { key: "plantHire", label: "Plant hire", align: "right", numeric: true },
  { key: "plantCost", label: "Plant cost", align: "right", numeric: true, computed: true },
  { key: "laborCost", label: "Labor cost", align: "right", numeric: true },
  { key: "materialDescription", label: "Material description", align: "left" },
  { key: "materialUnit", label: "Unit", align: "left" },
  { key: "materialQty", label: "Material qty", align: "right", numeric: true },
  { key: "unitPrice", label: "Unit price", align: "right", numeric: true },
  { key: "materialCost", label: "Material cost", align: "right", numeric: true, computed: true },
  { key: "totalCost", label: "Total cost", align: "right", numeric: true, computed: true },
  { key: "unit", label: "Unit", align: "left" },
  { key: "production", label: "Daily production", align: "right", numeric: true },
  { key: "rate", label: "Direct rate", align: "right", numeric: true, computed: true },
  { key: "actualCost", label: "Actual cost", align: "right", numeric: true, computed: true },
  { key: "overheads", label: "Overheads", align: "right", numeric: true, percent: true },
  { key: "profit", label: "Profit", align: "right", numeric: true, percent: true },
  { key: "billRate", label: "Bill rate", align: "right", numeric: true, computed: true },
  { key: "billCost", label: "Bill cost", align: "right", numeric: true, computed: true },
  { key: "allowablePercentage", label: "Allowable %", align: "right", numeric: true, percent: true },
  { key: "allowableRate", label: "Allowable rate", align: "right", numeric: true, computed: true },
  { key: "allowableCost", label: "Allowable cost", align: "right", numeric: true, computed: true },
]

export const RATE_BUILD_UP_MODE_MAIN = "main"
export const RATE_BUILD_UP_MODE_SUB = "sub"
const RATE_BUILD_UP_MODE_FIELD = "__rateBuildUpMode"
const SUBCONTRACTOR_COLUMN_KEYS = new Set(["allowablePercentage", "allowableRate", "allowableCost"])
const RATE_TAIL_KEYS = new Set([
  "actualCost",
  "overheads",
  "profit",
  "billRate",
  "billCost",
  "allowablePercentage",
  "allowableRate",
  "allowableCost",
])
const SUBCONTRACTOR_RATE_TAIL = [
  { key: "actualCost", label: "Direct cost", align: "right", numeric: true, computed: true },
  { key: "overheads", label: "Overheads", align: "right", numeric: true, percent: true },
  { key: "allowableRate", label: "Allowable rate", align: "right", numeric: true, computed: true },
  { key: "allowableCost", label: "Allowable cost", align: "right", numeric: true, computed: true },
  { key: "profit", label: "Profit", align: "right", numeric: true, percent: true },
  { key: "billRate", label: "Bill rate", align: "right", numeric: true, computed: true },
  { key: "billCost", label: "Bill cost", align: "right", numeric: true, computed: true },
]

export function readRateBuildUpMode(projectId) {
  if (!projectId) return RATE_BUILD_UP_MODE_MAIN
  const stored = readStore()[RATE_BUILD_UP_MODE_FIELD]
  return stored && stored[projectId] === RATE_BUILD_UP_MODE_SUB
    ? RATE_BUILD_UP_MODE_SUB
    : RATE_BUILD_UP_MODE_MAIN
}

export function saveRateBuildUpMode(projectId, mode) {
  if (!projectId || typeof window === "undefined") return
  const store = readStore()
  const modes =
    store[RATE_BUILD_UP_MODE_FIELD] && typeof store[RATE_BUILD_UP_MODE_FIELD] === "object"
      ? { ...store[RATE_BUILD_UP_MODE_FIELD] }
      : {}
  modes[projectId] = mode === RATE_BUILD_UP_MODE_SUB ? RATE_BUILD_UP_MODE_SUB : RATE_BUILD_UP_MODE_MAIN
  store[RATE_BUILD_UP_MODE_FIELD] = modes
  writeStore(store)
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("rodcroft-rate-build-up-mode", { detail: { projectId, mode: modes[projectId] } })
    )
  }
}

export function rateBuildUpColumnsForMode(mode) {
  if (mode === RATE_BUILD_UP_MODE_SUB) {
    const head = RATE_BUILD_UP_COLUMNS.filter((column) => !RATE_TAIL_KEYS.has(column.key))
    return [...head, ...SUBCONTRACTOR_RATE_TAIL]
  }
  return RATE_BUILD_UP_COLUMNS.filter((column) => !SUBCONTRACTOR_COLUMN_KEYS.has(column.key))
}

/** Text / descriptive columns — always wrap in the UI. */
export const RATE_BUILD_UP_TEXT_KEYS = new Set([
  "billNo",
  "activityDescription",
  "plantName",
  "materialDescription",
  "materialUnit",
  "unit",
])

/** Migrate legacy editable materialCost → unitPrice (material cost is now qty × unit price). */
export function migrateMaterialCostFields(row) {
  if (!row || typeof row !== "object") return row
  const hasUnitPrice = String(row.unitPrice ?? "").trim() !== ""
  const legacyCost = String(row.materialCost ?? "").trim()
  if (hasUnitPrice || !legacyCost) {
    return {
      ...row,
      unitPrice: row.unitPrice ?? "",
    }
  }
  return {
    ...row,
    unitPrice: row.materialCost,
    unitPriceFormula: row.materialCostFormula ?? "",
    materialCost: "",
    materialCostFormula: "",
  }
}

export function emptyActualCostAnalysisRow(item) {
  const description = String(item?.itemName ?? "").trim()
  return {
    id: item?.id || `aca-${normalizeBoqDescription(description).replace(/\s+/g, "-") || "item"}`,
    boqId: String(item?.boqId ?? "").trim(),
    boqItemId: String(item?.boqItemId ?? item?.id ?? "").trim(),
    billNo: String(item?.itemNo ?? "").trim(),
    activityDescription: description,
    details: "",
    plantName: "",
    fuelAllocated: "",
    fuelPrice: "",
    fuelCost: "",
    plantHire: "",
    laborCost: "",
    plantCost: "",
    materialDescription: "",
    materialUnit: "",
    materialQty: "",
    unitPrice: "",
    materialCost: "",
    totalCost: "",
    unit: String(item?.unit ?? "").trim(),
    production: "",
    rate: "",
    overheads: "",
    profit: "",
    allowablePercentage: "",
  }
}

/** Cost columns shown on plant detail rows (rates live on Grand total). */
export const PLANT_COST_COLUMN_KEYS = new Set([
  "plantName",
  "fuelAllocated",
  "fuelPrice",
  "fuelCost",
  "plantHire",
  "plantCost",
  "laborCost",
  "materialDescription",
  "materialUnit",
  "materialQty",
  "unitPrice",
  "materialCost",
  "totalCost",
])

/** Rate / production columns — only on a lone main row or its Grand total. */
export const RATE_COLUMN_KEYS = new Set([
  "unit",
  "production",
  "rate",
  "overheads",
  "profit",
  "billRate",
  "billCost",
  "actualCost",
  "allowablePercentage",
  "allowableRate",
  "allowableCost",
])

/** Extra plant line under a BOQ description — cost columns only in the UI. */
export function createPlantSubRow(parentRow) {
  const description = String(parentRow?.activityDescription ?? "").trim()
  const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  return {
    ...emptyActualCostAnalysisRow({
      id: `aca-plant-${stamp}`,
      itemName: description,
      unit: "",
    }),
    parentId: parentRow?.id,
    isPlantSubRow: true,
    isGrandTotal: false,
    activityDescription: description,
    unit: "",
    production: "",
    overheads: "",
    profit: "",
    allowablePercentage: "",
  }
}

/** Aggregates all plant/main costs; holds production + rate inputs for the group. */
export function createGrandTotalRow(parentRow) {
  const description = String(parentRow?.activityDescription ?? "").trim()
  return {
    ...emptyActualCostAnalysisRow({
      id: `aca-grand-${parentRow?.id || "item"}`,
      itemName: description,
      unit: parentRow?.unit,
    }),
    parentId: parentRow?.id,
    isPlantSubRow: false,
    isGrandTotal: true,
    activityDescription: "Grand total",
    plantName: "",
    unit: String(parentRow?.unit ?? "").trim(),
    production: String(parentRow?.production ?? "").trim(),
    productionFormula: parentRow?.productionFormula ?? "",
    overheads: String(parentRow?.overheads ?? "").trim(),
    overheadsFormula: parentRow?.overheadsFormula ?? "",
    profit: String(parentRow?.profit ?? "").trim(),
    profitFormula: parentRow?.profitFormula ?? "",
    allowablePercentage: String(parentRow?.allowablePercentage ?? "").trim(),
    allowablePercentageFormula: parentRow?.allowablePercentageFormula ?? "",
  }
}

export function isGrandTotalRow(row) {
  return Boolean(row?.isGrandTotal)
}

export function isPlantSubRow(row) {
  if (isGrandTotalRow(row)) return false
  return Boolean(row?.isPlantSubRow || row?.parentId)
}

export function parentHasPlantRows(rows, parentId) {
  if (!parentId) return false
  return (rows ?? []).some((row) => isPlantSubRow(row) && row.parentId === parentId)
}

/** Clear rate fields on the main row once a Grand total owns them. */
export function stripRateFieldsFromRow(row) {
  if (!row) return row
  return {
    ...row,
    production: "",
    productionFormula: "",
    overheads: "",
    overheadsFormula: "",
    profit: "",
    profitFormula: "",
    allowablePercentage: "",
    allowablePercentageFormula: "",
  }
}

function descriptionCount(lines, descriptionKey) {
  let count = 0
  for (const line of lines) {
    if (line?.isBoqHeading) continue
    if (normalizeBoqDescription(line?.itemName) === descriptionKey) count += 1
  }
  return count
}

function normalizeBillNo(value) {
  return String(value ?? "")
    .trim()
    .replace(/\.+$/g, "")
    .replace(/\s+/g, "")
    .toLowerCase()
}

/** Same bill line, including a BOQ description that was stored in full. */
function sameBillLineText(left, right) {
  const a = normalizeBoqDescription(left)
  const b = normalizeBoqDescription(right)
  if (!a || !b) return false
  if (a === b) return true
  const shorter = a.length <= b.length ? a : b
  const longer = a.length <= b.length ? b : a
  if (shorter.length < 12) return false
  return longer.startsWith(shorter)
}

/**
 * One activity written two ways: the full bill line, a shortened tail, or a missing word.
 * Different numbers stay different activities (100 mm rock fill is not 40 mm rock fill).
 */
function activityTextsMatch(left, right) {
  const leftNumbers = descriptionNumbers(left)
  const rightNumbers = descriptionNumbers(right)
  // 100 mm rock fill and 40 mm rock fill share a long opening. The sizes keep them apart.
  if (leftNumbers && rightNumbers && leftNumbers !== rightNumbers) return false
  if (descriptionsShareHeading(left, right) || sameBillLineText(left, right)) return true
  const a = normalizeBoqDescription(left)
  const b = normalizeBoqDescription(right)
  if (!a || !b) return false
  const stripLead = (text) => text.replace(/^(?:[a-z]|i{1,3}|iv|vi{0,3})\s+/, "")
  const leftText = stripLead(a)
  const rightText = stripLead(b)
  let shared = 0
  const limit = Math.min(leftText.length, rightText.length)
  while (shared < limit && leftText[shared] === rightText[shared]) shared += 1
  // A PDF line often stops mid-word. Two finished lines that continue differently are not the same activity.
  if (shared >= 40) {
    const leftTail = leftText.slice(shared).trim()
    const rightTail = rightText.slice(shared).trim()
    if (!leftTail || !rightTail) return true
    return leftTail.startsWith(rightTail) || rightTail.startsWith(leftTail)
  }
  if (a.length < 24 || b.length < 24) return false
  const shorter = a.length <= b.length ? a : b
  const longer = shorter === a ? b : a
  const tail = shorter.slice(-32)
  if (tail.length < 20 || !longer.includes(tail)) return false
  const shortNumbers = descriptionNumbers(shorter)
  if (!shortNumbers) return true
  const longNumbers = new Set(descriptionNumbers(longer).split("|"))
  return shortNumbers.split("|").every((number) => longNumbers.has(number))
}

function isExtraOverDescription(text) {
  return /extra\s*-?\s*over/i.test(String(text ?? ""))
}

/** 1.6 and 1.6.1 are the same stored bill. 1.1.2 and 1.2.3 are not. */
function billsCompatible(rowBill, queryBill) {
  const row = normalizeBillNo(rowBill)
  const query = normalizeBillNo(queryBill)
  if (!query || !row) return true
  if (row === query) return true
  return query.startsWith(`${row}.`) || row.startsWith(`${query}.`)
}

/**
 * Every measurable bill line, in the uploaded BOQ order.
 * The same description under a different bill number stays. A second copy of the same line does not.
 */
export function listBoqBillLines(projectId) {
  const lines = []
  const seen = new Set()
  for (const boq of getProjectBoqs(projectId)) {
    for (const item of boq.items ?? []) {
      const description = String(item?.itemName ?? "").trim()
      const text = normalizeBoqDescription(description)
      if (!text) continue
      const heading = !isMeasurableBoqActivity(item)
      const identity = `${heading ? "heading" : "line"}\u0001${normalizeBillNo(item.itemNo)}\u0001${text}`
      if (seen.has(identity)) continue
      seen.add(identity)
      lines.push({
        ...item,
        boqId: item.boqId || boq.id,
        boqItemId: item.boqItemId || item.id,
        itemName: description,
        isBoqHeading: heading,
      })
    }
  }
  return lines
}

function boqItemPreferenceScore(item) {
  if (!item) return -1
  return (
    (String(item.itemNo ?? "").trim() ? 4 : 0) +
    (item.quantity != null && String(item.quantity).trim() !== "" ? 3 : 0) +
    (item.billRate != null || item.allowableRate != null || item.rate != null ? 2 : 0) +
    (String(item.unit ?? "").trim() ? 1 : 0) +
    Math.min(String(item.itemName ?? "").trim().length, 80) / 80
  )
}

export function listBoqAnalysisItems(projectId) {
  // One measurable activity per description — duplicate BOQ uploads must not create empty twin rows.
  const byDescription = new Map()
  for (const boq of getProjectBoqs(projectId)) {
    for (const item of boq.items ?? []) {
      if (!isMeasurableBoqActivity(item)) continue
      const description = String(item?.itemName ?? "").trim()
      const descKey = normalizeBoqDescription(description)
      if (!descKey) continue
      const next = {
        ...item,
        boqId: item.boqId || boq.id,
        boqItemId: item.boqItemId || item.id,
      }
      const previous = byDescription.get(descKey)
      const previousNo = String(previous?.itemNo ?? "").trim()
      const nextNo = String(next.itemNo ?? "").trim()
      // Keep the first bill number for a repeated description (1.1.2 stays ahead of 2.2).
      if (!previous || (!previousNo && (nextNo || boqItemPreferenceScore(next) >= boqItemPreferenceScore(previous)))) {
        byDescription.set(descKey, next)
      }
    }
  }
  return [...byDescription.values()]
}

/** Measurable BOQ line items for one uploaded file only (no section / Bill headings). */
export function listBoqAnalysisItemsForBoq(projectId, boqId) {
  const boq = getBoqById(projectId, boqId)
  if (!boq) return []
  return (boq.items ?? []).filter(
    (item) => normalizeBoqDescription(item?.itemName) && isMeasurableBoqActivity(item)
  )
}

/**
 * Build a Rate build-up table for one saved BOQ file — same shape as the live template.
 * Fills only from this project's stored build-ups, never from another project or global memory.
 */
export function buildRateBuildUpRowsForBoq(projectId, boqId) {
  const items = listBoqAnalysisItemsForBoq(projectId, boqId)
  if (items.length === 0) return []

  const localRows = readActualCostAnalysisRows(projectId)
  const localIndex = new Map()
  const legacyIndex = new Map()
  for (const row of localRows) {
    if (isPlantSubRow(row) || isGrandTotalRow(row)) continue
    const descriptionKey = normalizeBoqDescription(row?.activityDescription)
    if (!descriptionKey) continue
    const group = {
      main: row,
      plants: localRows.filter((item) => isPlantSubRow(item) && item.parentId === row.id),
      grand: localRows.find((item) => isGrandTotalRow(item) && item.parentId === row.id) ?? null,
    }
    if (row.boqId && row.boqItemId) {
      localIndex.set(`${row.boqId}::${row.boqItemId}`, group)
    } else {
      legacyIndex.set(`${String(row.billNo ?? "").trim()}::${descriptionKey}`, group)
    }
  }

  const merged = []

  for (const item of items) {
    const description = String(item.itemName ?? "").trim()
    const descriptionKey = normalizeBoqDescription(description)
    const sourceKey =
      item.boqId && item.boqItemId ? `${item.boqId}::${item.boqItemId}` : ""
    const local =
      localIndex.get(sourceKey) ??
      legacyIndex.get(`${String(item.itemNo ?? "").trim()}::${descriptionKey}`) ??
      null
    const localHasData =
      local &&
      (rowHasBuildUpInputs(local.main) ||
        (local.plants ?? []).some((plant) => rowHasBuildUpInputs(plant)) ||
        Boolean(local.grand))
    const empty = emptyActualCostAnalysisRow(item)
    const memoryGroup = !localHasData
      ? expandRateBuildUpMemoryGroup(projectId, item, empty.id)
      : null
    const source = localHasData ? local : memoryGroup
    let main = migrateMaterialCostFields({
      ...empty,
      ...(source?.main ?? {}),
      id: empty.id,
      boqId: String(item.boqId ?? "").trim(),
      boqItemId: String(item.boqItemId ?? item.id ?? "").trim(),
      activityDescription: description,
      unit: String(item.unit ?? source?.main?.unit ?? "").trim(),
      billNo: String(item.itemNo ?? "").trim() || String(source?.main?.billNo ?? "").trim(),
      parentId: undefined,
      isPlantSubRow: false,
      isGrandTotal: false,
    })
    if (!localHasData && !memoryGroup) {
      main = applyRateBuildUpMemoryToRow(projectId, main)
    }
    const plants = (source?.plants ?? []).map((plant, index) =>
      migrateMaterialCostFields({
        ...plant,
        id: `${main.id}-plant-${index}`,
        parentId: main.id,
        isPlantSubRow: true,
        isGrandTotal: false,
        activityDescription: description,
      })
    )

    if (plants.length > 0) {
      const unitKeep = String(main.unit ?? item.unit ?? "").trim()
      main = {
        ...stripRateFieldsFromRow(main),
        unit: unitKeep,
      }
    }
    merged.push(main)
    for (const plant of plants) merged.push(plant)
    if (plants.length > 0) {
      const grandSource = source?.grand
      merged.push(
        migrateMaterialCostFields(
          grandSource
            ? {
                ...grandSource,
                id: `aca-grand-${main.id}`,
                parentId: main.id,
                isGrandTotal: true,
                isPlantSubRow: false,
                activityDescription: "Grand total",
                unit: String(item.unit ?? "").trim(),
              }
            : createGrandTotalRow(main)
        )
      )
    }
  }

  return merged
}

export function resolveActualCostAnalysisRow(row, mode = RATE_BUILD_UP_MODE_MAIN) {
  const migrated = migrateMaterialCostFields(row)
  const fuelAllocated = numberFromRow(migrated, "fuelAllocated")
  const fuelPrice = numberFromRow(migrated, "fuelPrice")
  const plantHire = numberFromRow(migrated, "plantHire")
  const laborCost = numberFromRow(migrated, "laborCost")
  const materialQty = numberFromRow(migrated, "materialQty")
  const unitPrice = numberFromRow(migrated, "unitPrice")
  // Material cost = material qty × unit price (rolls into total with plant + labour).
  const materialCost =
    materialQty != null && unitPrice != null
      ? roundMaterialAmount(materialQty * unitPrice)
      : materialQty == null && unitPrice != null
        ? unitPrice
        : null
  const production = numberFromRow(migrated, "production")
  const fuelCost = calculateFuelCost(fuelAllocated, fuelPrice)
  // Plant cost = fuel cost + plant hire (feeds Head QS Overview rates).
  const plantCost = calculateDailyPlantCost(fuelCost, plantHire)
  const totalCost = costTotal([laborCost, plantCost, materialCost])
  const actualRate = calculateDailyRate(totalCost, production)
  const overheadPercent = numberFromRow(migrated, "overheads")
  const profitPercent = numberFromRow(migrated, "profit")
  const allowablePercent = numberFromRow(migrated, "allowablePercentage")
  const priced = commercialRates({
    mode,
    totalCost,
    production,
    actualRate,
    overheadPercent,
    profitPercent,
    allowablePercent,
  })
  const overheadsAmount = priced.overheadsAmount ?? percentOf(totalCost, overheadPercent)
  const profitAmount = priced.profitAmount ?? percentOf(totalCost, profitPercent)

  return {
    ...migrated,
    resolvedFuelAllocated: fuelAllocated,
    resolvedFuelPrice: fuelPrice,
    resolvedPlantHire: plantHire,
    resolvedPlantCost: plantCost,
    resolvedLaborCost: laborCost,
    resolvedMaterialQty: materialQty,
    resolvedUnitPrice: unitPrice,
    resolvedMaterialCost: materialCost,
    resolvedProduction: production,
    fuelCost: fuelCost ?? null,
    plantCost: plantCost ?? null,
    materialCost: materialCost ?? null,
    totalCost: totalCost ?? null,
    actualCost: totalCost ?? null,
    rate: actualRate,
    overheadsAmount,
    profitAmount,
    billRate: priced.billRate,
    billCost: priced.billCost,
    allowableRate: priced.allowableRate,
    allowableCost: priced.allowableCost,
  }
}

const PRESERVED_BUILD_UP_FIELDS = [
  "activityDescription",
  "billNo",
  "plantName",
  "fuelAllocated",
  "fuelPrice",
  "plantHire",
  "laborCost",
  "materialDescription",
  "materialUnit",
  "materialQty",
  "unitPrice",
  "unit",
  "production",
  "overheads",
  "profit",
  "allowablePercentage",
  "details",
]

/**
 * Copy every filled cell from the saved template onto the merged rows.
 * A blank can be filled from the BOQ. A cell the user already entered is put back as they left it.
 */
export function preserveEnteredBuildUpCells(storedRows, mergedRows) {
  const stored = sanitizeActualCostAnalysisRows(Array.isArray(storedRows) ? storedRows : [])
  const merged = sanitizeActualCostAnalysisRows(Array.isArray(mergedRows) ? mergedRows : []).map((row) => ({ ...row }))
  const byId = new Map(merged.filter((row) => row?.id).map((row) => [row.id, row]))

  for (const saved of stored) {
    if (!saved?.id) continue
    let target = byId.get(saved.id)
    if (!target) {
      // The bill sequence already decided which rows exist. Do not put a second copy back.
      if (!saved.userAdded || isPlantSubRow(saved) || isGrandTotalRow(saved)) continue
      target = { ...saved }
      merged.push(target)
      byId.set(saved.id, target)
      continue
    }
    for (const key of PRESERVED_BUILD_UP_FIELDS) {
      const savedValue = String(saved[key] ?? "").trim()
      if (!savedValue) continue
      // The bill number on the merged row is the bill's own number. Do not put an old number back.
      if (key === "billNo" && String(target[key] ?? "").trim()) continue
      target[key] = saved[key]
      // Copy a cleared formula too, so an old formula cannot keep showing its old result.
      target[`${key}Formula`] = saved[`${key}Formula`] ?? ""
    }
  }
  return merged
}

let sanitizedAcaCache = { projectId: "", raw: null, rows: [] }

export function readActualCostAnalysisRows(projectId) {
  if (!projectId) return []
  const raw =
    typeof window === "undefined" ? null : getGroveItem(ACTUAL_COST_ANALYSIS_STORAGE_KEY)
  if (
    sanitizedAcaCache.projectId === projectId &&
    sanitizedAcaCache.raw === raw &&
    Array.isArray(sanitizedAcaCache.rows)
  ) {
    return sanitizedAcaCache.rows
  }
  const stored = readStore()[projectId]
  const rows = sanitizeActualCostAnalysisRows(Array.isArray(stored) ? stored : [])
  sanitizedAcaCache = { projectId, raw, rows }
  return rows
}

export function saveActualCostAnalysisRows(projectId, rows, { remember = true, syncBoq = false } = {}) {
  if (!projectId || typeof window === "undefined") return Promise.resolve()
  const store = readStore()
  store[projectId] = sanitizeActualCostAnalysisRows(rows)
  const writePromise = writeStore(store)
  if (remember) {
    Promise.resolve(rememberRateBuildUpRows(projectId, rows)).catch(() => {})
  }
  if (syncBoq) {
    syncBoqRatesFromBuildUp(projectId)
  }
  return writePromise
}

/** Count non-empty user/cost fields so merges never replace richer rows with empties. */
export function rateBuildUpRowFillScore(row) {
  if (!row || typeof row !== "object") return 0
  const keys = [
    "production",
    "laborCost",
    "fuelAllocated",
    "fuelPrice",
    "plantHire",
    "plantName",
    "materialDescription",
    "materialQty",
    "unitPrice",
    "overheads",
    "profit",
    "allowablePercentage",
    "unit",
    "materialUnit",
    "activityDescription",
  ]
  let score = 0
  for (const key of keys) {
    const text = String(row[key] ?? "").trim()
    if (text && text !== "—") score += 1
    if (isFormula(row[`${key}Formula`])) score += 1
  }
  return score
}

export function rateBuildUpRowsFillScore(rows = []) {
  return (rows ?? []).reduce((sum, row) => sum + rateBuildUpRowFillScore(row), 0)
}

/** Same plant + material + unit is one resource line. Clones collapse to the fuller row. */
export function buildUpResourceLineKey(row) {
  return [
    normalizeBoqDescription(row?.plantName),
    normalizeBoqDescription(row?.materialDescription),
    normalizeBoqDescription(row?.materialUnit),
  ].join("\u0001")
}

function plantRowSignature(row) {
  return [
    String(row?.parentId ?? ""),
    normalizeBoqDescription(row?.plantName),
    String(row?.fuelAllocated ?? "").trim(),
    String(row?.plantHire ?? "").trim(),
    String(row?.laborCost ?? "").trim(),
    normalizeBoqDescription(row?.materialDescription),
    String(row?.materialQty ?? "").trim(),
    String(row?.unitPrice ?? "").trim(),
  ].join("\u0001")
}

function nextUniqueRowId(base, used) {
  const root = String(base || "aca-row")
  if (!used.has(root)) return root
  let next = `${root}-copy`
  let n = 2
  while (used.has(next)) {
    next = `${root}-copy-${n}`
    n += 1
  }
  return next
}

/**
 * Keep each rate build-up row on its own activity, and give every row a unique id.
 * A plant copied onto the wrong bill line, or saved twice under one id, must not stay.
 */
export function sanitizeActualCostAnalysisRows(rows = []) {
  const list = (rows ?? []).filter(Boolean).map((row) => ({ ...row }))
  const mainIds = list
    .filter((row) => row?.id && !row.isBoqHeading && !isPlantSubRow(row) && !isGrandTotalRow(row))
    .map((row) => String(row.id))
    .sort((left, right) => right.length - left.length)

  const ownerId = (row) => {
    const id = String(row?.id ?? "")
    if (!id) return ""
    for (const mainId of mainIds) {
      if (id === `aca-grand-${mainId}` || id.startsWith(`${mainId}-`)) return mainId
    }
    return ""
  }

  for (const row of list) {
    if (!isPlantSubRow(row) && !isGrandTotalRow(row)) continue
    const owner = ownerId(row)
    if (owner && String(row.parentId ?? "") !== owner) row.parentId = owner
  }

  const collapsed = []
  const seenExact = new Set()
  for (const row of list) {
    if (!isPlantSubRow(row) && !isGrandTotalRow(row)) {
      collapsed.push(row)
      continue
    }
    const key = `${row.id ?? ""}\u0001${plantRowSignature(row)}`
    if (seenExact.has(key)) continue
    seenExact.add(key)
    collapsed.push(row)
  }

  const byId = new Map()
  for (const row of collapsed) {
    const id = String(row?.id ?? "")
    if (!id) continue
    if (!byId.has(id)) byId.set(id, [])
    byId.get(id).push(row)
  }

  const kept = new Set()
  const plantNamesByParent = new Map()

  const rememberPlant = (row) => {
    if (!isPlantSubRow(row)) return
    const name = normalizeBoqDescription(row.plantName)
    if (!name) return
    const names = plantNamesByParent.get(row.parentId) || new Set()
    names.add(name)
    plantNamesByParent.set(row.parentId, names)
  }

  for (const row of collapsed) {
    const id = String(row?.id ?? "")
    if (!id || (byId.get(id) || []).length <= 1) {
      kept.add(row)
      rememberPlant(row)
    }
  }

  for (const [id, group] of byId) {
    if (group.length < 2) continue
    const owner = ownerId(group[0])
    let chosen = owner ? group.filter((row) => String(row.parentId ?? "") === owner) : group
    if (chosen.length === 0) chosen = group
    const fresh = chosen.filter((row) => {
      if (!isPlantSubRow(row)) return true
      const name = normalizeBoqDescription(row.plantName)
      const existing = plantNamesByParent.get(row.parentId)
      return !(name && existing?.has(name))
    })
    const selected = fresh.length > 0 ? fresh : chosen.slice(0, 1)
    const seenParent = new Set()
    for (const row of selected) {
      const parentKey = String(row.parentId ?? "")
      if (seenParent.has(parentKey)) continue
      seenParent.add(parentKey)
      kept.add(row)
      rememberPlant(row)
    }
  }

  const result = []
  const usedIds = new Set()
  for (const row of collapsed) {
    if (!kept.has(row)) continue
    const next = { ...row }
    next.id = nextUniqueRowId(next.id, usedIds)
    usedIds.add(next.id)
    result.push(next)
  }
  return result
}

export function dedupeBuildUpResourceRows(rows = []) {
  const seen = new Map()
  const ordered = []
  for (const row of rows ?? []) {
    if (!row) continue
    const key = buildUpResourceLineKey(row)
    if (!key.replace(/\u0001/g, "")) {
      ordered.push(row)
      continue
    }
    const previous = seen.get(key)
    if (!previous) {
      seen.set(key, row)
      ordered.push(row)
      continue
    }
    if (buildUpCellsConflict(previous, row)) {
      ordered.push(row)
      continue
    }
    const merged = mergeRateBuildUpRowsRicher([previous], [row])[0] || previous
    const kept = { ...merged, id: previous.id, parentId: previous.parentId }
    const index = ordered.indexOf(previous)
    if (index >= 0) ordered[index] = kept
    seen.set(key, kept)
  }
  return ordered
}

function buildUpCellsConflict(left, right) {
  const keys = [
    "plantName",
    "fuelAllocated",
    "fuelPrice",
    "plantHire",
    "laborCost",
    "materialDescription",
    "materialUnit",
    "materialQty",
    "unitPrice",
    "unit",
    "production",
    "overheads",
    "profit",
    "allowablePercentage",
  ]
  return keys.some((key) => {
    const a = String(left?.[key] ?? "").trim()
    const b = String(right?.[key] ?? "").trim()
    if (!a || !b || a === b) return false
    const aNumber = numberFrom(a)
    const bNumber = numberFrom(b)
    if (aNumber != null && bNumber != null && aNumber === bNumber) return false
    return true
  })
}

/** Field-level merge: never let an empty cell overwrite a filled one. */
export function mergeRateBuildUpRowsRicher(existingRows = [], incomingRows = []) {
  const left = Array.isArray(existingRows) ? existingRows : []
  const right = Array.isArray(incomingRows) ? incomingRows : []
  if (left.length === 0) return right
  if (right.length === 0) return left

  const mergeRow = (a, b) => {
    if (!a) return b
    if (!b) return a
    const out = { ...b, ...a }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const av = a[key]
      const bv = b[key]
      const aEmpty = av == null || String(av).trim() === "" || String(av).trim() === "—"
      const bEmpty = bv == null || String(bv).trim() === "" || String(bv).trim() === "—"
      if (aEmpty && !bEmpty) out[key] = bv
      else if (!aEmpty && bEmpty) out[key] = av
      else if (!aEmpty && !bEmpty) {
        // The row already on the template wins. A merge must not replace what was entered.
        out[key] = av
      }
    }
    return out
  }

  const byId = new Map()
  for (const row of right) {
    if (row?.id) byId.set(String(row.id), row)
  }
  for (const row of left) {
    if (!row?.id) continue
    const id = String(row.id)
    byId.set(id, mergeRow(row, byId.get(id)))
  }

  const seen = new Set()
  const merged = []
  for (const row of left) {
    const id = row?.id != null ? String(row.id) : null
    if (!id) {
      merged.push(row)
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    merged.push(byId.get(id))
  }
  for (const row of right) {
    const id = row?.id != null ? String(row.id) : null
    if (!id || seen.has(id)) continue
    seen.add(id)
    merged.push(row)
  }
  return merged
}

const BUILD_UP_ENTRY_KEYS = [
  "plantName",
  "fuelAllocated",
  "fuelPrice",
  "plantHire",
  "plantCost",
  "laborCost",
  "materialDescription",
  "materialUnit",
  "materialQty",
  "unitPrice",
  "materialCost",
  "unit",
  "production",
  "overheads",
  "profit",
  "allowablePercentage",
]

function rowHasBuildUpInputs(row) {
  if (!row) return false
  return BUILD_UP_ENTRY_KEYS.some((key) => String(row[key] ?? "").trim() !== "")
}

const BUILD_UP_FIGURE_KEYS = [
  "fuelAllocated",
  "fuelPrice",
  "plantHire",
  "laborCost",
  "materialQty",
  "unitPrice",
  "production",
  "overheads",
  "profit",
  "allowablePercentage",
]

/** Cost, quantity, or formula. A unit or plant name on its own is not a saved build-up. */
function rowHasBuildUpFigures(row) {
  if (!row) return false
  return BUILD_UP_FIGURE_KEYS.some(
    (key) => String(row[key] ?? "").trim() !== "" || isFormula(row[`${key}Formula`])
  )
}

/** Copy remembered plant, material, unit, and cost cells into blanks only. */
function fillBlankBuildUpFields(row, memory) {
  if (!row || !memory) return row
  const next = { ...row }
  for (const key of BUILD_UP_ENTRY_KEYS) {
    if (String(next[key] ?? "").trim()) continue
    if (!String(memory[key] ?? "").trim()) continue
    next[key] = memory[key]
    const formulaKey = `${key}Formula`
    if (!String(next[formulaKey] ?? "").trim() && String(memory[formulaKey] ?? "").trim()) {
      next[formulaKey] = memory[formulaKey]
    }
  }
  return next
}

export function mergeActualCostAnalysisWithBoq(projectId, currentRows = readActualCostAnalysisRows(projectId)) {
  const mainsById = new Map()
  const mainsBySourceItem = new Map()
  const plantSubs = []
  const grandTotals = []
  const claimedMainIds = new Set()

  for (const row of sanitizeActualCostAnalysisRows(currentRows ?? []).map(migrateMaterialCostFields)) {
    if (isGrandTotalRow(row)) {
      grandTotals.push(row)
      continue
    }
    if (isPlantSubRow(row)) {
      plantSubs.push(row)
      continue
    }
    if (row?.id) mainsById.set(row.id, row)
    const sourceKey = row.boqId && row.boqItemId ? `${row.boqId}::${row.boqItemId}` : ""
    if (sourceKey) mainsBySourceItem.set(sourceKey, row)
  }

  const billLines = listBoqBillLines(projectId)
  const billNumberCount = new Map()
  for (const line of billLines) {
    if (line.isBoqHeading) continue
    const bill = normalizeBillNo(line.itemNo)
    if (!bill) continue
    billNumberCount.set(bill, (billNumberCount.get(bill) || 0) + 1)
  }

  const merged = []
  for (const item of billLines) {
    const description = String(item.itemName ?? "").trim()
    if (item.isBoqHeading) {
      merged.push({
        id: `boq-heading-${item.boqId || "boq"}-${item.boqItemId || item.id}`,
        billNo: String(item.itemNo ?? "").trim(),
        activityDescription: description,
        isBoqHeading: true,
        boqId: String(item.boqId ?? "").trim(),
        boqItemId: String(item.boqItemId ?? item.id ?? "").trim(),
        isPlantSubRow: false,
        isGrandTotal: false,
        parentId: undefined,
      })
      continue
    }
    const sourceKey =
      item.boqId && (item.boqItemId || item.id)
        ? `${item.boqId}::${item.boqItemId || item.id}`
        : ""
    const bill = normalizeBillNo(item.itemNo)
    const unclaimed = () =>
      [...mainsById.values()].filter((row) => row?.id && !claimedMainIds.has(row.id))
    const found = []
    const remember = (row) => {
      if (!row?.id || claimedMainIds.has(row.id)) return
      if (found.some((itemRow) => itemRow.id === row.id)) return
      found.push(row)
    }
    remember(sourceKey ? mainsBySourceItem.get(sourceKey) : null)
    const uploadedKey = normalizeBoqDescription(description)
    for (const row of unclaimed()) {
      if (row.isBoqHeading) continue
      const sameText =
        activityTextsMatch(row.activityDescription, description) ||
        activityTextsMatch(row.boqSourceDescription, description)
      if (!sameText || !billsCompatible(row.billNo, item.itemNo)) continue
      remember(row)
    }
    if (found.length === 0 && bill && billNumberCount.get(bill) === 1) {
      for (const row of unclaimed()) {
        if (row.isBoqHeading) continue
        if (normalizeBillNo(row.billNo) === bill) remember(row)
      }
    }
    // A saved build-up whose bill number is stale still belongs on the only line with that description.
    if (found.length === 0 && uploadedKey && descriptionCount(billLines, uploadedKey) === 1) {
      for (const row of unclaimed()) {
        if (row.isBoqHeading) continue
        const editedKey = normalizeBoqDescription(row.activityDescription)
        const sourceTextKey = normalizeBoqDescription(row.boqSourceDescription)
        if (editedKey === uploadedKey || sourceTextKey === uploadedKey) remember(row)
      }
    }
    const groupScore = (row) => {
      const kids = plantSubs.filter((sub) => sub.parentId === row.id)
      return (
        rateBuildUpRowFillScore(row) +
        kids.reduce((sum, kid) => sum + rateBuildUpRowFillScore(kid), 0)
      )
    }
    found.sort((a, b) => {
      // The PDF copy is the rate build-up. An older saved copy of the same line must not win.
      const aPdf = String(a.id).startsWith("pdf-") ? 1 : 0
      const bPdf = String(b.id).startsWith("pdf-") ? 1 : 0
      if (aPdf !== bPdf) return bPdf - aPdf
      const aBill = normalizeBillNo(a.billNo) === bill ? 1 : 0
      const bBill = normalizeBillNo(b.billNo) === bill ? 1 : 0
      if (aBill !== bBill) return bBill - aBill
      const aText = sameBillLineText(a.activityDescription, description) ? 1 : 0
      const bText = sameBillLineText(b.activityDescription, description) ? 1 : 0
      if (aText !== bText) return bText - aText
      return groupScore(b) - groupScore(a)
    })
    let existing = found[0] || null
    const absorbedIds = []
    for (const other of found.slice(1)) {
      const winnerIsPdf = String(existing?.id || "").startsWith("pdf-")
      const otherIsPdf = String(other.id).startsWith("pdf-")
      // A second copy is hidden. Do not mix its plant lines into the copy that stays,
      // or the bill rate on screen stops matching project to date.
      if (!winnerIsPdf && !otherIsPdf) {
        const previousId = existing?.id
        existing = mergeRateBuildUpRowsRicher([existing], [other])[0] || existing
        if (existing && previousId && existing.id !== previousId) existing = { ...existing, id: previousId }
        if (existing?.id) {
          for (const plant of plantSubs) {
            if (plant.parentId === other.id) plant.parentId = existing.id
          }
          for (const grand of grandTotals) {
            if (grand.parentId === other.id) grand.parentId = existing.id
          }
        }
      }
      absorbedIds.push(other.id)
      claimedMainIds.add(other.id)
    }
    if (existing?.id) claimedMainIds.add(existing.id)

    const empty = emptyActualCostAnalysisRow({ ...item, itemName: description })
    const memoryGroup = expandRateBuildUpMemoryGroup(
      projectId,
      item,
      existing?.id || item.id || empty.id
    )
    const existingKids = existing?.id
      ? plantSubs.filter((sub) => sub.parentId === existing.id)
      : []
    const existingHasFigures =
      rowHasBuildUpFigures(existing) || existingKids.some((kid) => rowHasBuildUpFigures(kid))
    // Memory fills a blank line. A cell already saved on this bill line always wins.
    const kept = {}
    for (const [field, value] of Object.entries(existing ?? {})) {
      if (value == null || String(value).trim() === "") continue
      kept[field] = value
    }
    const base = migrateMaterialCostFields({
      ...empty,
      ...(!existingHasFigures ? memoryGroup?.main ?? {} : {}),
      ...kept,
      id: existing?.id || item.id || empty.id,
      boqId: String(item.boqId ?? "").trim(),
      boqItemId: String(item.boqItemId ?? item.id ?? "").trim(),
      activityDescription: (() => {
        const keptDescription = String(kept.activityDescription || "").trim()
        const sourceDescription = String(kept.boqSourceDescription ?? "").trim()
        const editedAway =
          Boolean(keptDescription) && Boolean(sourceDescription) && keptDescription !== sourceDescription
        return editedAway ? keptDescription : description || keptDescription
      })(),
      boqSourceDescription: description || String(kept.boqSourceDescription ?? "").trim(),
      unit:
        String(kept.unit ?? "").trim() ||
        String((existing ? item.unit : item.unit ?? memoryGroup?.main?.unit) ?? "").trim(),
      // Daily production is never the BOQ cumulative quantity — keep what the user entered.
      production: String(
        kept.production ??
          (!existingHasFigures ? memoryGroup?.main?.production : "") ??
          ""
      ).trim(),
      parentId: undefined,
      isPlantSubRow: false,
      userAdded: Boolean(existing?.userAdded || item.userAdded),
      isGrandTotal: false,
      billNo: String(item.itemNo ?? "").trim() || String(kept.billNo ?? "").trim(),
    })

    const withMemory =
      existing || memoryGroup ? base : applyRateBuildUpMemoryToRow(projectId, base)
    const zimBuild = getZimBuildSuggestion(description)
    const parentIds = new Set([existing?.id, withMemory.id, ...absorbedIds].filter(Boolean))
    let kids = plantSubs.filter((sub) => parentIds.has(sub.parentId))
    const rememberedPlants = existingHasFigures ? [] : memoryGroup?.plants ?? []
    if ((kids.length === 0 || kids.every((kid) => !rowHasBuildUpFigures(kid))) && rememberedPlants.length) {
      kids = rememberedPlants
    } else if (rememberedPlants.length) {
      kids = kids.map((kid, index) =>
        fillBlankBuildUpFields(
          kid,
          rememberedPlants.find(
            (plant) =>
              normalizeBoqDescription(plant.plantName) &&
              normalizeBoqDescription(plant.plantName) === normalizeBoqDescription(kid.plantName)
          ) || rememberedPlants[index]
        )
      )
    }
    kids = dedupeBuildUpResourceRows(kids)

    let existingGrand =
      kids.length > 0
        ? grandTotals.find(
            (grand) =>
              grand.parentId === (existing?.id || withMemory.id) ||
              grand.parentId === withMemory.id ||
              (existing?.id && grand.parentId === existing.id)
          ) ?? null
        : null
    if (!existingGrand && kids.length > 0 && memoryGroup?.grand) {
      existingGrand = memoryGroup.grand
    }

    let main = {
      ...withMemory,
      zimBuildSuggestion: zimBuild,
      parentId: undefined,
      isPlantSubRow: false,
      isGrandTotal: false,
      unit: String(withMemory.unit ?? item.unit ?? "").trim(),
    }
    // Never wipe entered rate fields during merge — plant mode keeps values on main + Grand total.
    merged.push(main)

    for (const kid of kids) {
      merged.push(
        migrateMaterialCostFields({
          ...kid,
          parentId: main.id,
          isPlantSubRow: true,
          isGrandTotal: false,
          activityDescription:
            String(withMemory.activityDescription ?? "").trim() ||
            description ||
            kid.activityDescription,
        })
      )
    }

    if (kids.length > 0) {
      let grand = existingGrand
        ? migrateMaterialCostFields({
            ...existingGrand,
            parentId: main.id,
            isGrandTotal: true,
            isPlantSubRow: false,
            activityDescription: "Grand total",
            unit: String(item.unit ?? existingGrand.unit ?? main.unit ?? "").trim(),
          })
        : createGrandTotalRow({ ...main, ...withMemory, unit: main.unit })
      // Never lose rate fields: copy from main/memory when grand cell is empty.
      for (const key of ["production", "overheads", "profit", "allowablePercentage", "unit"]) {
        const formulaKey = `${key}Formula`
        if (!String(grand[key] ?? "").trim() && String(main[key] ?? "").trim()) {
          grand = { ...grand, [key]: main[key] }
          if (main[formulaKey]) grand = { ...grand, [formulaKey]: main[formulaKey] }
        }
        if (!String(grand[key] ?? "").trim() && String(withMemory[key] ?? "").trim()) {
          grand = { ...grand, [key]: withMemory[key] }
          if (withMemory[formulaKey]) grand = { ...grand, [formulaKey]: withMemory[formulaKey] }
        }
      }
      merged.push(grand)
    }
  }

  // The sheet follows the uploaded BOQ. A leftover OCR copy after the last bill line is not appended.
  // A row the user added on this sheet stays, even when it is not on the BOQ.
  for (const [id, row] of mainsById) {
    if (claimedMainIds.has(id)) continue
    if (!row.userAdded) continue
    const kidsPreview = plantSubs.filter((sub) => sub.parentId === id)
    const hasEntered =
      row.userAdded ||
      rowHasBuildUpInputs(row) ||
      kidsPreview.some((kid) => rowHasBuildUpInputs(kid))
    if (!hasEntered) continue
    const grandPreview = grandTotals.find((item) => item.parentId === id) ?? null
    const kids = kidsPreview
    const grand = grandPreview
    merged.push({
      ...migrateMaterialCostFields(row),
      parentId: undefined,
      isPlantSubRow: false,
      isGrandTotal: false,
    })
    for (const kid of kids) {
      merged.push(
        migrateMaterialCostFields({
          ...kid,
          parentId: id,
          isPlantSubRow: true,
          isGrandTotal: false,
        })
      )
    }
    if (grand) {
      merged.push(
        migrateMaterialCostFields({
          ...grand,
          parentId: id,
          isGrandTotal: true,
          isPlantSubRow: false,
          activityDescription: "Grand total",
        })
      )
    }
  }

  return sanitizeActualCostAnalysisRows(merged)
}

function sumResolvedField(resolvedRows, key) {
  let any = false
  let total = 0
  for (const row of resolvedRows) {
    const value = row?.[key]
    if (value == null || value === "") continue
    const number = Number(value)
    if (!Number.isFinite(number)) continue
    any = true
    total += number
  }
  return any ? roundMaterialAmount(total) : null
}

/** Sum cost rows and apply production / OH / profit from Grand total (or parent). */
export function resolveRateBuildUpGroup(parentRow, plantRows = [], grandTotalRow = null, mode = RATE_BUILD_UP_MODE_MAIN) {
  const group = [parentRow, ...(plantRows ?? [])].filter(Boolean)
  if (group.length === 0) return null
  const resolved = group.map((row) => resolveActualCostAnalysisRow(row, mode))
  const totalCost = sumResolvedField(resolved, "totalCost")
  const plantCost = sumResolvedField(resolved, "plantCost")
  const laborCost = sumResolvedField(resolved, "resolvedLaborCost")
  const materialCost = sumResolvedField(resolved, "resolvedMaterialCost")
  const rateSource = grandTotalRow || parentRow
  const rateNumber = (key) => {
    const onGrand = grandTotalRow ? numberFromRow(grandTotalRow, key) : null
    if (onGrand != null) return onGrand
    return numberFromRow(parentRow, key)
  }
  const production = rateNumber("production")
  const actualRate = calculateDailyRate(totalCost, production)

  const head = resolved[0]
  const overheadPercent = rateNumber("overheads")
  const profitPercent = rateNumber("profit")
  const allowablePercent = rateNumber("allowablePercentage")
  const priced = commercialRates({
    mode,
    totalCost,
    production,
    actualRate,
    overheadPercent,
    profitPercent,
    allowablePercent,
  })

  return {
    ...head,
    ...(grandTotalRow ?? {}),
    activityDescription: grandTotalRow ? "Grand total" : head.activityDescription,
    unit: String(rateSource?.unit ?? head.unit ?? "").trim(),
    plantCost,
    laborCost,
    materialCost,
    resolvedLaborCost: laborCost,
    resolvedMaterialCost: materialCost,
    resolvedPlantCost: plantCost,
    totalCost,
    actualCost: totalCost,
    rate: actualRate,
    billRate: priced.billRate,
    billCost: priced.billCost,
    allowableRate: priced.allowableRate,
    allowableCost: priced.allowableCost,
    resolvedProduction: production,
    fuelCost: null,
  }
}

/** Display resolver for the Grand total row. */
export function resolveGrandTotalRow(grandRow, costRows = [], mode = RATE_BUILD_UP_MODE_MAIN) {
  return resolveRateBuildUpGroup(
    costRows[0] ?? grandRow,
    costRows.slice(1),
    grandRow,
    mode
  )
}

function descriptionsRelated(a, b) {
  const left = normalizeBoqDescription(a)
  const right = normalizeBoqDescription(b)
  if (!left || !right) return false
  if (left === right) return true
  const shorter = left.length <= right.length ? left : right
  const longer = shorter === left ? right : left
  // A short heading must not inherit a longer activity's build-up.
  if (shorter.length < 24 || !longer.startsWith(shorter)) return false
  return true
}

function resolveBuildUpCandidate(rows, parent, mode = RATE_BUILD_UP_MODE_MAIN) {
  // The sheet shows one line when the same plant was saved twice. The rate has to use that line once.
  const plants = dedupeBuildUpResourceRows(
    rows.filter((item) => isPlantSubRow(item) && item.parentId === parent.id)
  )
  const grand = rows.find((item) => isGrandTotalRow(item) && item.parentId === parent.id) ?? null
  const resolved = resolveRateBuildUpGroup(parent, plants, grand, mode)
  const score =
    (resolved?.billRate != null ? 1000 : 0) +
    (resolved?.actualRate != null ? 100 : 0) +
    (resolved?.allowableRate != null ? 10 : 0) +
    plants.length * 3 +
    (grand ? 2 : 0)
  return { resolved, score }
}

function groupFillScore(rows, parent) {
  const plants = rows.filter((item) => isPlantSubRow(item) && item.parentId === parent?.id)
  const grand = rows.find((item) => isGrandTotalRow(item) && item.parentId === parent?.id)
  return (
    rateBuildUpRowFillScore(parent) +
    plants.reduce((sum, plant) => sum + rateBuildUpRowFillScore(plant), 0) +
    (grand ? rateBuildUpRowFillScore(grand) : 0)
  )
}

/** The PDF row whose bill number matches is the rate the sheet shows. */
function preferredBuildUpParents(parents, queryBill) {
  const list = parents || []
  const pdfs = list.filter((parent) => String(parent?.id || "").startsWith("pdf-"))
  const pool = pdfs.length > 0 ? pdfs : list
  if (!queryBill) return pool
  const exact = pool.filter((parent) => rateBuildUpBillKey(parent?.billNo) === queryBill)
  return exact.length > 0 ? exact : pool
}

function bestBuildUpResolution(rows, mode, parents) {
  let best = null
  let bestRank = -1
  for (const parent of parents || []) {
    const candidate = resolveBuildUpCandidate(rows, parent, mode)
    const rank =
      groupFillScore(rows, parent) * 10 +
      (String(parent?.id || "").startsWith("pdf-") ? 100000 : 0)
    if (!best || rank > bestRank) {
      best = candidate
      bestRank = rank
    }
  }
  return best?.resolved ?? null
}

function ratesFromResolved(resolved) {
  if (!resolved) return null
  return {
    actualRate: resolved.rate ?? null,
    billRate: resolved.billRate ?? null,
    allowableRate: resolved.allowableRate ?? null,
    // Cost of the quantities in the rate build-up. Do not scale this by another production.
    totalCost: resolved.totalCost ?? null,
    buildProduction: resolved.resolvedProduction ?? null,
  }
}

function ratesFromMemoryDescription(projectId, description, billNo = "") {
  const group = expandRateBuildUpMemoryGroup(
    projectId,
    { itemName: description, itemNo: billNo, billNo },
    "mem-rates"
  )
  if (!group) return null
  return ratesFromResolved(
    resolveRateBuildUpGroup(
      { ...group.main, activityDescription: description },
      group.plants,
      group.grand,
      readRateBuildUpMode(projectId)
    )
  )
}

function rateBuildUpBillKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/\.+$/, "")
    .toLowerCase()
}

function activityRateMatchScore(buildUpDescription, queryDescription) {
  const buildUp = normalizeBoqDescription(buildUpDescription)
  const query = normalizeBoqDescription(queryDescription)
  if (!buildUp || !query) return -1
  if (buildUp === query) return 100
  const stripLead = (text) => text.replace(/^(?:[a-z]|i{1,3}|iv|vi{0,3})\s+/, "")
  if (stripLead(buildUp) === stripLead(query)) return 90
  // "i) Cutting operations" is the name at the end of the long bill line.
  if (buildUp.length >= 12 && (query.endsWith(buildUp) || buildUp.endsWith(query))) return 80
  // 100mm and 200mm do not share a rate. The closing words have to match as well.
  if (descriptionNumbers(buildUp) !== descriptionNumbers(query)) return -1
  const buildUpBody = stripLead(buildUp)
  const queryBody = stripLead(query)
  const limit = Math.min(buildUpBody.length, queryBody.length)
  let shared = 0
  while (shared < limit && buildUpBody[shared] === queryBody[shared]) shared += 1
  if (shared < 40) return -1
  const ending = (buildUpBody.length <= queryBody.length ? buildUpBody : queryBody).slice(-18)
  if (ending.length >= 12 && buildUpBody.includes(ending) && queryBody.includes(ending)) return 60
  return -1
}

function displayedRateForParent(rows, parent) {
  const plants = rows.filter((item) => isPlantSubRow(item) && item.parentId === parent.id)
  const grand = rows.find((item) => isGrandTotalRow(item) && item.parentId === parent.id) ?? null
  // Same resolver the rate build-up grid uses, so the actual-rate column is copied as shown.
  const resolved =
    grand || plants.length
      ? resolveGrandTotalRow(grand || parent, [parent, ...plants])
      : resolveActualCostAnalysisRow(parent)
  const rate = resolved?.rate
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 ? rate : null
}

/**
 * One pass over the rate build-up. Each filled activity keeps the actual rate
 * shown in that column. Call this once per sheet, then look up by description.
 */
export function indexDisplayedBuildUpActualRates(projectId) {
  if (!projectId || typeof window === "undefined") return []
  const rows = readActualCostAnalysisRows(projectId)
  const mains = rows.filter((item) => !isPlantSubRow(item) && !isGrandTotalRow(item))
  const indexed = []
  for (const parent of mains) {
    const description = String(parent.activityDescription || "").trim()
    if (!description) continue
    const rate = displayedRateForParent(rows, parent)
    if (rate == null) continue
    indexed.push({
      description,
      bill: rateBuildUpBillKey(parent.billNo),
      pdf: String(parent.id || "").startsWith("pdf-"),
      rate,
    })
  }
  return indexed
}

/** Actual rate shown on the rate build-up for this activity description. */
export function lookupDisplayedBuildUpActualRate(index, description, billNo = "") {
  const needle = normalizeBoqDescription(description)
  if (!needle || !Array.isArray(index) || index.length === 0) return null
  const bill = rateBuildUpBillKey(billNo)
  let best = null
  let bestScore = -1
  for (const item of index) {
    const matched = activityRateMatchScore(item.description, description)
    if (matched < 0) continue
    const exactBill = Boolean(bill) && item.bill === bill
    const score = matched * 10 + (exactBill ? 5 : 0) + (item.pdf ? 1 : 0)
    if (score > bestScore) {
      best = item.rate
      bestScore = score
    }
  }
  return best
}

export function displayedBuildUpActualRate(projectId, description, billNo = "") {
  return lookupDisplayedBuildUpActualRate(
    indexDisplayedBuildUpActualRates(projectId),
    description,
    billNo
  )
}

let rateLookupBatch = null

/** Reuses rate build-up lookups while one report is being built. */
export function withRateBuildUpLookupCache(run) {
  if (rateLookupBatch) return run()
  rateLookupBatch = new Map()
  try {
    return run()
  } finally {
    rateLookupBatch = null
  }
}

/** Live build-up first, then remembered build-up so a deleted BOQ cannot hide rates. */
export function getRateBuildUpRates(projectId, description, boqItem = null) {
  if (!rateLookupBatch) return findRateBuildUpRates(projectId, description, boqItem)
  const key = [
    projectId,
    normalizeBoqDescription(description),
    boqItem?.itemNo || boqItem?.billNo || "",
    boqItem?.boqId || "",
    boqItem?.boqId ? boqItem.boqItemId || boqItem.id || "" : "",
  ].join("\u0001")
  if (!rateLookupBatch.has(key)) {
    rateLookupBatch.set(key, findRateBuildUpRates(projectId, description, boqItem))
  }
  return rateLookupBatch.get(key)
}

function findRateBuildUpRates(projectId, description, boqItem = null) {
  if (!projectId || typeof window === "undefined") return null
  const needle = normalizeBoqDescription(description)
  if (!needle) return null
  const bill = rateBuildUpBillKey(boqItem?.itemNo || boqItem?.billNo || "")
  const sameBill = (item) => !bill || rateBuildUpBillKey(item?.billNo) === bill
  const rows = readActualCostAnalysisRows(projectId)
  const mode = readRateBuildUpMode(projectId)
  const mains = rows.filter((item) => !isPlantSubRow(item) && !isGrandTotalRow(item))
  if (boqItem?.boqId && (boqItem.boqItemId || boqItem.id)) {
    const boqItemId = String(boqItem.boqItemId ?? boqItem.id)
    const linked = mains.filter(
      (item) =>
        item.boqId === boqItem.boqId &&
        String(item.boqItemId ?? "") === boqItemId &&
        sameBill(item)
    )
    if (linked.length > 0) {
      const pdfSibling = mains.filter(
        (item) =>
          String(item.id).startsWith("pdf-") &&
          activityTextsMatch(item.activityDescription, description) &&
          billsCompatible(item.billNo, bill || item.billNo)
      )
      const linkedRates = ratesFromResolved(
        bestBuildUpResolution(rows, mode, preferredBuildUpParents([...linked, ...pdfSibling], bill))
      )
      if (
        linkedRates?.billRate != null ||
        linkedRates?.allowableRate != null ||
        linkedRates?.actualRate != null
      ) {
        return linkedRates
      }
    }
  }
  const exact = mains.filter(
    (item) =>
      sameBill(item) &&
      (normalizeBoqDescription(item.activityDescription) === needle ||
        descriptionsShareHeading(item.activityDescription, description))
  )
  const exactRates = ratesFromResolved(bestBuildUpResolution(rows, mode, preferredBuildUpParents(exact, bill)))
  if (exactRates?.billRate != null || exactRates?.allowableRate != null) return exactRates

  // The bill line and the rate build-up can word the same activity differently.
  const textual = mains.filter(
    (item) =>
      activityTextsMatch(item.activityDescription, description) &&
      billsCompatible(item.billNo, bill)
  )
  const textualRates = ratesFromResolved(bestBuildUpResolution(rows, mode, preferredBuildUpParents(textual, bill)))
  if (textualRates?.billRate != null || textualRates?.allowableRate != null) return textualRates

  // One bill number with one activity, even when the PDF wording was cut short.
  if (bill) {
    const sameBillRows = mains.filter((item) => rateBuildUpBillKey(item.billNo) === bill)
    const oneActivity =
      sameBillRows.length > 0 &&
      sameBillRows.every(
        (item) =>
          item === sameBillRows[0] ||
          activityTextsMatch(item.activityDescription, sameBillRows[0].activityDescription)
      )
    if (oneActivity) {
      const billRates = ratesFromResolved(
        bestBuildUpResolution(rows, mode, preferredBuildUpParents(sameBillRows, bill))
      )
      if (billRates?.billRate != null || billRates?.allowableRate != null) return billRates
    }
  }

  // Extra-over lines repeat the same wording on later bills. They use the rate build-up
  // already priced for that wording, then their own cumulative quantity.
  if (isExtraOverDescription(description)) {
    const sameWording = mains.filter((item) => activityTextsMatch(item.activityDescription, description))
    const extraRates = ratesFromResolved(
      bestBuildUpResolution(rows, mode, preferredBuildUpParents(sameWording, ""))
    )
    if (extraRates?.billRate != null || extraRates?.allowableRate != null) return extraRates
  }

  // A bill number keeps an identical description on another bill from supplying the rate.
  if (!bill) {
    const related = mains.filter((item) => descriptionsRelated(item.activityDescription, description))
    const relatedRates = ratesFromResolved(bestBuildUpResolution(rows, mode, preferredBuildUpParents(related, bill)))
    if (relatedRates?.billRate != null || relatedRates?.allowableRate != null) return relatedRates
  }

  const remembered = ratesFromMemoryDescription(projectId, description, bill)
  if (remembered?.billRate != null || remembered?.allowableRate != null) return remembered

  if (!bill) {
    for (const entry of listRateBuildUpMemoryEntries(projectId)) {
      if (!descriptionsRelated(entry.description, description)) continue
      const rates = ratesFromMemoryDescription(projectId, entry.description)
      if (rates?.billRate != null || rates?.allowableRate != null) return rates
    }
  }
  // An empty live shell must not hide a remembered build-up that has no rate yet.
  return null
}

export function syncRateBuildUpFromBoq(projectId) {
  const current = readActualCostAnalysisRows(projectId)
  // Keep the last filled build-up before this BOQ is merged, so the same upload can restore it.
  Promise.resolve(rememberRateBuildUpRows(projectId, current)).catch(() => {})
  const rows = preserveEnteredBuildUpCells(
    current,
    mergeActualCostAnalysisWithBoq(projectId, current)
  )
  // A shorter list is the bill with duplicate rows removed. Keep it when cells are still filled.
  const mergedScore = rateBuildUpRowsFillScore(rows)
  const currentScore = rateBuildUpRowsFillScore(current)
  // A shorter list can be duplicate rows removed. It must not replace a build-up that had more figures.
  if (mergedScore < currentScore) {
    return current
  }
  Promise.resolve(saveActualCostAnalysisRows(projectId, rows, { remember: false }))
    .then(() => flushGroveStoreSnapshot())
    .then(() =>
      import("@/lib/sharedPersistence").then(({ publishSharedKeys }) =>
        publishSharedKeys({
          keys: [ACTUAL_COST_ANALYSIS_STORAGE_KEY, RATE_BUILD_UP_MEMORY_KEY],
        })
      )
    )
    .catch(() => {})
  return rows
}

/** Actual rate = total cost ÷ production on the rate build up for this description. */
export function getActualCostAnalysisRate(projectId, description, boqItem = null) {
  return getRateBuildUpRates(projectId, description, boqItem)?.actualRate ?? null
}

function boqCostFromRate(rate, quantity) {
  return calculateBoqBillCost(rate, quantity)
}

/**
 * The uploaded bill sometimes keeps only the first line of a wrapped description.
 * The rate build-up holds the finished wording. When that wording continues the
 * BOQ line on the same bill, the BOQ template shows the finished description.
 */
function rolledDescriptionFromBuildUp(projectId, item) {
  const current = String(item?.itemName ?? "").trim()
  const bill = rateBuildUpBillKey(item?.itemNo || item?.billNo || "")
  const itemId = String(item?.boqItemId ?? item?.id ?? "").trim()
  if (!projectId || typeof window === "undefined") return current

  const rows = readActualCostAnalysisRows(projectId).filter(
    (row) => !isPlantSubRow(row) && !isGrandTotalRow(row) && !row?.isBoqHeading
  )
  if (itemId) {
    const byId = rows.find((row) => String(row.boqItemId ?? "").trim() === itemId)
    const text = String(byId?.activityDescription ?? "").trim()
    if (text) {
      const source = String(byId?.boqSourceDescription ?? "").trim()
      if (source && text !== source && (source.toLowerCase().includes(text.toLowerCase()) || current.toLowerCase().includes(text.toLowerCase()))) {
        return source.length >= current.length ? source : current
      }
      return text
    }
  }
  const currentKey = normalizeBoqDescription(current)
  if (bill && currentKey) {
    const byBillAndText = rows.find(
      (row) =>
        rateBuildUpBillKey(row.billNo) === bill &&
        normalizeBoqDescription(row.activityDescription) === currentKey
    )
    const text = String(byBillAndText?.activityDescription ?? "").trim()
    if (text) return text
  }
  if (bill) {
    const sameBill = rows.filter((row) => rateBuildUpBillKey(row.billNo) === bill)
    if (sameBill.length === 1) {
      const text = String(sameBill[0].activityDescription ?? "").trim()
      if (text) return text
    }
  }
  return current
}

/**
 * Bill rate and allowable rate always come from Rate build-up.
 * Bill cost = that bill rate × BOQ quantity. Allowable cost = that allowable rate × BOQ quantity.
 * A rate stored on the BOQ itself is never used.
 */
export function applyRateBuildUpRates(projectId, items) {
  return (items ?? []).map((item) => {
    if (!isMeasurableBoqActivity(item)) {
      return {
        ...item,
        rate: null,
        billRate: null,
        allowableRate: null,
        actualRate: null,
        cost: null,
        actualCost: null,
        allowableCost: null,
      }
    }
    const built = getRateBuildUpRates(projectId, item?.itemName, item)
    const billRate = built?.billRate ?? null
    const allowableRate = built?.allowableRate ?? null
    const actualRate = built?.actualRate ?? null
    const billCost = boqCostFromRate(billRate, item?.quantity)
    return {
      ...item,
      itemName: rolledDescriptionFromBuildUp(projectId, item),
      rate: billRate,
      billRate,
      allowableRate,
      actualRate,
      cost: billCost,
      actualCost: boqCostFromRate(actualRate, item?.quantity),
      allowableCost: boqCostFromRate(allowableRate, item?.quantity),
    }
  })
}

/** Push Build-up rates + costs into every stored BOQ for this project. */
export function syncBoqRatesFromBuildUp(projectId) {
  if (!projectId || typeof window === "undefined") return

  for (const boq of getProjectBoqs(projectId)) {
    const ratedItems = applyRateBuildUpRates(projectId, boq.items)
    updateProjectBoqItems(projectId, boq.id, ratedItems)
  }
}

import {
  dedupeBuildUpResourceRows,
  isGrandTotalRow,
  isPlantSubRow,
  getRateBuildUpRates,
  readActualCostAnalysisRows,
  readRateBuildUpMode,
  resolveActualCostAnalysisRow,
} from "@/lib/actualCostAnalysis"
import { normalizeBoqDescription } from "@/lib/boqData"
import { descriptionsShareHeading } from "@/lib/boqSubItemDescriptions"
import { evaluateFormula, isFormula } from "@/lib/materialScheduleFormulas"
import { parsePlantCostAmount, roundMaterialAmount } from "@/lib/plantCostCalculations"
import { parseDayId } from "@/lib/dailyFiles"
import {
  buildProductionMargin,
  calculateResourceLine,
  parseAmount,
  roundMoney,
  sumActivityCost,
} from "@/lib/dailyProductionCostingMath.mjs"
import { markSharedStorageLocalWrite } from "@/lib/sharedStorageGuard"
import { createLocalStorageCache } from "@/lib/storageCache"

export const DAILY_PRODUCTION_COSTING_STORAGE_KEY = "grove-daily-production-costing"

const storeCache = createLocalStorageCache(DAILY_PRODUCTION_COSTING_STORAGE_KEY, {})

const EDITABLE_LINE_KEYS = [
  "fuelAllocated",
  "workedHours",
  "standingHours",
  "laborCost",
  "materialQty",
]

const FUEL_NAMES = ["Petrol", "Diesel", "Blend", "Oil"]

function readStore() {
  const store = storeCache.read()
  return store && typeof store === "object" ? store : {}
}

function writeStore(store) {
  const pending = storeCache.write(store)
  markSharedStorageLocalWrite(DAILY_PRODUCTION_COSTING_STORAGE_KEY)
  if (typeof window !== "undefined") {
    const notify = () => window.dispatchEvent(new Event("grove-shared-storage-change"))
    if (pending && typeof pending.then === "function") pending.then(notify, notify)
    else notify()
  }
  return pending
}

function formatCostingDate(dayId) {
  const date = dayId ? parseDayId(dayId) : null
  if (!date || Number.isNaN(date.getTime())) return String(dayId || "")
  return `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
}

function textValue(value) {
  if (value == null) return ""
  return String(value)
}

function lineHasEntry(line) {
  return EDITABLE_LINE_KEYS.some((key) => String(line?.[key] ?? "").trim() !== "")
}

function activityHasEntry(activity) {
  if (!activity) return false
  if (String(activity.production ?? "").trim() !== "") return true
  return (activity.lines ?? []).some(lineHasEntry)
}

const activityGroupCache = new Map()
let activityGroupCacheRows = null

function findActivityGroup(projectId, description) {
  const needle = normalizeBoqDescription(description)
  if (!needle) return null
  const rows = readActualCostAnalysisRows(projectId)
  if (activityGroupCacheRows !== rows) {
    activityGroupCache.clear()
    activityGroupCacheRows = rows
  }
  const cacheKey = `${projectId}\u0001${needle}`
  if (activityGroupCache.has(cacheKey)) return activityGroupCache.get(cacheKey)
  const mains = rows.filter((row) => !isPlantSubRow(row) && !isGrandTotalRow(row))
  const matches = mains.filter((row) => normalizeBoqDescription(row.activityDescription) === needle)
  if (matches.length === 0) {
    activityGroupCache.set(cacheKey, null)
    return null
  }
  const matchIds = new Set(matches.map((row) => row.id))
  const plantCount = (parentId) =>
    rows.filter((row) => isPlantSubRow(row) && row.parentId === parentId).length
  const parent = matches
    .slice()
    .sort((left, right) => {
      const rightScore = plantCount(right.id) * 3 + (rowHasResources(right) ? 2 : 0)
      const leftScore = plantCount(left.id) * 3 + (rowHasResources(left) ? 2 : 0)
      return rightScore - leftScore
    })[0]
  const plants = dedupeBuildUpResourceRows(
    rows.filter((row) => isPlantSubRow(row) && matchIds.has(row.parentId))
  )
  const grand =
    rows.find((row) => isGrandTotalRow(row) && row.parentId === parent.id) ??
    rows.find((row) => isGrandTotalRow(row) && matchIds.has(row.parentId)) ??
    null
  const group = { parent, plants, grand }
  activityGroupCache.set(cacheKey, group)
  return group
}

function activityUnit(group) {
  return String(group?.grand?.unit || group?.parent?.unit || "").trim()
}

function rowHasResources(row) {
  const resolved = resolveActualCostAnalysisRow(row)
  return [
    row?.plantName,
    row?.materialDescription,
    resolved.resolvedFuelPrice,
    resolved.resolvedPlantHire,
    resolved.resolvedUnitPrice,
  ].some((value) => String(value ?? "").trim() !== "")
}

function autoFieldsFromRow(row) {
  const resolved = resolveActualCostAnalysisRow(row)
  return {
    id: `dpc-${row.id}`,
    sourceRowId: row.id,
    plantName: String(row.plantName || "").trim(),
    fuelPrice: textValue(resolved.resolvedFuelPrice ?? ""),
    plantHire: textValue(resolved.resolvedPlantHire ?? ""),
    materialDescription: String(row.materialDescription || "").trim(),
    materialUnit: String(row.materialUnit || "").trim(),
    unitPrice: textValue(resolved.resolvedUnitPrice ?? ""),
    fuelAllocated: textValue(row.fuelAllocated ?? ""),
    fuelAllocatedFormula: textValue(row.fuelAllocatedFormula ?? ""),
    workedHours: "",
    standingHours: "",
    laborCost: textValue(row.laborCost ?? ""),
    laborCostFormula: textValue(row.laborCostFormula ?? ""),
    materialQty: "",
  }
}

function seedLines(parent, plants) {
  const uniquePlants = dedupeBuildUpResourceRows(plants ?? [])
  const candidates = [parent, ...uniquePlants].filter(Boolean)
  const resources = candidates.filter(rowHasResources)
  const source = resources.length > 0 ? resources : candidates.slice(0, 1)
  return source.map(autoFieldsFromRow)
}

function mergeEditable(seeded, saved) {
  const savedBySource = new Map()
  for (const line of saved ?? []) {
    if (line?.sourceRowId) savedBySource.set(String(line.sourceRowId), line)
  }
  const used = new Set()
  const lines = seeded.map((seed) => {
    const prev = savedBySource.get(String(seed.sourceRowId))
    used.add(String(seed.sourceRowId))
    if (!prev) return seed
    const next = { ...seed, id: prev.id || seed.id }
    for (const key of EDITABLE_LINE_KEYS) next[key] = prev[key] ?? ""
    return next
  })
  for (const prev of saved ?? []) {
    const sourceId = String(prev?.sourceRowId || "")
    if (sourceId && used.has(sourceId)) continue
    if (!lineHasEntry(prev)) continue
    lines.push(prev)
  }
  return lines
}

export function removeProductionCostingBeforeDay(projectId, beforeDayId) {
  if (typeof window === "undefined" || !projectId || !beforeDayId) return false
  const store = readStore()
  const project = store[projectId]
  if (!project || typeof project !== "object") return false
  let changed = false
  for (const dayId of Object.keys(project)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayId) && dayId < beforeDayId) {
      delete project[dayId]
      changed = true
    }
  }
  if (!changed) return false
  writeStore(store)
  return true
}

function readProject(projectId) {
  const project = readStore()[projectId]
  return project && typeof project === "object" ? project : {}
}

function readDay(projectId, dayId) {
  const day = readProject(projectId)[dayId]
  return day && typeof day === "object" ? day : {}
}

function eachEnteredActivity(projectId, dayIds) {
  const project = readProject(projectId)
  const wanted = Array.isArray(dayIds) ? new Set(dayIds) : null
  const found = []
  for (const [dayId, day] of Object.entries(project)) {
    if (!day || typeof day !== "object") continue
    if (wanted && !wanted.has(dayId)) continue
    for (const activity of Object.values(day)) {
      if (!activityHasEntry(activity)) continue
      found.push({ dayId, activity })
    }
  }
  return found
}

function fuelNameForLine(line) {
  const text = `${line?.plantName || ""} ${line?.materialDescription || ""}`.toLowerCase()
  for (const name of FUEL_NAMES) {
    if (new RegExp(`\\b${name.toLowerCase()}s?\\b`).test(text)) return name
  }
  return "Fuel"
}

function billKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\.+$/, "")
    .toLowerCase()
}

function quantityFromText(value) {
  if (value == null || String(value).trim() === "") return null
  const text = String(value).trim()
  if (isFormula(text)) return evaluateFormula(text)
  const compact = text.replace(/\s/g, "")
  if (/^[\d.]+(?:[*/][\d.]+)+$/.test(compact)) return evaluateFormula(`=${compact}`)
  const parsed = parsePlantCostAmount(text)
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null
}

function quantityFromRow(row, key) {
  const formula = row?.[`${key}Formula`]
  return quantityFromText(isFormula(formula) ? formula : row?.[key])
}

/** `16*100` with no production column means 16 per unit for a production of 100. */
function referenceImpliedByQuantity(value) {
  const compact = String(value ?? "")
    .trim()
    .replace(/^=/, "")
    .replace(/\s/g, "")
  const multiply = compact.match(/^[\d.]+\*([\d.]+)$/)
  if (!multiply) return null
  const reference = Number(multiply[1])
  return Number.isFinite(reference) && reference >= 1 ? reference : null
}

function groupFromParent(rows, parent) {
  if (!parent) return null
  const plants = dedupeBuildUpResourceRows(
    rows.filter((row) => isPlantSubRow(row) && row.parentId === parent.id)
  )
  const grand = rows.find((row) => isGrandTotalRow(row) && row.parentId === parent.id) ?? null
  return { parent, plants, grand }
}

/**
 * Materials on a rate build-up, with the production those quantities were built for.
 * A valuation's daily production is scaled against that reference.
 */
export function listBuildUpMaterialQuantities(projectId, description, billNo = "") {
  if (typeof window === "undefined" || !projectId) {
    return { referenceProduction: null, materials: [] }
  }
  const rows = readActualCostAnalysisRows(projectId)
  const mains = rows.filter((row) => !isPlantSubRow(row) && !isGrandTotalRow(row))
  const bill = billKey(billNo)
  let parent = bill ? mains.find((row) => billKey(row.billNo) === bill) : null
  if (!parent) parent = findActivityGroup(projectId, description)?.parent || null
  if (!parent) {
    const needle = String(description || "").trim()
    parent =
      mains
        .filter((row) => descriptionsShareHeading(row.activityDescription, needle))
        .sort(
          (left, right) =>
            Math.abs(String(left.activityDescription || "").length - needle.length) -
            Math.abs(String(right.activityDescription || "").length - needle.length)
        )[0] || null
  }
  const group = groupFromParent(rows, parent)
  if (!group) return { referenceProduction: null, materials: [] }

  const writtenReference =
    quantityFromRow(group.grand, "production") ?? quantityFromRow(group.parent, "production")
  const impliedReference = [group.parent, ...group.plants]
    .map((row) => referenceImpliedByQuantity(row?.materialQty))
    .find((value) => value != null)
  const referenceProduction =
    writtenReference && writtenReference > 0 ? writtenReference : impliedReference
  const materials = []
  for (const row of [group.parent, ...group.plants]) {
    const name = String(row?.materialDescription || "").trim()
    const quantity = quantityFromRow(row, "materialQty")
    if (!name || quantity == null || quantity === 0) continue
    materials.push({ description: name, quantity })
  }
  return {
    referenceProduction: referenceProduction && referenceProduction > 0 ? referenceProduction : null,
    materials,
  }
}

/** Material used = build-up quantity × (day's production ÷ the production that quantity was built for). */
export function materialsUsedForProduction(buildUp, dayProduction) {
  const day = Number(dayProduction)
  if (!buildUp || !Number.isFinite(day) || day === 0) return []
  const reference = Number(buildUp.referenceProduction)
  const scale = Number.isFinite(reference) && reference > 0 ? day / reference : day
  return buildUp.materials
    .map((material) => ({
      description: material.description,
      used: roundMaterialAmount(material.quantity * scale) ?? 0,
    }))
    .filter((material) => material.used !== 0)
}

/** Plant and material lines for one activity, copied from Rate build-up. */
export function listRateBuildUpResourceLines(projectId, description) {
  if (typeof window === "undefined" || !projectId) return []
  const group = findActivityGroup(projectId, description)
  if (!group) return []
  return seedLines(group.parent, group.plants).map((line) => ({
    ...line,
    activityUnit: activityUnit(group),
  }))
}

export function listCostingActivities(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const rows = readActualCostAnalysisRows(projectId)
  const seen = new Set()
  const activities = []
  for (const row of rows) {
    if (isPlantSubRow(row) || isGrandTotalRow(row)) continue
    const description = String(row.activityDescription || "").trim()
    const key = normalizeBoqDescription(description)
    if (!description || !key || seen.has(key)) continue
    seen.add(key)
    const group = findActivityGroup(projectId, description)
    activities.push({
      key,
      activityDescription: description,
      unit: activityUnit(group),
    })
  }
  return activities.sort((left, right) =>
    left.activityDescription.localeCompare(right.activityDescription)
  )
}

export function loadActivityDraft(projectId, dayId, activityKey) {
  if (!projectId || !dayId || !activityKey) return null
  const match = listCostingActivities(projectId).find((activity) => activity.key === activityKey)
  if (!match) return null
  const group = findActivityGroup(projectId, match.activityDescription)
  if (!group) return null
  const saved = readDay(projectId, dayId)[match.key]
  return {
    key: match.key,
    activityDescription: match.activityDescription,
    unit: activityUnit(group) || String(saved?.unit || "").trim(),
    production: saved?.production ?? "",
    lines: mergeEditable(seedLines(group.parent, group.plants), saved?.lines || []),
  }
}

export function saveActivityDraft(projectId, dayId, draft) {
  if (typeof window === "undefined" || !projectId || !dayId || !draft?.key) return
  const store = readStore()
  const project = { ...(store[projectId] || {}) }
  const day = { ...(project[dayId] || {}) }
  day[draft.key] = {
    activityDescription: draft.activityDescription,
    unit: draft.unit ?? "",
    production: draft.production ?? "",
    lines: (draft.lines ?? []).map((line) => ({
      id: line.id,
      sourceRowId: line.sourceRowId,
      plantName: line.plantName ?? "",
      fuelPrice: line.fuelPrice ?? "",
      plantHire: line.plantHire ?? "",
      materialDescription: line.materialDescription ?? "",
      materialUnit: line.materialUnit ?? "",
      unitPrice: line.unitPrice ?? "",
      fuelAllocated: line.fuelAllocated ?? "",
      workedHours: line.workedHours ?? "",
      standingHours: line.standingHours ?? "",
      laborCost: line.laborCost ?? "",
      materialQty: line.materialQty ?? "",
    })),
  }
  project[dayId] = day
  store[projectId] = project
  writeStore(store)
}

export function deleteActivityDraft(projectId, dayId, activityKey) {
  if (typeof window === "undefined" || !projectId || !dayId || !activityKey) return
  const store = readStore()
  const project = store[projectId]
  if (!project?.[dayId]?.[activityKey]) return
  const day = { ...project[dayId] }
  delete day[activityKey]
  project[dayId] = day
  store[projectId] = project
  writeStore(store)
}

export function listSavedCostingActivities(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return []
  return Object.entries(readDay(projectId, dayId))
    .filter(([, activity]) => activityHasEntry(activity))
    .map(([key, activity]) => ({
      key,
      activityDescription: String(activity.activityDescription || "").trim(),
    }))
}

export function dayHasProductionCosting(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return false
  return Object.values(readDay(projectId, dayId)).some(activityHasEntry)
}

export function listCostingDayIds(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  return Object.keys(readProject(projectId)).filter((dayId) =>
    dayHasProductionCosting(projectId, dayId)
  )
}

function pricedLines(projectId, activity) {
  const group = findActivityGroup(projectId, activity?.activityDescription)
  const saved = activity?.lines || []
  const lines = group ? mergeEditable(seedLines(group.parent, group.plants), saved) : saved
  return lines.map(calculateResourceLine)
}

export function getProductionMarginRowsForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return []
  const rows = []
  for (const activity of Object.values(readDay(projectId, dayId))) {
    if (!activityHasEntry(activity)) continue
    const description = String(activity.activityDescription || "").trim()
    if (!description) continue
    const lines = pricedLines(projectId, activity)
    const rates = getRateBuildUpRates(projectId, description)
    const margin = buildProductionMargin({
      production: activity.production,
      billRate: rates?.billRate ?? null,
      allowableRate: rates?.allowableRate ?? null,
      actualCost: sumActivityCost(lines) ?? 0,
      mode: readRateBuildUpMode(projectId),
    })
    const group = findActivityGroup(projectId, description)
    rows.push({
      id: `${dayId}-${normalizeBoqDescription(description)}`,
      dayId,
      date: formatCostingDate(dayId),
      activityDescription: description,
      unit: activityUnit(group) || String(activity.unit || "").trim(),
      fromProductionCosting: true,
      ...margin,
    })
  }
  return rows
}

export function getValuationMaterialReceipts(projectId) {
  if (typeof window === "undefined" || !projectId) return []
  const byKey = new Map()
  for (const { activity } of eachEnteredActivity(projectId)) {
    for (const line of pricedLines(projectId, activity)) {
      const description = String(line.materialDescription || "").trim()
      const quantity = parseAmount(line.materialQty)
      if (!description || quantity == null) continue
      const key = normalizeBoqDescription(description) || description.toLowerCase()
      const current = byKey.get(key) || { description, quantity: 0 }
      current.quantity += quantity
      byKey.set(key, current)
    }
  }
  return [...byKey.values()].map((row) => ({
    description: row.description,
    quantity: roundMoney(row.quantity) ?? 0,
  }))
}

export function getFuelConsumedLines(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const byName = new Map()
  for (const { activity } of eachEnteredActivity(projectId, dayIds)) {
    for (const line of activity.lines || []) {
      const quantity = parseAmount(line.fuelAllocated)
      if (quantity == null) continue
      const description = fuelNameForLine(line)
      const current = byName.get(description) || { description, unit: "litres", quantity: 0 }
      current.quantity += quantity
      byName.set(description, current)
    }
  }
  return [...byName.values()].map((row) => ({
    id: `fuel-${row.description.toLowerCase()}`,
    description: row.description,
    unit: row.unit,
    quantity: roundMoney(row.quantity) ?? 0,
  }))
}

export function getFuelAllocatedFromDailyValuations(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const byName = new Map()
  for (const { activity } of eachEnteredActivity(projectId, dayIds)) {
    for (const line of activity.lines || []) {
      const equipment = String(line.plantName || "").trim()
      if (!equipment) continue
      const key = equipment.toLowerCase().replace(/\s+/g, " ")
      const fuel = parseAmount(line.fuelAllocated)
      const existing = byName.get(key) || { equipment, fuelAllocated: null }
      if (fuel != null) existing.fuelAllocated = roundMoney((existing.fuelAllocated ?? 0) + fuel)
      byName.set(key, existing)
    }
  }
  return [...byName.values()].sort((left, right) => left.equipment.localeCompare(right.equipment))
}

export function getEquipmentFromDailyValuations(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []
  const byName = new Map()
  for (const { activity } of eachEnteredActivity(projectId, dayIds)) {
    for (const line of activity.lines || []) {
      const plant = String(line.plantName || "").trim()
      if (!plant) continue
      const key = plant.toLowerCase().replace(/\s+/g, " ")
      const worked = parseAmount(line.workedHours)
      const standing = parseAmount(line.standingHours)
      const hasHours = worked != null || standing != null
      const current = byName.get(key) || { plant, hours: 0, hasHours: false }
      if (hasHours) {
        current.hours += (worked ?? 0) + (standing ?? 0)
        current.hasHours = true
      }
      byName.set(key, current)
    }
  }
  return [...byName.values()]
    .map((item) => ({
      id: `valuation-${item.plant.toLowerCase()}`,
      supplier: "",
      plant: item.plant,
      plantNumber: "",
      operatorName: "",
      manual: true,
      hoursOperating: item.hasHours ? roundMoney(item.hours) : null,
    }))
    .sort((left, right) => left.plant.localeCompare(right.plant))
}

/**
 * Site report “Fuel allocated” — equipment on activities done that day,
 * with fuel amounts taken from Rate build-up (not daily manual entry).
 */

import {
  isGrandTotalRow,
  isPlantSubRow,
  readActualCostAnalysisRows,
  resolveActualCostAnalysisRow,
} from "@/lib/actualCostAnalysis"
import { normalizeBoqDescription } from "@/lib/boqData"
import { dayHasProductionCosting, getFuelAllocatedFromDailyValuations } from "@/lib/dailyProductionCosting"
import {
  ACTUAL_COST_SCHEDULE_TYPE,
  getActualCostActivitiesForDays,
  getMaterialScheduleRows,
  listValuationRowsForDays,
  MATERIAL_SCHEDULE_STORAGE_KEY,
} from "@/lib/materialSchedule"
import { keywordScore } from "@/lib/textMatch"
import { getGroveItem } from "@/lib/groveClientStore"

function roundFuel(value) {
  if (value == null || Number.isNaN(value)) return null
  return Math.round(Number(value) * 1000) / 1000
}

function equipmentKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
}

function descriptionsMatch(left, right) {
  const a = normalizeBoqDescription(left)
  const b = normalizeBoqDescription(right)
  if (!a || !b) return false
  if (a === b) return true
  if (a.startsWith(b) || b.startsWith(a)) return true
  return keywordScore(left, right) >= 0.45
}

function plantNamesMatch(left, right) {
  const a = String(left || "").trim()
  const b = String(right || "").trim()
  if (!a || !b) return false
  if (equipmentKey(a) === equipmentKey(b)) return true
  return keywordScore(a, b) >= 0.35
}

/**
 * Done = production or value earned on published valuations (same store dashboards use).
 * Scans schedule keys directly so missing hourly slots cannot hide fuel allocated.
 */
function collectDoneActivities(projectId, dayIds) {
  const byDescription = new Map()
  const wanted = new Set(dayIds || [])
  if (!projectId || wanted.size === 0) return []

  // Prefer the shared day scan used by week/month site-report valuations.
  for (const activity of getActualCostActivitiesForDays(projectId, [...wanted])) {
    const description = String(activity.description || "").trim()
    if (!description) continue
    const production = Number(activity.production) || 0
    const valueEarned = Number(activity.valueEarned) || 0
    if (!(production > 0 || valueEarned > 0)) continue

    const key = normalizeBoqDescription(description) || description.toLowerCase()
    const current = byDescription.get(key) || {
      description,
      plantNames: new Set(),
    }
    byDescription.set(key, current)
  }

  // Attach plant names from the published schedule rows for those days.
  try {
    const raw = getGroveItem(MATERIAL_SCHEDULE_STORAGE_KEY)
    const store = raw ? JSON.parse(raw) : {}
    const prefix = `${projectId}::`
    const typeSuffix = `::${ACTUAL_COST_SCHEDULE_TYPE}`
    for (const key of Object.keys(store || {})) {
      if (!key.startsWith(prefix) || !key.endsWith(typeSuffix)) continue
      const parts = key.split("::")
      if (parts.length < 4) continue
      const dayId = parts[parts.length - 3]
      const slotId = parts[parts.length - 2]
      if (!wanted.has(dayId)) continue
      for (const row of getMaterialScheduleRows(
        projectId,
        dayId,
        slotId,
        ACTUAL_COST_SCHEDULE_TYPE
      )) {
        const description = String(row.activityDescription || "").trim()
        if (!description) continue
        const mapKey = normalizeBoqDescription(description) || description.toLowerCase()
        const current = byDescription.get(mapKey)
        if (!current) continue
        const plantName = String(row.plantName || "").trim()
        if (plantName) current.plantNames.add(plantName)
      }
    }
  } catch {
    /* plant names optional */
  }

  return [...byDescription.values()]
}

function findRateBuildUpParent(rows, description) {
  const mains = (rows || []).filter((row) => !isPlantSubRow(row) && !isGrandTotalRow(row))
  const needle = normalizeBoqDescription(description)
  if (!needle) return null

  let parent = mains.find(
    (row) => normalizeBoqDescription(row.activityDescription) === needle
  )
  if (parent) return parent

  parent = mains.find((row) => descriptionsMatch(row.activityDescription, description))
  return parent || null
}

function plantsForParent(rows, parentId) {
  return (rows || []).filter((row) => isPlantSubRow(row) && row.parentId === parentId)
}

function mergeFuelAllocatedLines(lines) {
  const byEquipment = new Map()
  for (const line of lines || []) {
    const name = String(line?.equipment || "").trim()
    if (!name) continue
    const key = equipmentKey(name)
    const fuel = line.fuelAllocated == null ? null : Number(line.fuelAllocated)
    const existing = byEquipment.get(key)
    if (!existing) {
      byEquipment.set(key, { equipment: name, fuelAllocated: Number.isFinite(fuel) ? fuel : null })
      continue
    }
    if (fuel == null || !Number.isFinite(fuel)) continue
    existing.fuelAllocated =
      existing.fuelAllocated == null ? roundFuel(fuel) : roundFuel(existing.fuelAllocated + fuel)
  }
  return [...byEquipment.values()].sort((left, right) =>
    left.equipment.localeCompare(right.equipment)
  )
}

/**
 * Days with a production costing entry take fuel allocated from that entry.
 * Other days keep the Rate build-up link.
 * @returns {{ equipment: string, fuelAllocated: number|null }[]}
 */
function fuelLinesFromValuationEntry(projectId, dayIds) {
  const byName = new Map()
  const days = new Set()
  for (const row of listValuationRowsForDays(projectId, dayIds)) {
    const equipment = String(row.plantName || "").trim()
    if (!equipment) continue
    days.add(row.dayId)
    const key = equipmentKey(equipment)
    const fuelText = String(row.fuelAllocated ?? "").trim()
    const fuel = fuelText ? Number(fuelText.replace(/[^0-9.-]/g, "")) : null
    const existing = byName.get(key) || { equipment, fuelAllocated: null }
    if (fuel != null && Number.isFinite(fuel)) {
      existing.fuelAllocated = roundFuel((existing.fuelAllocated ?? 0) + fuel)
    }
    byName.set(key, existing)
  }
  return { days, lines: [...byName.values()] }
}

export function getFuelAllocatedLinesForSiteReport(projectId, dayIds) {
  const ids = Array.isArray(dayIds) ? dayIds : []
  const fromEntry = fuelLinesFromValuationEntry(projectId, ids)
  const entryKeys = new Set(fromEntry.lines.map((line) => equipmentKey(line.equipment)))
  const dropEntryEquipment = (lines) =>
    (lines || []).filter((line) => !entryKeys.has(equipmentKey(line.equipment)))
  const costingDays = ids.filter((dayId) => dayHasProductionCosting(projectId, dayId))
  const legacyDays = ids.filter((dayId) => !costingDays.includes(dayId))
  return mergeFuelAllocatedLines([
    ...fromEntry.lines,
    ...dropEntryEquipment(getFuelAllocatedFromDailyValuations(projectId, costingDays)),
    ...dropEntryEquipment(getLegacyFuelAllocatedLines(projectId, legacyDays)),
  ])
}

function getLegacyFuelAllocatedLines(projectId, dayIds) {
  if (typeof window === "undefined" || !projectId) return []

  const done = collectDoneActivities(projectId, dayIds)
  if (done.length === 0) return []

  const buildUpRows = readActualCostAnalysisRows(projectId)
  const byEquipment = new Map()

  const addLine = (equipment, fuelAllocated) => {
    const name = String(equipment || "").trim()
    if (!name) return
    const key = equipmentKey(name)
    const fuel = roundFuel(fuelAllocated)
    const existing = byEquipment.get(key)
    if (!existing) {
      byEquipment.set(key, { equipment: name, fuelAllocated: fuel })
      return
    }
    if (fuel == null) return
    existing.fuelAllocated =
      existing.fuelAllocated == null
        ? fuel
        : roundFuel(existing.fuelAllocated + fuel)
  }

  const allPlantRows = (buildUpRows || []).filter((row) => isPlantSubRow(row))

  const fuelForPlantName = (plantName) => {
    const name = String(plantName || "").trim()
    if (!name) return null
    const match = allPlantRows.find((row) => plantNamesMatch(row.plantName, name))
    if (!match) return null
    return resolveActualCostAnalysisRow(match).resolvedFuelAllocated
  }

  for (const activity of done) {
    const parent = findRateBuildUpParent(buildUpRows, activity.description)
    if (!parent) {
      // Still list schedule plant names when Rate build-up has a matching equipment line.
      for (const name of activity.plantNames) {
        addLine(name, fuelForPlantName(name))
      }
      continue
    }

    const plants = plantsForParent(buildUpRows, parent.id)
    const schedulePlants = activity.plantNames

    if (plants.length > 0) {
      const matched = plants.filter((plant) => {
        const plantName = String(plant.plantName || "").trim()
        if (!plantName) return false
        if (schedulePlants.size === 0) return true
        return [...schedulePlants].some((name) => plantNamesMatch(name, plantName))
      })
      // Prefer schedule-matched plants; if none match, still use the activity's Rate build-up plants.
      const chosen = matched.length > 0 ? matched : plants
      for (const plant of chosen) {
        const plantName = String(plant.plantName || "").trim()
        if (!plantName) continue
        const resolved = resolveActualCostAnalysisRow(plant)
        addLine(plantName, resolved.resolvedFuelAllocated)
      }
      continue
    }

    // No plant sub-rows: use main row plant name + fuel allocated when present.
    const mainName = String(parent.plantName || "").trim()
    const resolvedMain = resolveActualCostAnalysisRow(parent)
    if (mainName && resolvedMain.resolvedFuelAllocated != null) {
      if (
        schedulePlants.size === 0 ||
        [...schedulePlants].some((name) => plantNamesMatch(name, mainName))
      ) {
        addLine(mainName, resolvedMain.resolvedFuelAllocated)
      }
    } else if (schedulePlants.size > 0) {
      for (const name of schedulePlants) {
        const fromBuildUp = fuelForPlantName(name)
        addLine(
          name,
          fromBuildUp != null ? fromBuildUp : resolvedMain.resolvedFuelAllocated
        )
      }
    }
  }

  return [...byEquipment.values()].sort((left, right) =>
    left.equipment.localeCompare(right.equipment)
  )
}

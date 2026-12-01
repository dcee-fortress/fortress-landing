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
import {
  ACTUAL_COST_SCHEDULE_TYPE,
  getMaterialScheduleRows,
} from "@/lib/materialSchedule"
import { parsePlantCostAmount } from "@/lib/plantCostCalculations"
import { getSlotsForDay } from "@/lib/projectData"
import { keywordScore } from "@/lib/textMatch"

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

/** Done = production or value earned entered on the day’s actual-cost valuations. */
function collectDoneActivities(projectId, dayIds) {
  const byDescription = new Map()

  for (const dayId of dayIds || []) {
    for (const slot of getSlotsForDay(projectId, dayId)) {
      for (const row of getMaterialScheduleRows(
        projectId,
        dayId,
        slot.id,
        ACTUAL_COST_SCHEDULE_TYPE
      )) {
        const description = String(row.activityDescription || "").trim()
        if (!description) continue

        const production =
          row.resolvedProduction ?? parsePlantCostAmount(row.production) ?? 0
        const valueEarned =
          parsePlantCostAmount(row.actualCost) ??
          parsePlantCostAmount(row.totalCost) ??
          0
        if (!(production > 0 || valueEarned > 0)) continue

        const key = normalizeBoqDescription(description) || description.toLowerCase()
        const current = byDescription.get(key) || {
          description,
          plantNames: new Set(),
        }
        const plantName = String(row.plantName || "").trim()
        if (plantName) current.plantNames.add(plantName)
        byDescription.set(key, current)
      }
    }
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

/**
 * @returns {{ equipment: string, fuelAllocated: number|null }[]}
 */
export function getFuelAllocatedLinesForSiteReport(projectId, dayIds) {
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

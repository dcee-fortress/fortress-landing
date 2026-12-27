import {
  isGrandTotalRow,
  isPlantSubRow,
  readActualCostAnalysisRows,
  saveActualCostAnalysisRows,
  syncBoqRatesFromBuildUp,
} from "@/lib/actualCostAnalysis"
import { evaluateFormula, isFormula } from "@/lib/materialScheduleFormulas"
import { createLocalStorageCache } from "@/lib/storageCache"
import { markSharedStorageLocalWrite } from "@/lib/sharedStorageGuard"

export const PRICING_FILE_STORAGE_KEY = "grove-pricing-file"
export const FUEL_ALLOCATION_STORAGE_KEY = "grove-fuel-allocation"
export const LABOUR_RATES_STORAGE_KEY = "grove-labour-rates"
export const FUEL_MATERIAL_NAME = "Fuel"

const pricingStore = createLocalStorageCache(PRICING_FILE_STORAGE_KEY, {})
const fuelStore = createLocalStorageCache(FUEL_ALLOCATION_STORAGE_KEY, {})
const labourStore = createLocalStorageCache(LABOUR_RATES_STORAGE_KEY, {})

function readMap(cache) {
  const store = cache.read()
  return store && typeof store === "object" ? store : {}
}

function writeMap(cache, key, store) {
  const pending = cache.write(store)
  markSharedStorageLocalWrite(key)
  if (typeof window !== "undefined") {
    const notify = () => window.dispatchEvent(new Event("grove-shared-storage-change"))
    if (pending && typeof pending.then === "function") pending.then(notify, notify)
    else notify()
  }
  return pending
}

function text(value) {
  return String(value ?? "").trim()
}

function compactKey(value) {
  return text(value).toLowerCase().replace(/\s+/g, " ")
}

function storedCell(row, key) {
  const formula = text(row?.[`${key}Formula`])
  if (formula) return formula
  return text(row?.[key])
}

function mostCommon(counts) {
  let best = ""
  let bestCount = -1
  for (const [value, count] of Object.entries(counts || {})) {
    if (!value) continue
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return best
}

function bump(map, key, value) {
  if (!key || !value) return
  if (!map.has(key)) map.set(key, {})
  const counts = map.get(key)
  counts[value] = (counts[value] || 0) + 1
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function samePreset(current, previous) {
  const left = text(current)
  const right = text(previous)
  if (!left) return true
  if (!right) return false
  if (left === right) return true
  const leftNumber = isFormula(left) ? evaluateFormula(left) : Number(String(left).replace(/[^0-9.-]/g, ""))
  const rightNumber = isFormula(right) ? evaluateFormula(right) : Number(String(right).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber
}

function applyCell(row, key, value) {
  const next = text(value)
  if (isFormula(next)) {
    const result = evaluateFormula(next)
    return {
      ...row,
      [key]: result == null ? next : String(result),
      [`${key}Formula`]: next,
    }
  }
  return {
    ...row,
    [key]: next,
    [`${key}Formula`]: "",
  }
}

function seedPricingRows(projectId) {
  const materials = new Map()
  const fuelPrices = {}
  for (const row of readActualCostAnalysisRows(projectId)) {
    if (isGrandTotalRow(row)) continue
    const fuelPrice = storedCell(row, "fuelPrice")
    if (fuelPrice) fuelPrices[fuelPrice] = (fuelPrices[fuelPrice] || 0) + 1
    const description = text(row.materialDescription)
    if (!description) continue
    const key = compactKey(description)
    if (!materials.has(key)) {
      materials.set(key, {
        description,
        unit: text(row.materialUnit),
        prices: {},
      })
    }
    const price = storedCell(row, "unitPrice")
    if (price) {
      const current = materials.get(key)
      current.prices[price] = (current.prices[price] || 0) + 1
      if (!current.unit) current.unit = text(row.materialUnit)
    }
  }

  const rows = [
    {
      id: "price-fuel",
      description: FUEL_MATERIAL_NAME,
      price: mostCommon(fuelPrices),
      priceFormula: isFormula(mostCommon(fuelPrices)) ? mostCommon(fuelPrices) : "",
      kind: "fuel",
    },
  ]
  for (const item of materials.values()) {
    const price = mostCommon(item.prices)
    rows.push({
      id: newId("price"),
      description: item.description,
      price: isFormula(price) ? String(evaluateFormula(price) ?? "") : price,
      priceFormula: isFormula(price) ? price : "",
      kind: "material",
      unit: item.unit,
    })
  }
  return rows
}

function seedPlantRows(projectId, field) {
  const plants = new Map()
  for (const row of readActualCostAnalysisRows(projectId)) {
    if (isGrandTotalRow(row)) continue
    const plantName = text(row.plantName)
    if (!plantName) continue
    const key = compactKey(plantName)
    if (!plants.has(key)) plants.set(key, { plantName, values: {} })
    const value = storedCell(row, field)
    if (value) {
      const current = plants.get(key)
      current.values[value] = (current.values[value] || 0) + 1
    }
  }
  return [...plants.values()].map((item) => {
    const value = mostCommon(item.values)
    return {
      id: newId(field),
      plantName: item.plantName,
      value: isFormula(value) ? String(evaluateFormula(value) ?? "") : value,
      valueFormula: isFormula(value) ? value : "",
    }
  })
}

function ensureProjectRows(cache, storageKey, projectId, seed, persistSeed = false) {
  if (!projectId) return []
  const store = readMap(cache)
  if (Object.prototype.hasOwnProperty.call(store, projectId) && Array.isArray(store[projectId])) {
    return store[projectId]
  }
  const seeded = seed(projectId)
  if (!persistSeed || typeof window === "undefined") return seeded
  const next = { ...store, [projectId]: seeded }
  writeMap(cache, storageKey, next)
  return seeded
}

export function readPricingFileRows(projectId, { persistSeed = false } = {}) {
  return ensureProjectRows(
    pricingStore,
    PRICING_FILE_STORAGE_KEY,
    projectId,
    seedPricingRows,
    persistSeed
  )
}

export function readFuelAllocationRows(projectId, { persistSeed = false } = {}) {
  return ensureProjectRows(
    fuelStore,
    FUEL_ALLOCATION_STORAGE_KEY,
    projectId,
    (id) =>
      seedPlantRows(id, "fuelAllocated").map((row) => ({
        id: row.id,
        plantName: row.plantName,
        fuelAllocated: row.value,
        fuelAllocatedFormula: row.valueFormula,
      })),
    persistSeed
  )
}

export function readLabourRateRows(projectId, { persistSeed = false } = {}) {
  return ensureProjectRows(
    labourStore,
    LABOUR_RATES_STORAGE_KEY,
    projectId,
    (id) =>
      seedPlantRows(id, "laborCost").map((row) => ({
        id: row.id,
        plantName: row.plantName,
        laborCost: row.value,
        laborCostFormula: row.valueFormula,
      })),
    persistSeed
  )
}

function saveProjectRows(cache, storageKey, projectId, rows) {
  if (!projectId || typeof window === "undefined") return Promise.resolve()
  const store = { ...readMap(cache) }
  store[projectId] = Array.isArray(rows) ? rows : []
  return writeMap(cache, storageKey, store)
}

function pricingLookup(projectId) {
  const byMaterial = new Map()
  let fuelPrice = ""
  let fuelFormula = ""
  for (const row of readPricingFileRows(projectId)) {
    const price = storedCell(row, "price")
    if (row.kind === "fuel" || compactKey(row.description) === compactKey(FUEL_MATERIAL_NAME)) {
      fuelPrice = text(row.price)
      fuelFormula = text(row.priceFormula)
      continue
    }
    const key = compactKey(row.description)
    if (key) byMaterial.set(key, { price: text(row.price), formula: text(row.priceFormula), stored: price })
  }
  return { byMaterial, fuelPrice, fuelFormula }
}

export function pricingFileFuelPrice(projectId) {
  const lookup = pricingLookup(projectId)
  return lookup.fuelFormula || lookup.fuelPrice
}

export function pricingFileMaterialPrice(projectId, description) {
  const match = pricingLookup(projectId).byMaterial.get(compactKey(description))
  if (!match) return ""
  return match.formula || match.price
}

export function fuelAllocationForPlant(projectId, plantName) {
  const key = compactKey(plantName)
  if (!key) return { value: "", formula: "" }
  const row = readFuelAllocationRows(projectId).find((item) => compactKey(item.plantName) === key)
  if (!row) return { value: "", formula: "" }
  return { value: text(row.fuelAllocated), formula: text(row.fuelAllocatedFormula) }
}

export function labourRateForPlant(projectId, plantName) {
  const key = compactKey(plantName)
  if (!key) return { value: "", formula: "" }
  const row = readLabourRateRows(projectId).find((item) => compactKey(item.plantName) === key)
  if (!row) return { value: "", formula: "" }
  return { value: text(row.laborCost), formula: text(row.laborCostFormula) }
}

export function listRateBuildUpPlantNames(projectId) {
  const names = new Set()
  for (const row of readFuelAllocationRows(projectId)) {
    if (text(row.plantName)) names.add(text(row.plantName))
  }
  for (const row of readActualCostAnalysisRows(projectId)) {
    if (isGrandTotalRow(row)) continue
    if (text(row.plantName)) names.add(text(row.plantName))
  }
  return [...names].sort((left, right) => left.localeCompare(right))
}

function writeRateBuildUp(projectId, rows) {
  return Promise.resolve(saveActualCostAnalysisRows(projectId, rows, { remember: true, syncBoq: false })).then(
    () => {
      syncBoqRatesFromBuildUp(projectId)
    }
  )
}

export function savePricingFileRows(projectId, rows, { apply = true } = {}) {
  const pending = saveProjectRows(pricingStore, PRICING_FILE_STORAGE_KEY, projectId, rows)
  if (!apply || typeof window === "undefined") return pending
  return Promise.resolve(pending).then(() => applyPricingFileToRateBuildUp(projectId))
}

export function saveFuelAllocationRows(projectId, rows, previousRows = []) {
  const pending = saveProjectRows(fuelStore, FUEL_ALLOCATION_STORAGE_KEY, projectId, rows)
  if (typeof window === "undefined") return pending
  return Promise.resolve(pending).then(() => applyFuelAllocationToRateBuildUp(projectId, previousRows, rows))
}

export function saveLabourRateRows(projectId, rows, previousRows = []) {
  const pending = saveProjectRows(labourStore, LABOUR_RATES_STORAGE_KEY, projectId, rows)
  if (typeof window === "undefined") return pending
  return Promise.resolve(pending).then(() => applyLabourRatesToRateBuildUp(projectId, previousRows, rows))
}

export function applyPricingFileToRateBuildUp(projectId) {
  if (!projectId || typeof window === "undefined") return
  const lookup = pricingLookup(projectId)
  const rows = readActualCostAnalysisRows(projectId)
  let changed = false
  const next = rows.map((row) => {
    if (isGrandTotalRow(row)) return row
    let updated = row
    const fuelStored = lookup.fuelFormula || lookup.fuelPrice
    if (fuelStored && (text(row.plantName) || text(row.fuelAllocated) || text(row.fuelPrice))) {
      const current = storedCell(row, "fuelPrice")
      if (current !== fuelStored) {
        updated = applyCell(updated, "fuelPrice", fuelStored)
        changed = true
      }
    }
    const material = lookup.byMaterial.get(compactKey(row.materialDescription))
    if (material) {
      const stored = material.formula || material.price
      if (stored && storedCell(row, "unitPrice") !== stored) {
        updated = applyCell(updated, "unitPrice", stored)
        changed = true
      }
    }
    return updated
  })
  if (changed) return writeRateBuildUp(projectId, next)
  return Promise.resolve()
}

function previousPlantValue(previousRows, plantName, key) {
  const match = (previousRows || []).find((row) => compactKey(row.plantName) === compactKey(plantName))
  return match ? storedCell(match, key) : ""
}

export function applyFuelAllocationToRateBuildUp(projectId, previousRows, nextRows) {
  if (!projectId || typeof window === "undefined") return Promise.resolve()
  const rows = readActualCostAnalysisRows(projectId)
  let changed = false
  const next = rows.map((row) => {
    if (isGrandTotalRow(row) || !text(row.plantName)) return row
    const preset = (nextRows || []).find((item) => compactKey(item.plantName) === compactKey(row.plantName))
    if (!preset) return row
    const nextValue = storedCell(preset, "fuelAllocated")
    if (!nextValue) return row
    const previous = previousPlantValue(previousRows, row.plantName, "fuelAllocated")
    if (!samePreset(storedCell(row, "fuelAllocated"), previous)) return row
    if (storedCell(row, "fuelAllocated") === nextValue) return row
    changed = true
    return applyCell(row, "fuelAllocated", nextValue)
  })
  if (changed) return writeRateBuildUp(projectId, next)
  return Promise.resolve()
}

export function applyLabourRatesToRateBuildUp(projectId, previousRows, nextRows) {
  if (!projectId || typeof window === "undefined") return Promise.resolve()
  const rows = readActualCostAnalysisRows(projectId)
  let changed = false
  const next = rows.map((row) => {
    if (isGrandTotalRow(row) || !text(row.plantName)) return row
    const preset = (nextRows || []).find((item) => compactKey(item.plantName) === compactKey(row.plantName))
    if (!preset) return row
    const nextValue = storedCell(preset, "laborCost")
    if (nextValue === "") return row
    const previous = previousPlantValue(previousRows, row.plantName, "laborCost")
    if (!samePreset(storedCell(row, "laborCost"), previous) && text(storedCell(row, "laborCost"))) return row
    if (storedCell(row, "laborCost") === nextValue) return row
    changed = true
    return applyCell(row, "laborCost", nextValue)
  })
  if (changed) return writeRateBuildUp(projectId, next)
  return Promise.resolve()
}

export function overlayPricingOnResourceLine(projectId, line) {
  if (!line || !projectId) return line
  const fuel = pricingFileFuelPrice(projectId)
  const materialPrice = pricingFileMaterialPrice(projectId, line.materialDescription)
  return {
    ...line,
    fuelPrice: fuel || line.fuelPrice || "",
    unitPrice: materialPrice || line.unitPrice || "",
  }
}

export function defaultFuelAllocated(projectId, plantName, buildUpValue, buildUpFormula) {
  const fromBuildUp = text(buildUpFormula) || text(buildUpValue)
  if (fromBuildUp) {
    return {
      value: isFormula(fromBuildUp) ? String(evaluateFormula(fromBuildUp) ?? "") : fromBuildUp,
      formula: isFormula(fromBuildUp) ? fromBuildUp : "",
    }
  }
  const preset = fuelAllocationForPlant(projectId, plantName)
  return {
    value: preset.formula ? String(evaluateFormula(preset.formula) ?? preset.value) : preset.value,
    formula: preset.formula,
  }
}

export function defaultLaborCost(projectId, plantName, buildUpValue, buildUpFormula) {
  const fromBuildUp = text(buildUpFormula) || text(buildUpValue)
  if (fromBuildUp) {
    return {
      value: isFormula(fromBuildUp) ? String(evaluateFormula(fromBuildUp) ?? "") : fromBuildUp,
      formula: isFormula(fromBuildUp) ? fromBuildUp : "",
    }
  }
  const preset = labourRateForPlant(projectId, plantName)
  return {
    value: preset.formula ? String(evaluateFormula(preset.formula) ?? preset.value) : preset.value,
    formula: preset.formula,
  }
}

export function refreshPricingFileFromRateBuildUp(projectId) {
  if (!projectId || typeof window === "undefined") return readPricingFileRows(projectId)
  const existing = readPricingFileRows(projectId, { persistSeed: true })
  const seeded = seedPricingRows(projectId)
  const byKey = new Map(existing.map((row) => [compactKey(row.description), row]))
  const merged = seeded.map((row) => {
    const previous = byKey.get(compactKey(row.description))
    if (!previous) return row
    return {
      ...row,
      id: previous.id || row.id,
      price: previous.edited ? previous.price : row.price,
      priceFormula: previous.edited ? previous.priceFormula : row.priceFormula,
      edited: Boolean(previous.edited),
    }
  })
  for (const row of existing) {
    if (!merged.some((item) => compactKey(item.description) === compactKey(row.description))) {
      merged.push(row)
    }
  }
  saveProjectRows(pricingStore, PRICING_FILE_STORAGE_KEY, projectId, merged)
  return merged
}

export { isPlantSubRow }

export function parsePlantCostAmount(value) {
  if (value === null || value === undefined || value === "") return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null

  const parsed = Number(String(value).replace(/[^0-9.-]/g, ""))
  return Number.isFinite(parsed) ? parsed : null
}

export function calculateFuelCost(fuelAllocated, fuelPrice) {
  const allocated = parsePlantCostAmount(fuelAllocated)
  const price = parsePlantCostAmount(fuelPrice)

  if (allocated === null || price === null) {
    return null
  }

  return Math.round(allocated * price * 100) / 100
}

export function calculateDailyPlantCost(fuelCost, plantHireCost) {
  if (fuelCost === null && plantHireCost === null) {
    return null
  }

  return Math.round(((fuelCost ?? 0) + (plantHireCost ?? 0)) * 100) / 100
}

export function calculateDailyRate(dailyPlantCost, production) {
  const cost = parsePlantCostAmount(dailyPlantCost)
  const output = parsePlantCostAmount(production)

  if (output != null && output > 0) {
    if (cost == null) return null
    return Math.round((cost / output) * 10000) / 10000
  }

  if (output === 0 && cost != null && cost > 0) return "N/A"
  if (output === 0 && (cost === 0 || cost == null)) return 0
  return null
}

export function roundMaterialAmount(value) {
  if (value === null || value === undefined) return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.round(numeric * 100) / 100
}

/** Unit prices keep up to 8 decimal places. */
export function roundMaterialUnitPrice(value) {
  if (value === null || value === undefined) return null
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return null
  return Math.round(numeric * 100000000) / 100000000
}

export function formatMaterialAmount(value) {
  if (value === null || value === undefined) return "—"

  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatMaterialCurrencyAmount(value) {
  if (value === null || value === undefined) return "—"

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatMaterialUnitPriceAmount(value) {
  if (value === null || value === undefined || value === "") return "—"
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return "—"

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  }).format(numeric)
}

export function formatMaterialRate(value) {
  if (value === "N/A") return "N/A"
  if (value === null || value === undefined) return "—"
  return formatMaterialCurrencyAmount(value)
}

export function formatDailyRate(value) {
  if (value === "N/A") return "N/A"
  if (value === null || value === undefined) return "—"

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value)
}

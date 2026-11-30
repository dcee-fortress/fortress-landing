const FUEL_NAMES = [
  { key: "petrol", label: "Petrol" },
  { key: "diesel", label: "Diesel" },
  { key: "blend", label: "Blend" },
  { key: "oil", label: "Oil" },
]

export function extractFuelName(description) {
  const raw = String(description || "").trim()
  const text = raw.toLowerCase()
  for (const fuel of FUEL_NAMES) {
    if (new RegExp(`\\b${fuel.key}s?\\b`).test(text)) return fuel.label
  }
  // Keep custom fuel names so entered quantities still roll into dashboards / site report.
  return raw
}

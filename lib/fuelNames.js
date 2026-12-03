export const FUEL_NAMES = [
  { key: "petrol", label: "Petrol" },
  { key: "diesel", label: "Diesel" },
  { key: "blend", label: "Blend" },
]

/** Blend, Petrol, or Diesel. Any other description, including materials, is not a fuel name. */
export function extractFuelName(description) {
  const text = String(description || "").trim().toLowerCase()
  if (!text) return ""
  const exact = FUEL_NAMES.find((fuel) => fuel.key === text || fuel.label.toLowerCase() === text)
  if (exact) return exact.label
  for (const fuel of FUEL_NAMES) {
    if (new RegExp(`\\b${fuel.key}s?\\b`).test(text)) return fuel.label
  }
  return ""
}

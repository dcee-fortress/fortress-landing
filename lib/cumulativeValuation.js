import { CHADCOMBE_CUMULATIVE_ROWS, CHADCOMBE_PROJECT_ID } from "@/lib/chadcombeCumulativeRows"
import { getGroveItem } from "@/lib/groveClientStore"

export const CUMULATIVE_VALUATION_KEY = "grove-cumulative-valuation"

/** Chadcombe's uploaded cumulative sheet. Another project's BOQ does not use it. */
export function readCumulativeValuationRows(projectId) {
  if (!projectId) return []
  const stored = readStoredCumulativeRows(projectId)
  if (stored.length > 0) return stored
  if (projectId === CHADCOMBE_PROJECT_ID) return CHADCOMBE_CUMULATIVE_ROWS
  return []
}

function readStoredCumulativeRows(projectId) {
  if (typeof window === "undefined") return []
  const raw = getGroveItem(CUMULATIVE_VALUATION_KEY)
  if (typeof raw !== "string" || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    const bucket = parsed?.[projectId]
    const rows = Array.isArray(bucket) ? bucket : bucket?.rows
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

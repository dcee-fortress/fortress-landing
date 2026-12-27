import { CHADCOMBE_CUMULATIVE_ROWS, CHADCOMBE_PROJECT_ID } from "@/lib/chadcombeCumulativeRows"
import { getGroveItem, setGroveItem } from "@/lib/groveClientStore"
import { boqBillKey, normalizeBoqDescription } from "@/lib/boqData"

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

function readCumulativeStore() {
  if (typeof window === "undefined") return {}
  const raw = getGroveItem(CUMULATIVE_VALUATION_KEY)
  if (typeof raw !== "string" || !raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

export function writeCumulativeValuationRows(projectId, rows) {
  if (!projectId || typeof window === "undefined") return
  const store = readCumulativeStore()
  store[projectId] = Array.isArray(rows) ? rows : []
  setGroveItem(CUMULATIVE_VALUATION_KEY, JSON.stringify(store))
  void import("@/lib/saveToPostgres")
    .then(({ writeGroveJson }) => writeGroveJson(CUMULATIVE_VALUATION_KEY, store, { replace: true }))
    .catch(() => {})
}

export function renameCumulativeValuationDescription(
  projectId,
  { oldDescription = "", newDescription = "", billNo = "" } = {}
) {
  const nextText = String(newDescription ?? "").trim()
  if (!projectId || !nextText) return false
  const rows = readCumulativeValuationRows(projectId)
  if (!rows.length) return false
  const bill = boqBillKey(billNo)
  const oldKey = normalizeBoqDescription(oldDescription)
  let changed = false
  const next = rows.map((row) => {
    const rowBill = boqBillKey(row?.billNo)
    const byBill =
      bill &&
      rowBill === bill &&
      (!oldKey || normalizeBoqDescription(row?.description) === oldKey)
    const byText = !bill && oldKey && normalizeBoqDescription(row?.description) === oldKey
    if (!byBill && !byText) return row
    if (String(row?.description ?? "") === nextText) return row
    changed = true
    return { ...row, description: nextText }
  })
  if (changed) writeCumulativeValuationRows(projectId, next)
  return changed
}

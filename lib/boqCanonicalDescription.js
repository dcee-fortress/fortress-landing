import {
  readActualCostAnalysisRows,
  isGrandTotalRow,
  isPlantSubRow,
} from "@/lib/actualCostAnalysis"
import {
  boqBillKey,
  findBoqItemForBill,
  findBoqItemForDescription,
  getProjectBoqs,
  isMeasurableBoqActivity,
} from "@/lib/boqData"

function rateBuildUpRowForBill(projectId, billNo, boqItemId = "", description = "") {
  const bill = boqBillKey(billNo)
  const itemId = String(boqItemId ?? "").trim()
  const rows = readActualCostAnalysisRows(projectId)
  if (itemId) {
    const byId = rows.find(
      (row) =>
        !isPlantSubRow(row) &&
        !isGrandTotalRow(row) &&
        !row?.isBoqHeading &&
        String(row?.boqItemId ?? "").trim() === itemId
    )
    if (byId) return byId
  }
  const needle = String(description ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
  if (bill && needle) {
    const byBillAndText = rows.find(
      (row) =>
        !isPlantSubRow(row) &&
        !isGrandTotalRow(row) &&
        !row?.isBoqHeading &&
        boqBillKey(row?.billNo) === bill &&
        String(row?.activityDescription ?? "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim() === needle
    )
    if (byBillAndText) return byBillAndText
  }
  if (!bill) return null
  const sameBill = rows.filter(
    (row) =>
      !isPlantSubRow(row) &&
      !isGrandTotalRow(row) &&
      !row?.isBoqHeading &&
      boqBillKey(row?.billNo) === bill
  )
  return sameBill.length === 1 ? sameBill[0] : null
}

function descriptionKey(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
}

function isTruncatedCopy(shortText, fullText) {
  const shorter = descriptionKey(shortText)
  const longer = descriptionKey(fullText)
  if (!shorter || !longer || shorter === longer) return false
  if (shorter.length < 8) return longer.includes(shorter)
  if (longer.startsWith(shorter) || longer.endsWith(shorter) || longer.includes(shorter)) return true
  const tail = shorter.replace(/^(no|item)\s+/, "")
  return tail.length >= 16 && longer.endsWith(tail)
}

function fullerDescription(...values) {
  return values
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)[0] || ""
}

/** Rate build-up wording wins when it was edited; a truncated leftover keeps the full BOQ line. */
export function canonicalActivityDescription(projectId, source = {}) {
  if (!projectId) return String(source?.activityDescription ?? source?.description ?? source?.itemName ?? "").trim()
  const billNo = source?.billNo || source?.itemNo || ""
  const sourceText = source?.activityDescription || source?.description || source?.itemName || ""
  const boq =
    findBoqItemForDescription(projectId, sourceText, source) ||
    findBoqItemForBill(projectId, billNo, sourceText)
  const buildUp = rateBuildUpRowForBill(
    projectId,
    billNo || boq?.itemNo,
    source?.boqItemId || boq?.boqItemId || boq?.id,
    sourceText || boq?.itemName
  )
  const edited = String(buildUp?.activityDescription ?? "").trim()
  const uploaded = String(buildUp?.boqSourceDescription ?? "").trim()
  const boqText = String(boq?.itemName ?? "").trim()
  const full = fullerDescription(edited, uploaded, boqText, sourceText)
  if (edited && uploaded && edited !== uploaded) {
    if (isTruncatedCopy(edited, uploaded) || isTruncatedCopy(edited, boqText)) return full
    return edited
  }
  if (edited && boqText && edited !== boqText && isTruncatedCopy(edited, boqText)) return full
  if (boqText && sourceText && isTruncatedCopy(sourceText, boqText)) return full
  if (boqText) return boqText
  if (edited) return edited
  return String(source?.activityDescription ?? source?.description ?? source?.itemName ?? "").trim()
}

export function overlayCanonicalActivity(projectId, row) {
  if (!row || typeof row !== "object") return row
  if (row.isSectionTotal || row.isBillSummary || row.isProjectTotal || row.isBoqHeading) return row
  const description = canonicalActivityDescription(projectId, row)
  const boq =
    findBoqItemForDescription(projectId, description || row.activityDescription || row.description, row) ||
    findBoqItemForBill(projectId, row.billNo || row.itemNo, description || row.activityDescription || row.description)
  if (!description && !boq) return row
  return {
    ...row,
    activityDescription: description || row.activityDescription,
    description: row.description != null ? description || row.description : row.description,
    billNo: String(row.billNo || boq?.itemNo || "").trim(),
    unit: String(row.unit || boq?.unit || "").trim(),
    boqId: row.boqId || boq?.boqId || "",
    boqItemId: row.boqItemId || boq?.boqItemId || boq?.id || "",
  }
}

export function listCanonicalBoqActivities(projectId) {
  return getProjectBoqs(projectId).flatMap((boq) =>
    (boq.items ?? [])
      .filter((item) => isMeasurableBoqActivity(item))
      .map((item) => ({
        ...item,
        activityDescription: canonicalActivityDescription(projectId, {
          ...item,
          billNo: item.itemNo,
          activityDescription: item.itemName,
        }),
      }))
  )
}

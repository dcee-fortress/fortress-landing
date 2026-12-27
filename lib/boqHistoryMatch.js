import {
  isGrandTotalRow,
  isPlantSubRow,
  rateBuildUpRowFillScore,
  readActualCostAnalysisRows,
  saveActualCostAnalysisRows,
} from "@/lib/actualCostAnalysis"
import {
  boqBillKey,
  getProjectBoqs,
  isMeasurableBoqActivity,
  listHistoryBoqItems,
  normalizeBoqDescription,
  readProjectBoqHistoryMatch,
  updateProjectBoqItems,
  writeProjectBoqHistoryMatch,
} from "@/lib/boqData"
import { renameActivityDescriptionEverywhere } from "@/lib/boqDescriptionSync"
import { keywordScore, tokenize } from "@/lib/textMatch"

const MATCH_THRESHOLD = 0.34

const QS_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "shall",
  "include",
  "including",
  "same",
  "all",
  "any",
  "not",
  "are",
  "was",
  "were",
  "into",
  "onto",
  "over",
  "under",
  "item",
  "items",
  "allow",
  "provide",
  "works",
  "work",
])

function qsKeywords(text) {
  return tokenize(text).filter((word) => !QS_STOP_WORDS.has(word))
}

export function combinedHistoryDescription(descriptions) {
  const unique = [...new Set((descriptions ?? []).map((text) => String(text ?? "").trim()).filter(Boolean))]
  if (unique.length === 0) return ""
  if (unique.length === 1) return unique[0]
  const counts = new Map()
  for (const text of unique) {
    for (const word of new Set(qsKeywords(text))) {
      counts.set(word, (counts.get(word) || 0) + 1)
    }
  }
  const shared = [...counts.entries()]
    .filter(([, count]) => count >= Math.min(2, unique.length))
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([word]) => word)
  if (shared.length === 0) return unique[0]
  const lead = unique[0]
  const missing = shared.filter((word) => !normalizeBoqDescription(lead).includes(word))
  return missing.length ? `${lead} ${missing.join(" ")}`.trim() : lead
}

function historyScore(uploaded, history) {
  const left = keywordScore(uploaded, history)
  const right = keywordScore(history, uploaded)
  const uploadedWords = new Set(qsKeywords(uploaded))
  const historyWords = qsKeywords(history)
  const shared = historyWords.filter((word) => uploadedWords.has(word)).length
  const keywordShare = historyWords.length ? shared / historyWords.length : 0
  return Math.max(left, right, keywordShare)
}

function currentBuildUpIsBlank(projectId) {
  const rows = readActualCostAnalysisRows(projectId)
  return !rows.some((row) => {
    if (isPlantSubRow(row) || isGrandTotalRow(row) || row?.isBoqHeading) return false
    const kids = rows.filter((item) => isPlantSubRow(item) && item.parentId === row.id)
    return rateBuildUpRowFillScore(row) > 0 || kids.some((kid) => rateBuildUpRowFillScore(kid) > 0)
  })
}

export function listFortressHistoryDescriptions(projectId) {
  const seen = new Set()
  const list = []
  for (const item of listHistoryBoqItems()) {
    const key = normalizeBoqDescription(item.description)
    if (!key || seen.has(key)) continue
    seen.add(key)
    list.push(item.description)
  }
  void projectId
  return list
}

export function suggestHistoryDescriptions(projectId, query, limit = 8) {
  const needle = String(query ?? "").trim().toLowerCase()
  const descriptions = listFortressHistoryDescriptions(projectId)
  if (!needle) return descriptions.slice(0, limit)
  return descriptions
    .map((text) => ({
      text,
      score: text.toLowerCase().includes(needle) ? 1 : keywordScore(needle, text),
    }))
    .filter((item) => item.score >= 0.2)
    .sort((left, right) => right.score - left.score || left.text.localeCompare(right.text))
    .slice(0, limit)
    .map((item) => item.text)
}

export function historyDescriptionExists(projectId, text) {
  const key = normalizeBoqDescription(text)
  if (!key) return false
  return listFortressHistoryDescriptions(projectId).some(
    (description) => normalizeBoqDescription(description) === key
  )
}

export function buildBoqHistoryMatchRows(projectId) {
  const currentItems = getProjectBoqs(projectId).flatMap((boq) =>
    (boq.items ?? [])
      .filter((item) => isMeasurableBoqActivity(item))
      .map((item) => ({
        ...item,
        boqId: item.boqId || boq.id,
        boqItemId: item.boqItemId || item.id,
      }))
  )
  const history = listHistoryBoqItems({ excludeProjectId: projectId }).filter(
    (item) => item.projectId !== projectId
  )
  return currentItems.map((item) => {
    const uploaded = String(item.itemName ?? "").trim()
    const ranked = history
      .map((candidate) => ({
        ...candidate,
        score: historyScore(uploaded, candidate.description),
      }))
      .filter((candidate) => candidate.score >= MATCH_THRESHOLD)
      .sort((left, right) => right.score - left.score)
    const best = ranked[0] || null
    const related = best
      ? ranked.filter((candidate) => candidate.score >= best.score - 0.08).map((candidate) => candidate.description)
      : []
    return {
      id: `${item.boqId}::${item.boqItemId}`,
      billNo: String(item.itemNo ?? "").trim(),
      boqId: item.boqId,
      boqItemId: item.boqItemId,
      uploadedDescription: uploaded,
      historyDescription: best ? combinedHistoryDescription(related) : "",
      historySourceDescription: best?.description || "",
      historyProjectId: best?.projectId || "",
      historyBillNo: best?.billNo || "",
      approved: false,
      score: best?.score ?? 0,
    }
  })
}

export function shouldShowBoqHistoryMatch(projectId) {
  if (!projectId || typeof window === "undefined") return false
  const boq = getProjectBoqs(projectId)[0]
  if (!boq) return false
  const state = readProjectBoqHistoryMatch(projectId)
  if (state?.confirmedAt && state?.boqId === boq.id) return false
  if (!currentBuildUpIsBlank(projectId) && !state?.pending) return false
  if (!currentBuildUpIsBlank(projectId)) return false
  const rows = buildBoqHistoryMatchRows(projectId)
  return rows.some((row) => row.historyDescription)
}

function historyGroupFor(row) {
  const projectId = row?.historyProjectId
  if (!projectId) return null
  const rows = readActualCostAnalysisRows(projectId)
  const bill = boqBillKey(row.historyBillNo)
  const sourceKey = normalizeBoqDescription(row.historySourceDescription || row.historyDescription)
  const mains = rows.filter(
    (item) => !isPlantSubRow(item) && !isGrandTotalRow(item) && !item?.isBoqHeading
  )
  const parent =
    mains.find(
      (item) =>
        bill &&
        boqBillKey(item.billNo) === bill &&
        sourceKey &&
        (normalizeBoqDescription(item.activityDescription) === sourceKey ||
          normalizeBoqDescription(item.boqSourceDescription) === sourceKey)
    ) ||
    mains.find((item) => sourceKey && normalizeBoqDescription(item.activityDescription) === sourceKey) ||
    (bill && mains.filter((item) => boqBillKey(item.billNo) === bill).length === 1
      ? mains.find((item) => boqBillKey(item.billNo) === bill)
      : null)
  if (!parent) return null
  return {
    parent,
    plants: rows.filter((item) => isPlantSubRow(item) && item.parentId === parent.id),
    grand: rows.find((item) => isGrandTotalRow(item) && item.parentId === parent.id) ?? null,
  }
}

function copyHistoryOntoCurrent(currentRows, match) {
  const group = historyGroupFor(match)
  if (!group) return currentRows
  const bill = boqBillKey(match.billNo)
  const parentIndex = currentRows.findIndex(
    (row) =>
      !isPlantSubRow(row) &&
      !isGrandTotalRow(row) &&
      !row?.isBoqHeading &&
      ((match.boqItemId && String(row.boqItemId ?? "") === String(match.boqItemId)) ||
        (bill &&
          boqBillKey(row.billNo) === bill &&
          normalizeBoqDescription(row.activityDescription) ===
            normalizeBoqDescription(match.uploadedDescription)))
  )
  if (parentIndex < 0) return currentRows
  const parent = currentRows[parentIndex]
  const nextParent = {
    ...parent,
    ...group.parent,
    id: parent.id,
    boqId: parent.boqId,
    boqItemId: parent.boqItemId,
    billNo: parent.billNo || match.billNo,
    activityDescription: match.uploadedDescription || parent.activityDescription,
    boqSourceDescription: match.uploadedDescription || parent.boqSourceDescription,
    parentId: undefined,
    isPlantSubRow: false,
    isGrandTotal: false,
  }
  const withoutKids = currentRows.filter(
    (row) => row.id === parent.id || row.parentId !== parent.id
  )
  const insertAt = withoutKids.findIndex((row) => row.id === parent.id)
  const plants = group.plants.map((plant, index) => ({
    ...plant,
    id: `${parent.id}-hist-plant-${index}`,
    parentId: parent.id,
    isPlantSubRow: true,
    isGrandTotal: false,
    activityDescription: nextParent.activityDescription,
  }))
  const grand = group.grand
    ? {
        ...group.grand,
        id: `${parent.id}-hist-grand`,
        parentId: parent.id,
        isGrandTotal: true,
        isPlantSubRow: false,
        activityDescription: "Grand total",
      }
    : null
  const next = [...withoutKids]
  next[insertAt] = nextParent
  next.splice(insertAt + 1, 0, ...plants, ...(grand ? [grand] : []))
  return next
}

export function applyApprovedHistoryMatches(projectId, matchRows) {
  for (const match of matchRows ?? []) {
    const uploaded = String(match?.uploadedDescription ?? "").trim()
    if (!uploaded) continue
    const boq = getProjectBoqs(projectId).find((item) => item.id === match.boqId) || getProjectBoqs(projectId)[0]
    const current = (boq?.items ?? []).find(
      (item) => String(item.boqItemId ?? item.id ?? "") === String(match.boqItemId ?? "")
    )
    const previous = String(current?.itemName ?? "").trim()
    if (previous && previous !== uploaded && boq) {
      updateProjectBoqItems(
        projectId,
        boq.id,
        (boq.items ?? []).map((item) =>
          String(item.boqItemId ?? item.id ?? "") === String(match.boqItemId ?? "")
            ? { ...item, itemName: uploaded }
            : item
        )
      )
      renameActivityDescriptionEverywhere(projectId, {
        oldDescription: previous,
        newDescription: uploaded,
        boqId: boq.id,
        boqItemId: match.boqItemId,
        billNo: match.billNo,
        skipBoq: true,
      })
    }
  }
  let rows = readActualCostAnalysisRows(projectId)
  for (const match of matchRows ?? []) {
    if (!match?.approved || !match.historyDescription) continue
    rows = copyHistoryOntoCurrent(rows, match)
  }
  saveActualCostAnalysisRows(projectId, rows, { remember: true, syncBoq: true })
  const boq = getProjectBoqs(projectId)[0]
  writeProjectBoqHistoryMatch(projectId, {
    boqId: boq?.id || "",
    pending: false,
    confirmedAt: new Date().toISOString(),
    rows: matchRows,
  })
  return rows
}

export function skipBoqHistoryMatch(projectId) {
  const boq = getProjectBoqs(projectId)[0]
  writeProjectBoqHistoryMatch(projectId, {
    boqId: boq?.id || "",
    pending: false,
    confirmedAt: new Date().toISOString(),
    skipped: true,
  })
}

import { normalizeBoqDescription } from "@/lib/boqData"
import { keepExtendedDescription, preferHeadedDescription } from "@/lib/boqSubItemDescriptions"
import {
  applyCalendarFilesToRegistry,
  parseRegistryJson,
} from "@/lib/projectCalendarEnsure"

export const PROJECTS_REGISTRY_KEY = "grove-projects-registry"
export const DELETED_PROJECT_IDS_KEY = "grove-deleted-project-ids"
export const STORAGE_UPDATED_AT_KEY = "grove-storage-updated-at"

export const SHARED_STORAGE_KEYS = [
  "grove-primary-project-data",
  "grove-material-schedules",
  "grove-material-schedule-drafts",
  "grove-actual-cost-analysis",
  "grove-daily-production-costing",
  "grove-rate-build-up-memory",
  "grove-cumulative-valuation",
  "grove-site-report-notes",
  "grove-valuation-variations",
  "grove-petty-cash",
  "grove-food-cash",
  "grove-goods-received",
  "grove-material-on-site",
  "grove-material-analysis",
  "grove-goods-acquired",
  "grove-bulk-material-request",
  "grove-material-receipts",
  "grove-material-site-stock",
  "grove-ppe-received",
  "grove-ppe-issued",
  "grove-induction-registers",
  "grove-sheq-site-inspection",
  "grove-sheq-incident",
  "grove-sheq-weekly-report",
  "grove-sheq-home-alerts",
  "grove-file-trash",
  "grove-projects-registry",
  "grove-deleted-project-ids",
  "grove-storage-updated-at",
  "grove-boq",
  "grove-boq-description-memory",
  "grove-material-formula-memory",
  "grove-plant-cost",
  "grove-plant-hours",
  "grove-equipment-hours",
  "grove-plant-operator-registers",
  "grove-site-staff-registers",
  "grove-labor-registers",
  "grove-ceo-dashboard-credentials",
  "grove-pricing-file",
  "grove-fuel-allocation",
  "grove-labour-rates",
]

export const RETIRED_PROJECT_IDS = [
  "p-1787899647065",
  "p-1788540769118",
  "p-1788878148584",
  "p-1788870349460",
  "p-1788872553795",
  "p-1788874385472",
  "p-1788874456061",
  "p-1788874834108",
  "p-1788878089689",
  "p-1788934048035",
  "p-1788954486983",
]

export function countRegistryProjects(raw) {
  const value = typeof raw === "string" ? raw : raw?.[PROJECTS_REGISTRY_KEY]
  return (parseRegistryJson(typeof value === "string" ? value : "").projects ?? []).filter(
    (project) => project?.id
  ).length
}

export function keepRicherRegistryValue(localValue, incomingValue, options = {}) {
  const left = parseRegistryJson(typeof localValue === "string" ? localValue : "")
  const right = parseRegistryJson(typeof incomingValue === "string" ? incomingValue : "")
  const leftIds = new Set((left.projects ?? []).map((project) => project?.id).filter(Boolean))
  const rightIds = new Set((right.projects ?? []).map((project) => project?.id).filter(Boolean))
  const incomingIsEmpty = rightIds.size === 0
  if (options.allowEmptyReplace && incomingIsEmpty) {
    const deletedIds = mergeDeletedProjectIdLists(
      left.deletedIds ?? [],
      right.deletedIds ?? [],
      [...leftIds],
      RETIRED_PROJECT_IDS
    )
    return JSON.stringify({ projects: [], files: {}, deletedIds })
  }
  const keepExistingWhenIncomingEmpty = incomingIsEmpty && leftIds.size > 0
  const incomingDeleted = new Set(right.deletedIds ?? [])

  const deletedSet = new Set()
  for (const id of mergeDeletedProjectIdLists(left.deletedIds ?? [], right.deletedIds ?? [], RETIRED_PROJECT_IDS)) {
    if (rightIds.has(id)) continue
    if (leftIds.has(id) && (keepExistingWhenIncomingEmpty || !incomingDeleted.has(id))) continue
    deletedSet.add(id)
  }

  const projectsById = new Map()

  for (const project of left.projects ?? []) {
    if (project?.id && !deletedSet.has(project.id) && !isDemoRecord(project)) {
      projectsById.set(project.id, project)
    }
  }

  for (const project of right.projects ?? []) {
    if (!project?.id || isDemoRecord(project)) continue
    deletedSet.delete(project.id)
    projectsById.set(project.id, { ...projectsById.get(project.id), ...project })
  }

  const fileIds = new Set([
    ...Object.keys(left.files ?? {}),
    ...Object.keys(right.files ?? {}),
    ...projectsById.keys(),
  ])
  const files = {}
  for (const id of fileIds) {
    if (deletedSet.has(id)) continue
    files[id] = mergeProjectFileBuckets(left.files?.[id], right.files?.[id])
  }
  const liveIds = new Set(projectsById.keys())

  // Fill missing valuation days through today and keep newest-first order.
  // Without this, sync merges can leave today missing or stuck at the bottom.
  const applied = applyCalendarFilesToRegistry({
    projects: [...projectsById.values()],
    files,
    deletedIds: [...deletedSet].filter((id) => !liveIds.has(id)),
  })

  return JSON.stringify(applied.registry)
}

export function scoreSharedStorage(store = {}) {
  if (!store || typeof store !== "object") return 0

  const registry = parseRegistryJson(
    typeof store[PROJECTS_REGISTRY_KEY] === "string" ? store[PROJECTS_REGISTRY_KEY] : ""
  )
  const projectCount = (registry.projects ?? []).filter((project) => project?.id).length
  let bytes = 0
  for (const key of SHARED_STORAGE_KEYS) {
    if (key === PROJECTS_REGISTRY_KEY || key === DELETED_PROJECT_IDS_KEY || key === STORAGE_UPDATED_AT_KEY) continue
    if (typeof store[key] === "string") bytes += store[key].length
  }
  return projectCount * 1_000_000_000 + bytes
}

function slimProjectFileBucket(bucket) {
  if (!bucket || typeof bucket !== "object") {
    return {
      daily: [],
      weekly: [],
      monthly: [],
      deletedDailyIds: [],
      progressReports: [],
      weeklyProgressReports: [],
      dailyProgressReports: [],
    }
  }

  const progressReports = Array.isArray(bucket.progressReports) ? bucket.progressReports : []
  const weeklyProgressReports = Array.isArray(bucket.weeklyProgressReports)
    ? bucket.weeklyProgressReports
    : progressReports
  const dailyProgressReports = Array.isArray(bucket.dailyProgressReports)
    ? bucket.dailyProgressReports
    : []

  return {
    daily: Array.isArray(bucket.daily) ? bucket.daily : [],
    weekly: Array.isArray(bucket.weekly) ? bucket.weekly : [],
    monthly: Array.isArray(bucket.monthly) ? bucket.monthly : [],
    deletedDailyIds: Array.isArray(bucket.deletedDailyIds) ? bucket.deletedDailyIds : [],
    progressReports,
    weeklyProgressReports,
    dailyProgressReports,
  }
}

function pickRicherFileList(left = [], right = [], options = {}) {
  const leftList = Array.isArray(left) ? left : []
  const rightList = Array.isArray(right) ? right : []
  if (rightList.length === 0 && leftList.length === 0) return []
  if (rightList.length === 0) {
    return options.sortDesc ? [...leftList].sort((a, b) => String(b.id).localeCompare(String(a.id))) : leftList
  }
  if (leftList.length === 0) {
    return options.sortDesc ? [...rightList].sort((a, b) => String(b.id).localeCompare(String(a.id))) : rightList
  }

  const merged = new Map()
  for (const item of leftList) {
    if (item?.id) merged.set(item.id, item)
  }
  for (const item of rightList) {
    if (!item?.id) continue
    const previous = merged.get(item.id)
    merged.set(item.id, previous ? { ...previous, ...item } : item)
  }
  const values = [...merged.values()]
  if (options.sortDesc) {
    values.sort((a, b) => String(b.id).localeCompare(String(a.id)))
  }
  return values
}

function mergeProjectFileBuckets(leftBucket, rightBucket) {
  if (!leftBucket) return slimProjectFileBucket(rightBucket)
  if (!rightBucket) return slimProjectFileBucket(leftBucket)

  const left = slimProjectFileBucket(leftBucket)
  const right = slimProjectFileBucket(rightBucket)

  return {
    daily: pickRicherFileList(left.daily, right.daily, { sortDesc: true }),
    weekly: pickRicherFileList(left.weekly, right.weekly, { sortDesc: true }),
    monthly: pickRicherFileList(left.monthly, right.monthly, { sortDesc: true }),
    deletedDailyIds: [
      ...new Set([...(left.deletedDailyIds ?? []), ...(right.deletedDailyIds ?? [])].filter(Boolean)),
    ],
    progressReports: pickRicherFileList(left.progressReports, right.progressReports, { sortDesc: true }),
    weeklyProgressReports: pickRicherFileList(
      left.weeklyProgressReports,
      right.weeklyProgressReports,
      { sortDesc: true }
    ),
    dailyProgressReports: pickRicherFileList(
      left.dailyProgressReports,
      right.dailyProgressReports,
      { sortDesc: true }
    ),
  }
}

export function slimProjectsRegistryValue(raw) {
  try {
    const parsed = JSON.parse(typeof raw === "string" ? raw : "{}")
    const projects = Array.isArray(parsed.projects) ? parsed.projects.filter((project) => project?.id) : []
    const liveIds = new Set(projects.map((project) => project.id))
    const deletedIds = (Array.isArray(parsed.deletedIds) ? parsed.deletedIds : []).filter(
      (id) => typeof id === "string" && id && !liveIds.has(id)
    )
    const sourceFiles = parsed.files && typeof parsed.files === "object" ? parsed.files : {}
    const files = {}
    for (const projectId of liveIds) {
      const bucket = sourceFiles[projectId]
      if (!bucket) continue
      files[projectId] = slimProjectFileBucket(bucket)
    }
    return JSON.stringify({
      projects,
      files,
      deletedIds,
    })
  } catch {
    return JSON.stringify({ projects: [], files: {}, deletedIds: [] })
  }
}

export function reconcileLiveProjectsWithTombstones(storage = {}) {
  const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
  const liveIds = new Set((registry.projects ?? []).map((project) => project?.id).filter(Boolean))
  const deleted = collectDeletedProjectIds(storage).filter((id) => !liveIds.has(id))

  return {
    ...storage,
    [DELETED_PROJECT_IDS_KEY]: JSON.stringify(deleted),
    [PROJECTS_REGISTRY_KEY]: JSON.stringify({
      ...registry,
      deletedIds: deleted,
    }),
  }
}

export function pickRichestSharedStorage(...stores) {
  let best = null
  let bestScore = -1
  for (const store of stores) {
    if (!store || typeof store !== "object") continue
    const score = scoreSharedStorage(store)
    if (score > bestScore) {
      best = store
      bestScore = score
    }
  }
  return best
}

export function parseDeletedProjectIds(raw) {
  if (Array.isArray(raw)) {
    return raw.filter((id) => typeof id === "string" && id)
  }
  if (typeof raw !== "string" || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id) : []
  } catch {
    return []
  }
}

export function mergeDeletedProjectIdLists(...lists) {
  const ids = new Set()
  for (const list of lists) {
    for (const id of parseDeletedProjectIds(list)) ids.add(id)
  }
  return [...ids]
}

export function emptySharedStorage() {
  const storage = {}
  for (const key of SHARED_STORAGE_KEYS) {
    if (key === PROJECTS_REGISTRY_KEY) {
      storage[key] = JSON.stringify({ projects: [], files: {}, deletedIds: [...RETIRED_PROJECT_IDS] })
    } else if (key === DELETED_PROJECT_IDS_KEY) {
      storage[key] = JSON.stringify([...RETIRED_PROJECT_IDS])
    } else if (key === STORAGE_UPDATED_AT_KEY) {
      storage[key] = JSON.stringify({ updatedAt: "1970-01-01T00:00:00.000Z" })
    } else {
      storage[key] = "{}"
    }
  }
  return storage
}

export const DISCARDED_PROJECT_NAMES = ["sync stability test"]

function isDiscardedProjectName(name) {
  return DISCARDED_PROJECT_NAMES.includes(String(name ?? "").trim().toLowerCase())
}

function isDemoRecord(value) {
  if (!value || typeof value !== "object") return false
  if (value.demo === true) return true
  if (isDiscardedProjectName(value.name)) return true
  const id = String(value.id ?? "")
  const details = String(value.details ?? "")
  return id.startsWith("demo-") || details.includes("Local dev sample")
}

export function stripDemoDeep(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => !isDemoRecord(item)).map(stripDemoDeep)
  }
  if (!value || typeof value !== "object") return value
  if (isDemoRecord(value)) return undefined

  if (Array.isArray(value.projects)) {
    const discardedIds = new Set(
      (value.projects ?? [])
        .filter((project) => isDemoRecord(project))
        .map((project) => project?.id)
        .filter(Boolean)
    )
    const projects = (value.projects ?? [])
      .filter((project) => project?.id && !discardedIds.has(project.id))
      .map((project) => stripDemoDeep(project) ?? project)
    const files = { ...(value.files ?? {}) }
    for (const id of discardedIds) delete files[id]
    return {
      ...value,
      projects,
      files,
      deletedIds: [...new Set([...(value.deletedIds ?? []), ...discardedIds].filter(Boolean))],
    }
  }

  const out = {}
  for (const [key, nested] of Object.entries(value)) {
    if (key.startsWith("demo-")) continue
    const next = stripDemoDeep(nested)
    if (next !== undefined) out[key] = next
  }
  return out
}

export function stripDemoSharedValue(raw) {
  if (typeof raw !== "string" || !raw) return raw
  try {
    const parsed = JSON.parse(raw)
    const stripped = stripDemoDeep(parsed)
    return JSON.stringify(stripped ?? (Array.isArray(parsed) ? [] : {}))
  } catch {
    return raw
  }
}

export function stripDemoSharedStorage(storage = {}) {
  const cleaned = {}
  for (const [key, value] of Object.entries(storage)) {
    cleaned[key] = typeof value === "string" ? stripDemoSharedValue(value) : value
  }
  return cleaned
}

function keyBelongsToDeletedProject(key, deletedIds) {
  if (deletedIds.has(key)) return true
  const projectId = String(key).split("::")[0]
  return deletedIds.has(projectId)
}

export function purgeDeletedProjectsFromStorage(storage = {}) {
  const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
  const deletedIds = new Set((registry.deletedIds ?? []).filter((id) => typeof id === "string" && id))
  if (deletedIds.size === 0) return storage

  const next = { ...storage }
  if (Array.isArray(registry.projects) || registry.files) {
    const projects = (registry.projects ?? []).filter((project) => !deletedIds.has(project.id))
    const files = { ...(registry.files ?? {}) }
    for (const projectId of deletedIds) {
      delete files[projectId]
    }
    next[PROJECTS_REGISTRY_KEY] = JSON.stringify({
      ...registry,
      deletedIds: [...deletedIds],
      projects,
      files,
    })
  }

  for (const [key, raw] of Object.entries(next)) {
    if (key === PROJECTS_REGISTRY_KEY || typeof raw !== "string") continue
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue
      let changed = false
      const cleaned = {}
      for (const [nestedKey, value] of Object.entries(parsed)) {
        if (keyBelongsToDeletedProject(nestedKey, deletedIds)) {
          changed = true
          continue
        }
        cleaned[nestedKey] = value
      }
      if (changed) next[key] = JSON.stringify(cleaned)
    } catch {
      // Leave non-JSON values unchanged.
    }
  }

  return next
}

export function collectDeletedProjectIds(...stores) {
  const ids = new Set()
  for (const store of stores) {
    if (!store || typeof store !== "object") continue
    const registry = parseRegistryJson(store[PROJECTS_REGISTRY_KEY])
    for (const id of registry.deletedIds ?? []) {
      if (typeof id === "string" && id) ids.add(id)
    }
    for (const id of parseDeletedProjectIds(store[DELETED_PROJECT_IDS_KEY])) {
      ids.add(id)
    }
  }
  return [...ids]
}

export function applyDeletedProjectIds(storage = {}, extraIds = []) {
  const registry = parseRegistryJson(storage[PROJECTS_REGISTRY_KEY])
  const liveIds = new Set(
    (registry.projects ?? [])
      .map((project) => project?.id)
      .filter((id) => id && !RETIRED_PROJECT_IDS.includes(id))
  )
  const deletedIds = mergeDeletedProjectIdLists(
    registry.deletedIds ?? [],
    storage[DELETED_PROJECT_IDS_KEY],
    extraIds,
    RETIRED_PROJECT_IDS
  ).filter((id) => !liveIds.has(id))
  if (deletedIds.length === 0) {
    return {
      ...storage,
      [DELETED_PROJECT_IDS_KEY]: "[]",
      [PROJECTS_REGISTRY_KEY]: JSON.stringify({
        ...registry,
        deletedIds: [],
      }),
    }
  }

  return purgeDeletedProjectsFromStorage({
    ...storage,
    [DELETED_PROJECT_IDS_KEY]: JSON.stringify(deletedIds),
    [PROJECTS_REGISTRY_KEY]: JSON.stringify({
      ...registry,
      deletedIds,
    }),
  })
}

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(",")}}`
}

export function jsonValuesEqual(a, b) {
  if (a === b) return true
  if (typeof a !== "string" || typeof b !== "string") return false
  // Fast path: identical payloads are common during sync; avoid parse+stringify freezes.
  if (a.length !== b.length) return false
  if (a.length < 96) return a === b
  try {
    return stableStringify(JSON.parse(a)) === stableStringify(JSON.parse(b))
  } catch {
    return false
  }
}

export function parseStorageUpdatedAt(raw) {
  if (typeof raw !== "string" || !raw) return 0
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed.updatedAt === "string") {
      return Date.parse(parsed.updatedAt) || 0
    }
  } catch {
    // Raw ISO timestamps are also accepted.
  }
  return Date.parse(raw) || 0
}

export function stampStorageUpdatedAt(iso = new Date().toISOString()) {
  return JSON.stringify({ updatedAt: iso })
}

export function parseJsonObject(value) {
  if (typeof value !== "string" || !value) return null

  try {
    const parsed = JSON.parse(value)
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

function mergeArrayValues(existing, incoming) {
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return Array.isArray(existing) ? existing : incoming
  }
  if (!Array.isArray(existing) || existing.length === 0) {
    return incoming
  }

  const merged = [...existing]
  const seen = new Set(existing.map((item) => JSON.stringify(item)))
  for (const item of incoming) {
    const signature = JSON.stringify(item)
    if (seen.has(signature)) continue
    seen.add(signature)
    merged.push(item)
  }
  return merged
}

function mergeProjectKeyedStores(existing, incoming) {
  const result = { ...existing }

  for (const [projectId, incomingValue] of Object.entries(incoming)) {
    const previous = result[projectId]
    if (Array.isArray(previous) || Array.isArray(incomingValue)) {
      result[projectId] = mergeArrayValues(previous, incomingValue)
      continue
    }
    if (
      previous &&
      incomingValue &&
      typeof previous === "object" &&
      typeof incomingValue === "object"
    ) {
      result[projectId] = { ...previous, ...incomingValue }
    } else if (incomingValue !== undefined && incomingValue !== null) {
      result[projectId] = incomingValue
    }
  }

  return result
}

function isEmptyMergeValue(value) {
  return value == null || String(value).trim() === "" || String(value).trim() === "—"
}

/** Prefer filled cells so sync never replaces entered quantities with blanks. */
function mergeObjectRowsRicher(existingRow, incomingRow) {
  if (!existingRow) return incomingRow
  if (!incomingRow) return existingRow
  const out = { ...incomingRow, ...existingRow }
  for (const key of new Set([...Object.keys(existingRow), ...Object.keys(incomingRow)])) {
    const left = existingRow[key]
    const right = incomingRow[key]
    const leftEmpty = isEmptyMergeValue(left)
    const rightEmpty = isEmptyMergeValue(right)
    if (leftEmpty && !rightEmpty) out[key] = right
    else if (!leftEmpty && rightEmpty) out[key] = left
    else if (!leftEmpty && !rightEmpty) {
      const numericLike = (value) => {
        const text = String(value).trim()
        return text.startsWith("=") || /^-?\d[\d,]*(?:\.\d+)?%?$/.test(text)
      }
      // A new figure is often shorter than the old one ("75" vs "110.00").
      // Keep the current entry instead of putting the longer old amount back.
      out[key] =
        numericLike(left) && numericLike(right)
          ? left
          : String(left).length >= String(right).length
            ? left
            : right
    }
  }
  return out
}

function valuationLineSignature(row) {
  return [
    normalizeBoqDescription(row?.plantName),
    normalizeBoqDescription(row?.materialDescription),
    normalizeBoqDescription(row?.materialUnit),
  ].join("\u0001")
}

function mergeValuationRow(left, right) {
  const merged = mergeObjectRowsRicher(left, right) || right || left
  if (!merged || typeof merged !== "object") return merged
  const sources = new Set(
    [...(left?.omittedSourceRowIds || []), ...(right?.omittedSourceRowIds || [])]
      .map((id) => String(id || "").trim())
      .filter(Boolean)
  )
  const signatures = new Set(
    [...(left?.omittedSignatures || []), ...(right?.omittedSignatures || [])].filter((item) =>
      String(item || "").replace(/\u0001/g, "")
    )
  )
  return {
    ...merged,
    omittedSourceRowIds: [...sources],
    omittedSignatures: [...signatures],
  }
}

/** Keep one plant line per activity. A deleted line stays deleted on every device. */
function mergeValuationRowArray(existing, incoming) {
  const left = Array.isArray(existing) ? existing : []
  const right = Array.isArray(incoming) ? incoming : []
  if (left.length === 0) return right
  if (right.length === 0) return left

  const byId = new Map()
  for (const item of right) {
    if (item?.id) byId.set(String(item.id), item)
  }
  for (const item of left) {
    if (!item?.id) continue
    const id = String(item.id)
    byId.set(id, mergeValuationRow(item, byId.get(id)))
  }

  const seenIds = new Set()
  const union = []
  for (const item of [...left, ...right]) {
    const id = item?.id != null ? String(item.id) : ""
    if (!id || seenIds.has(id)) continue
    seenIds.add(id)
    union.push(byId.get(id) || item)
  }

  const omittedSources = new Set()
  const omittedSignatures = new Set()
  for (const row of union) {
    for (const id of row?.omittedSourceRowIds || []) {
      const text = String(id || "").trim()
      if (text) omittedSources.add(text)
    }
    for (const signature of row?.omittedSignatures || []) {
      const text = String(signature || "")
      if (text.replace(/\u0001/g, "")) omittedSignatures.add(text)
    }
  }

  const order = []
  const byKey = new Map()
  for (const row of union) {
    if (!row || typeof row !== "object") continue
    const sourceId = String(row.sourceRowId || "").trim()
    const signature = valuationLineSignature(row)
    const named = signature.replace(/\u0001/g, "") !== ""
    if (!row.isGroupTotal && sourceId && omittedSources.has(sourceId)) continue
    if (!row.isGroupTotal && named && omittedSignatures.has(signature)) continue
    const groupId = String(row.resourceGroupId || "")
    const key = row.isGroupTotal
      ? `total\u0001${groupId || row.id}`
      : named
        ? `line\u0001${groupId}\u0001${signature}`
        : `row\u0001${row.id}`
    const previous = byKey.get(key)
    if (!previous) {
      byKey.set(key, row)
      order.push(key)
      continue
    }
    const previousScore = Object.values(previous).filter((value) => String(value ?? "").trim()).length
    const nextScore = Object.values(row).filter((value) => String(value ?? "").trim()).length
    if (nextScore > previousScore) byKey.set(key, row)
  }
  return order.map((key) => byKey.get(key))
}

function mergeMaterialScheduleStore(existing, incoming) {
  const result = { ...(existing && typeof existing === "object" ? existing : {}) }
  for (const [key, incomingValue] of Object.entries(incoming || {})) {
    const previous = result[key]
    if (Array.isArray(incomingValue) || Array.isArray(previous)) {
      result[key] = mergeValuationRowArray(previous, incomingValue)
      continue
    }
    if (incomingValue !== undefined) result[key] = incomingValue
  }
  return result
}

/** Same row id: the saved sheet wins, including a new formula. A row missing from the saved sheet was deleted. */
function mergeArrayByIdentityPreferIncoming(existing, incoming) {
  const left = Array.isArray(existing) ? existing : []
  const right = Array.isArray(incoming) ? incoming : []
  if (left.length === 0) return right
  if (right.length === 0) return left

  const byId = new Map()
  for (const item of left) {
    if (item?.id) byId.set(String(item.id), item)
  }
  for (const item of right) {
    if (!item?.id) continue
    const id = String(item.id)
    const previous = byId.get(id)
    if (!previous) {
      byId.set(id, item)
      continue
    }
    const merged = { ...previous, ...item }
    if (previous.activityDescription || item.activityDescription) {
      merged.activityDescription = keepExtendedDescription(
        previous.activityDescription,
        item.activityDescription
      )
    }
    if (previous.itemName || item.itemName) {
      merged.itemName = preferHeadedDescription(previous.itemName, item.itemName)
    }
    byId.set(id, merged)
  }

  // The saved sheet is the incoming list. A row missing from it was deleted,
  // so an older copy must not put that row back.
  const seen = new Set()
  const merged = []
  for (const item of right) {
    const id = item?.id != null ? String(item.id) : null
    if (!id) {
      merged.push(item)
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    merged.push(byId.get(id) ?? item)
  }
  return merged
}

function boqList(stored) {
  if (!stored) return []
  if (Array.isArray(stored.boqs)) return stored.boqs
  if (Array.isArray(stored)) return stored
  if (Array.isArray(stored.items)) return [stored]
  return []
}

function mergeBoqItems(existingItems, incomingItems) {
  const left = Array.isArray(existingItems) ? existingItems : []
  const right = Array.isArray(incomingItems) ? incomingItems : []
  const byId = new Map()
  const order = []
  const remember = (item) => {
    if (!item || typeof item !== "object") return
    const id = String(item.id ?? item.boqItemId ?? "")
    const key = id || `${item.itemNo || ""}::${normalizeBoqDescription(item.itemName)}`
    if (!key) return
    const previous = byId.get(key)
    if (!previous) {
      byId.set(key, item)
      order.push(key)
      return
    }
    byId.set(key, {
      ...previous,
      ...item,
      itemName: keepExtendedDescription(previous.itemName, item.itemName),
    })
  }
  left.forEach(remember)
  right.forEach(remember)
  // The uploaded bill order is the incoming list. Keep any older row that is not on it.
  if (right.length > 0) {
    const incomingOrder = []
    const seen = new Set()
    for (const item of right) {
      const id = String(item?.id ?? item?.boqItemId ?? "")
      const key = id || `${item?.itemNo || ""}::${normalizeBoqDescription(item?.itemName)}`
      if (!key || seen.has(key) || !byId.has(key)) continue
      seen.add(key)
      incomingOrder.push(key)
    }
    for (const key of order) {
      if (seen.has(key)) continue
      incomingOrder.push(key)
    }
    return incomingOrder.map((key) => byId.get(key))
  }
  return order.map((key) => byId.get(key))
}

/** Keep every uploaded bill. A heading written on a sub-item is not replaced by the short line. */
function mergeBoqStore(existing, incoming) {
  const result = { ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}) }
  const projectIds = new Set([
    ...Object.keys(result),
    ...Object.keys(incoming && typeof incoming === "object" && !Array.isArray(incoming) ? incoming : {}),
  ])
  if (Array.isArray(existing) || Array.isArray(incoming)) {
    return { boqs: mergeBoqItems(boqList(existing), boqList(incoming)) }
  }
  for (const projectId of projectIds) {
    const previous = boqList(result[projectId])
    const next = boqList(incoming?.[projectId])
    const lastTemplate =
      incoming?.[projectId]?.lastTemplate || result[projectId]?.lastTemplate || null
    const historyMatch =
      incoming?.[projectId]?.historyMatch || result[projectId]?.historyMatch || null
    if (previous.length === 0 && next.length === 0) {
      if (lastTemplate || historyMatch) {
        result[projectId] = {
          ...(result[projectId] && typeof result[projectId] === "object" && !Array.isArray(result[projectId])
            ? result[projectId]
            : {}),
          boqs: [],
          ...(lastTemplate ? { lastTemplate } : {}),
          ...(historyMatch ? { historyMatch } : {}),
        }
      }
      continue
    }
    const files = new Map()
    const order = []
    const take = (file) => {
      if (!file || typeof file !== "object") return
      const id = String(file.id ?? file.fileName ?? file.name ?? "")
      if (!id) return
      const prior = files.get(id)
      if (!prior) {
        files.set(id, file)
        order.push(id)
        return
      }
      files.set(id, {
        ...prior,
        ...file,
        items: mergeBoqItems(prior.items, file.items),
      })
    }
    previous.forEach(take)
    next.forEach(take)
    const sample = result[projectId] && !Array.isArray(result[projectId]) ? result[projectId] : incoming?.[projectId]
    result[projectId] = {
      ...(sample && typeof sample === "object" && !Array.isArray(sample) ? sample : {}),
      boqs: order.map((id) => files.get(id)),
      ...(lastTemplate ? { lastTemplate } : {}),
      ...(historyMatch ? { historyMatch } : {}),
    }
  }
  return result
}

function mergeActualCostAnalysisStore(existing, incoming) {
  const result = { ...(existing && typeof existing === "object" ? existing : {}) }
  for (const [projectId, incomingRows] of Object.entries(incoming || {})) {
    if (Array.isArray(incomingRows)) {
      const previous = Array.isArray(result[projectId]) ? result[projectId] : []
      // An empty upload must not wipe a sheet that already has rows.
      if (incomingRows.length === 0 && previous.length > 0) continue
      result[projectId] = mergeArrayByIdentityPreferIncoming(previous, incomingRows)
      continue
    }
    if (incomingRows !== undefined) result[projectId] = incomingRows
  }
  return result
}

function mergeRateBuildUpMemoryStore(existing, incoming) {
  const result = { ...(existing && typeof existing === "object" ? existing : {}) }
  for (const [projectId, bucket] of Object.entries(incoming || {})) {
    if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue
    const previous =
      result[projectId] && typeof result[projectId] === "object" && !Array.isArray(result[projectId])
        ? result[projectId]
        : {}
    const next = { ...previous }
    for (const [key, entry] of Object.entries(bucket)) {
      if (entry == null) {
        delete next[key]
        continue
      }
      const prior = previous[key]
      if (!prior || typeof prior !== "object" || !entry || typeof entry !== "object") {
        next[key] = entry
        continue
      }
      const plants =
        Array.isArray(entry.plants) && entry.plants.length > 0 ? entry.plants : prior.plants
      const grand =
        entry.grand && typeof entry.grand === "object" && Object.keys(entry.grand).length > 0
          ? entry.grand
          : prior.grand
      next[key] = {
        ...prior,
        ...entry,
        plants: plants ?? [],
        grand: grand ?? null,
      }
    }
    result[projectId] = next
  }
  return result
}

function mergeArrayByIdentity(existing, incoming) {
  const left = Array.isArray(existing) ? existing : []
  const right = Array.isArray(incoming) ? incoming : []
  if (left.length === 0) return right
  if (right.length === 0) return left

  const hasIds = [...left, ...right].some((item) => item && typeof item === "object" && item.id)
  if (!hasIds) {
    return mergeArrayValues(left, right)
  }

  const byId = new Map()
  for (const item of right) {
    if (item?.id) byId.set(String(item.id), item)
  }
  for (const item of left) {
    if (!item?.id) continue
    const id = String(item.id)
    byId.set(id, mergeObjectRowsRicher(item, byId.get(id)))
  }

  const seen = new Set()
  const merged = []
  for (const item of left) {
    const id = item?.id != null ? String(item.id) : null
    if (!id) {
      merged.push(item)
      continue
    }
    if (seen.has(id)) continue
    seen.add(id)
    merged.push(byId.get(id))
  }
  for (const item of right) {
    const id = item?.id != null ? String(item.id) : null
    if (!id || seen.has(id)) continue
    seen.add(id)
    merged.push(item)
  }
  return merged
}

const PLANT_OPERATOR_IDENTITY_FIELDS = ["supplier", "plant", "plantNumber", "operatorName"]
const SITE_STAFF_IDENTITY_FIELDS = ["name", "role"]
const LABOR_IDENTITY_FIELDS = ["name", "role"]
const INDUCTION_IDENTITY_FIELDS = ["name", "idNumber", "phoneNumber", "position", "companyName"]

function countNamedRegisterRows(register, identityFields) {
  return (register?.rows ?? []).filter((row) =>
    identityFields.some((field) => String(row?.[field] ?? "").trim())
  ).length
}

function identityKeyForRegisterRow(row, identityFields) {
  return identityFields
    .map((field) => String(row?.[field] ?? "").trim().toLowerCase())
    .join("|")
}

function dedupeNamedRegisterRows(rows, identityFields) {
  const list = Array.isArray(rows) ? rows : []
  const byKey = new Map()
  const blanks = []
  for (const row of list) {
    if (!row) continue
    const named = identityFields.some((field) => String(row?.[field] ?? "").trim())
    if (!named) {
      blanks.push(row)
      continue
    }
    const key = identityKeyForRegisterRow(row, identityFields)
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, row)
      continue
    }
    const attendance = { ...(existing.attendance ?? {}) }
    for (const [day, value] of Object.entries(row.attendance ?? {})) {
      if (value == null || value === "") continue
      if (attendance[day] != null && attendance[day] !== "") continue
      attendance[day] = value
    }
    byKey.set(key, { ...existing, attendance })
  }
  return [...byKey.values(), ...blanks]
}

/**
 * Keep a saved month when a later write has no names. That happens when the page
 * opens before Postgres has loaded and publishes an empty register.
 * Prefer the newer edited month even when it has fewer rows (user deleted people).
 */
export function mergeNamedRegisterStores(existing, incoming, identityFields) {
  const result = { ...(existing && typeof existing === "object" ? existing : {}) }

  for (const [projectId, incomingMonths] of Object.entries(incoming || {})) {
    if (!incomingMonths || typeof incomingMonths !== "object" || Array.isArray(incomingMonths)) {
      continue
    }

    const previousMonths =
      result[projectId] && typeof result[projectId] === "object" && !Array.isArray(result[projectId])
        ? { ...result[projectId] }
        : {}

    for (const [monthId, incomingRegister] of Object.entries(incomingMonths)) {
      const previous = previousMonths[monthId]
      const previousNamed = countNamedRegisterRows(previous, identityFields)
      const incomingNamed = countNamedRegisterRows(incomingRegister, identityFields)
      const previousAt = Date.parse(previous?.updatedAt || "") || 0
      const incomingAt = Date.parse(incomingRegister?.updatedAt || "") || 0
      const incomingWinsEdit =
        Boolean(incomingRegister?.userEdited) && incomingAt >= previousAt
      const previousWinsEdit = Boolean(previous?.userEdited) && previousAt > incomingAt
      const incomingIsIntentionalEmpty = incomingWinsEdit && incomingNamed === 0

      // Empty bootstrap must not wipe names — but an intentional cleared month must.
      if (previousNamed > 0 && incomingNamed === 0 && !incomingIsIntentionalEmpty) continue

      // Keep a strictly newer local edit; otherwise prefer incoming edits (deletes/de-clones).
      if (previousWinsEdit && !incomingWinsEdit) continue
      if (
        !incomingWinsEdit &&
        previousNamed > incomingNamed &&
        incomingNamed > 0
      ) {
        continue
      }

      const removedIdentityKeys = [
        ...new Set([
          ...(Array.isArray(previous?.removedIdentityKeys) ? previous.removedIdentityKeys : []),
          ...(Array.isArray(incomingRegister?.removedIdentityKeys)
            ? incomingRegister.removedIdentityKeys
            : []),
          ...(incomingIsIntentionalEmpty
            ? (previous?.rows ?? [])
                .filter((row) =>
                  identityFields.some((field) => String(row?.[field] ?? "").trim())
                )
                .map((row) => identityKeyForRegisterRow(row, identityFields))
            : []),
        ]),
      ]
      const removed = new Set(removedIdentityKeys)
      const chosen =
        incomingWinsEdit || incomingAt >= previousAt
          ? incomingRegister
          : previous || incomingRegister
      // Collapse clones, then drop tombstoned identities.
      const rows = dedupeNamedRegisterRows(chosen?.rows, identityFields).filter((row) => {
        const named = identityFields.some((field) => String(row?.[field] ?? "").trim())
        if (!named) return true
        return !removed.has(identityKeyForRegisterRow(row, identityFields))
      })

      previousMonths[monthId] = {
        ...chosen,
        rows,
        removedIdentityKeys,
        userEdited: Boolean(previous?.userEdited || incomingRegister?.userEdited),
        updatedAt:
          incomingWinsEdit || incomingAt >= previousAt
            ? incomingRegister?.updatedAt || previous?.updatedAt
            : previous?.updatedAt || incomingRegister?.updatedAt,
      }
    }

    result[projectId] = previousMonths
  }

  return result
}

function registerHasAttendanceMarks(register) {
  return (register?.rows ?? []).some((row) =>
    Object.values(row?.attendance ?? {}).some((mark) => mark != null && mark !== "")
  )
}

/**
 * Older code stored site staff months years ahead. Drop future months nobody has
 * edited or marked; an empty future month is carried over again when it is opened.
 */
export function pruneFutureSiteStaffMonths(store) {
  const now = new Date()
  const currentMonthId = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const result = {}

  for (const [projectId, months] of Object.entries(store || {})) {
    if (!months || typeof months !== "object" || Array.isArray(months)) {
      result[projectId] = months
      continue
    }
    result[projectId] = Object.fromEntries(
      Object.entries(months).filter(
        ([monthId, register]) =>
          monthId <= currentMonthId || register?.userEdited || registerHasAttendanceMarks(register)
      )
    )
  }

  return result
}

export function mergePlantOperatorRegisterStores(existing, incoming) {
  return mergeNamedRegisterStores(existing, incoming, PLANT_OPERATOR_IDENTITY_FIELDS)
}

function mergeSnapshotStores(existing, incoming, depth = 0) {
  if (depth > 12 || !incoming || typeof incoming !== "object") return incoming ?? existing
  const result = { ...existing }

  for (const [key, incomingValue] of Object.entries(incoming)) {
    const previous = result[key]
    if (Array.isArray(incomingValue) || Array.isArray(previous)) {
      result[key] = mergeArrayByIdentity(previous, incomingValue)
      continue
    }
    if (
      previous &&
      incomingValue &&
      typeof previous === "object" &&
      typeof incomingValue === "object"
    ) {
      result[key] = mergeSnapshotStores(previous, incomingValue, depth + 1)
      continue
    }
    if (incomingValue !== undefined) {
      result[key] = incomingValue
    }
  }

  return result
}

/** Per-report last-write-wins so deleted rows stay deleted and richer data is kept. */
const SHEQ_META_KEYS = new Set([
  "__deletedFiles__",
  "__deletedDays__",
  "__createdDailyFiles__",
  "__manualIncidentFiles__",
  "__incidentManualModeV1__",
  "__incidentManualModeV2__",
  "__incidentManualModeV3__",
  "__incidentFileEpoch__",
])

function mergeSheqIdListBucket(existingBucket, incomingBucket) {
  const result = {
    ...(existingBucket && typeof existingBucket === "object" ? existingBucket : {}),
  }
  for (const [projectId, ids] of Object.entries(incomingBucket || {})) {
    const merged = new Set([
      ...(Array.isArray(result[projectId]) ? result[projectId].map(String) : []),
      ...(Array.isArray(ids) ? ids.map(String) : []),
    ])
    result[projectId] = [...merged].sort((a, b) => b.localeCompare(a))
  }
  return result
}

function parseSheqIncidentDailyKey(reportId) {
  const match = String(reportId || "").match(/^(.*)::daily::(\d{4}-\d{2}-\d{2}(?:__[\w-]+)?)$/)
  if (!match) return null
  return { projectId: match[1], dayId: match[2] }
}

function mergeSheqSiteInspectionStores(existing, incoming) {
  const result = { ...existing }
  for (const [reportId, incomingReport] of Object.entries(incoming || {})) {
    if (SHEQ_META_KEYS.has(reportId)) continue
    const previous = result[reportId]
    if (!previous || typeof previous !== "object") {
      result[reportId] = incomingReport
      continue
    }
    if (!incomingReport || typeof incomingReport !== "object") continue
    const prevAt = Date.parse(previous.updatedAt || "") || 0
    const nextAt = Date.parse(incomingReport.updatedAt || "") || 0
    if (nextAt >= prevAt) {
      result[reportId] = incomingReport
    }
  }

  for (const metaKey of SHEQ_META_KEYS) {
    if (!(metaKey in existing) && !(metaKey in (incoming || {}))) continue
    result[metaKey] = mergeSheqIdListBucket(existing?.[metaKey], incoming?.[metaKey])
  }
  return result
}

function mergeSheqIncidentEpochBuckets(existingBucket, incomingBucket) {
  const result = {
    ...(existingBucket && typeof existingBucket === "object" ? existingBucket : {}),
  }
  for (const [projectId, incomingFiles] of Object.entries(incomingBucket || {})) {
    const localFiles =
      result[projectId] && typeof result[projectId] === "object" ? { ...result[projectId] } : {}
    for (const [fileId, incomingEpoch] of Object.entries(
      incomingFiles && typeof incomingFiles === "object" ? incomingFiles : {}
    )) {
      const prev = localFiles[fileId] && typeof localFiles[fileId] === "object" ? localFiles[fileId] : {}
      const incoming =
        incomingEpoch && typeof incomingEpoch === "object" ? incomingEpoch : {}
      localFiles[fileId] = {
        activeAt: Math.max(Number(prev.activeAt) || 0, Number(incoming.activeAt) || 0),
        deletedAt: Math.max(Number(prev.deletedAt) || 0, Number(incoming.deletedAt) || 0),
      }
    }
    result[projectId] = localFiles
  }
  return result
}

function incidentFileIsAlive(epochEntry, listedInDeleted) {
  const activeAt = Number(epochEntry?.activeAt) || 0
  const deletedAt = Number(epochEntry?.deletedAt) || 0
  if (!activeAt && !deletedAt) return !listedInDeleted
  // Strict inequality so a tombstone always wins over an equal/older active clock.
  return activeAt > deletedAt
}

/** Incident merge: deletes stay deleted unless trash restore beats the tombstone clock. */
function mergeSheqIncidentStores(existing, incoming) {
  const deletedMerged = mergeSheqIdListBucket(existing?.__deletedDays__, incoming?.__deletedDays__)
  const manualMerged = mergeSheqIdListBucket(
    existing?.__manualIncidentFiles__,
    incoming?.__manualIncidentFiles__
  )
  const legacyMerged = mergeSheqIdListBucket(
    existing?.__createdDailyFiles__,
    incoming?.__createdDailyFiles__
  )
  const epochMerged = mergeSheqIncidentEpochBuckets(
    existing?.__incidentFileEpoch__,
    incoming?.__incidentFileEpoch__
  )
  const modeFlags = {
    ...(existing?.__incidentManualModeV3__ && typeof existing.__incidentManualModeV3__ === "object"
      ? existing.__incidentManualModeV3__
      : {}),
    ...(incoming?.__incidentManualModeV3__ && typeof incoming.__incidentManualModeV3__ === "object"
      ? incoming.__incidentManualModeV3__
      : {}),
    ...(existing?.__incidentManualModeV2__ && typeof existing.__incidentManualModeV2__ === "object"
      ? existing.__incidentManualModeV2__
      : {}),
    ...(incoming?.__incidentManualModeV2__ && typeof incoming.__incidentManualModeV2__ === "object"
      ? incoming.__incidentManualModeV2__
      : {}),
    ...(existing?.__incidentManualModeV1__ && typeof existing.__incidentManualModeV1__ === "object"
      ? existing.__incidentManualModeV1__
      : {}),
    ...(incoming?.__incidentManualModeV1__ && typeof incoming.__incidentManualModeV1__ === "object"
      ? incoming.__incidentManualModeV1__
      : {}),
  }

  const projectIds = new Set([
    ...Object.keys(deletedMerged || {}),
    ...Object.keys(manualMerged || {}),
    ...Object.keys(legacyMerged || {}),
    ...Object.keys(epochMerged || {}),
    ...Object.keys(modeFlags),
  ])
  const deleted = {}
  const manual = {}
  const legacy = {}

  for (const projectId of projectIds) {
    const epochBucket =
      epochMerged[projectId] && typeof epochMerged[projectId] === "object"
        ? { ...epochMerged[projectId] }
        : {}
    const deletedSet = new Set(
      Array.isArray(deletedMerged[projectId]) ? deletedMerged[projectId].map(String) : []
    )
    const manualSet = new Set(
      Array.isArray(manualMerged[projectId]) ? manualMerged[projectId].map(String) : []
    )
    if (!modeFlags[projectId]) {
      for (const dayId of Array.isArray(legacyMerged[projectId]) ? legacyMerged[projectId] : []) {
        // Never promote plain calendar day ids into the +only list.
        if (/^\d{4}-\d{2}-\d{2}__[\w-]+$/.test(String(dayId))) {
          manualSet.add(String(dayId))
        }
      }
    }

    // Drop plain calendar stubs (e.g. Sunday defaults) from the live list.
    for (const fileId of [...manualSet]) {
      if (!/^\d{4}-\d{2}-\d{2}__[\w-]+$/.test(String(fileId))) {
        manualSet.delete(fileId)
        deletedSet.add(fileId)
      }
    }

    // Seed / reinforce epochs. Anything listed as deleted stays dead unless a
    // newer activeAt (trash restore) beats the tombstone.
    for (const fileId of deletedSet) {
      const prev = epochBucket[fileId] || {}
      const activeAt = Number(prev.activeAt) || 0
      const deletedAt = Number(prev.deletedAt) || 0
      if (!(deletedAt > activeAt)) {
        epochBucket[fileId] = {
          activeAt,
          deletedAt: Math.max(activeAt + 1, deletedAt, 1),
        }
      }
    }
    for (const fileId of manualSet) {
      if (deletedSet.has(fileId)) continue
      const prev = epochBucket[fileId] || {}
      if (!(Number(prev.deletedAt) > 0) && !(Number(prev.activeAt) > 0)) {
        epochBucket[fileId] = { activeAt: 1, deletedAt: 0 }
      }
    }

    const alive = []
    const dead = []
    const allIds = new Set([...manualSet, ...deletedSet, ...Object.keys(epochBucket)])
    for (const fileId of allIds) {
      const listedDeleted = deletedSet.has(fileId)
      if (incidentFileIsAlive(epochBucket[fileId], listedDeleted)) {
        alive.push(fileId)
      } else {
        dead.push(fileId)
      }
    }

    manual[projectId] = alive.sort((a, b) => b.localeCompare(a))
    deleted[projectId] = dead.sort((a, b) => a.localeCompare(b))
    legacy[projectId] = []
    epochMerged[projectId] = epochBucket
  }

  const result = { ...existing }
  for (const [reportId, incomingReport] of Object.entries(incoming || {})) {
    if (SHEQ_META_KEYS.has(reportId)) continue
    const parsed = parseSheqIncidentDailyKey(reportId)
    if (parsed && (deleted[parsed.projectId] || []).includes(parsed.dayId)) {
      delete result[reportId]
      continue
    }
    if (parsed && modeFlags[parsed.projectId]) {
      const isManual = (manual[parsed.projectId] || []).includes(parsed.dayId)
      if (!isManual) {
        delete result[reportId]
        continue
      }
    }
    const previous = result[reportId]
    if (!previous || typeof previous !== "object") {
      result[reportId] = incomingReport
      continue
    }
    if (!incomingReport || typeof incomingReport !== "object") continue
    const prevAt = Date.parse(previous.updatedAt || "") || 0
    const nextAt = Date.parse(incomingReport.updatedAt || "") || 0
    if (nextAt >= prevAt) {
      result[reportId] = incomingReport
    }
  }

  for (const reportId of Object.keys(result)) {
    if (SHEQ_META_KEYS.has(reportId)) continue
    const parsed = parseSheqIncidentDailyKey(reportId)
    if (!parsed) continue
    if ((deleted[parsed.projectId] || []).includes(parsed.dayId)) {
      delete result[reportId]
      continue
    }
    if (modeFlags[parsed.projectId] && !(manual[parsed.projectId] || []).includes(parsed.dayId)) {
      delete result[reportId]
    }
  }

  result.__deletedDays__ = deleted
  result.__manualIncidentFiles__ = manual
  result.__createdDailyFiles__ = legacy
  result.__incidentManualModeV3__ = modeFlags
  result.__incidentManualModeV2__ = modeFlags
  result.__incidentFileEpoch__ = epochMerged
  return result
}

export const SNAPSHOT_STORAGE_KEYS = new Set([
  "grove-bulk-material-request",
  "grove-material-receipts",
  "grove-material-site-stock",
  "grove-material-schedules",
  "grove-material-schedule-drafts",
  "grove-actual-cost-analysis",
  "grove-site-report-notes",
  "grove-valuation-variations",
  "grove-petty-cash",
  "grove-food-cash",
  "grove-goods-received",
  "grove-material-on-site",
  "grove-material-analysis",
  "grove-goods-acquired",
  "grove-ppe-received",
  "grove-ppe-issued",
  "grove-induction-registers",
  "grove-sheq-site-inspection",
  "grove-sheq-incident",
  "grove-sheq-weekly-report",
  "grove-sheq-home-alerts",
  "grove-file-trash",
  "grove-primary-project-data",
  "grove-plant-cost",
  "grove-plant-hours",
  "grove-equipment-hours",
  "grove-boq",
  "grove-boq-description-memory",
  "grove-material-formula-memory",
  "grove-plant-operator-registers",
  "grove-site-staff-registers",
  "grove-labor-registers",
  "grove-pricing-file",
  "grove-fuel-allocation",
  "grove-labour-rates",
])

function credentialPair(value) {
  const parsed = parseJsonObject(value)
  if (!parsed) return null
  const username = String(parsed.username || "").trim()
  const password = String(parsed.password ?? "")
  if (!username || !password) return null
  return { username, password }
}

/** A complete incoming pair replaces the saved login. An empty incoming keeps it. */
function mergeCeoCredentials(existingValue, incomingValue) {
  return credentialPair(incomingValue) || credentialPair(existingValue) || {}
}

const GOODS_ACQUIRED_LIST_KEYS = ["__manualDailyFiles__", "__deletedDays__"]

function parseGoodsAcquiredDayKey(key) {
  const match = String(key || "").match(/^(.*)::(\d{4}-\d{2}-\d{2})$/)
  if (!match || match[1].startsWith("__")) return null
  return { projectId: match[1], dayId: match[2] }
}

function readGoodsAcquiredEpoch(store) {
  const bucket = store?.__goodsAcquiredFileEpoch__
  if (!bucket || typeof bucket !== "object") return {}
  const epochs = {}
  for (const [projectId, value] of Object.entries(bucket)) {
    const epoch = Number(value) || 0
    if (epoch > 0) epochs[projectId] = epoch
  }
  return epochs
}

function readGoodsAcquiredIdLists(store, key) {
  const bucket = store?.[key]
  if (!bucket || typeof bucket !== "object") return {}
  const lists = {}
  for (const [projectId, ids] of Object.entries(bucket)) {
    lists[projectId] = Array.isArray(ids)
      ? ids.map(String).filter((id) => /^\d{4}-\d{2}-\d{2}$/.test(id))
      : []
  }
  return lists
}

function goodsAcquiredProjectIds(existing, incoming) {
  const ids = new Set()
  for (const store of [existing, incoming]) {
    if (!store || typeof store !== "object") continue
    for (const key of Object.keys(store)) {
      const parsed = parseGoodsAcquiredDayKey(key)
      if (parsed) ids.add(parsed.projectId)
    }
    for (const listKey of [
      ...GOODS_ACQUIRED_LIST_KEYS,
      "__goodsAcquiredFileEpoch__",
      "__goodsAcquiredClearedV2__",
      "__goodsAcquiredManualModeV1__",
    ]) {
      const bucket = store[listKey]
      if (bucket && typeof bucket === "object") {
        for (const projectId of Object.keys(bucket)) ids.add(projectId)
      }
    }
  }
  return ids
}

function goodsAcquiredClearedFlags(existing, incoming) {
  const flags = {}
  for (const store of [existing, incoming]) {
    const bucket = store?.__goodsAcquiredClearedV2__
    if (!bucket || typeof bucket !== "object") continue
    for (const [projectId, value] of Object.entries(bucket)) {
      if (value) flags[projectId] = true
    }
  }
  return flags
}

/**
 * A newer file epoch replaces that project's daily files.
 * Deleted dates stay deleted, so cleared files do not come back from an older snapshot.
 */
function mergeGoodsAcquiredStores(existing, incoming) {
  const result = mergeSnapshotStores(existing || {}, incoming || {})
  const existingEpoch = readGoodsAcquiredEpoch(existing)
  const incomingEpoch = readGoodsAcquiredEpoch(incoming)
  const epoch = { ...existingEpoch }
  for (const [projectId, value] of Object.entries(incomingEpoch)) {
    epoch[projectId] = Math.max(epoch[projectId] || 0, value)
  }

  const existingManual = readGoodsAcquiredIdLists(existing, "__manualDailyFiles__")
  const incomingManual = readGoodsAcquiredIdLists(incoming, "__manualDailyFiles__")
  const existingDeleted = readGoodsAcquiredIdLists(existing, "__deletedDays__")
  const incomingDeleted = readGoodsAcquiredIdLists(incoming, "__deletedDays__")
  const cleared = goodsAcquiredClearedFlags(existing, incoming)
  const manual = {}
  const deleted = {}
  const winners = new Map()

  for (const projectId of goodsAcquiredProjectIds(existing, incoming)) {
    const left = existingEpoch[projectId] || 0
    const right = incomingEpoch[projectId] || 0
    const deletedIds = new Set([
      ...(existingDeleted[projectId] || []),
      ...(incomingDeleted[projectId] || []),
    ])
    deleted[projectId] = [...deletedIds].sort()

    if (right > left) winners.set(projectId, "incoming")
    else if (left > right) winners.set(projectId, "existing")

    const winner = winners.get(projectId)
    const source =
      winner === "incoming" ? incomingManual : winner === "existing" ? existingManual : null
    const ids = source
      ? source[projectId] || []
      : [...new Set([...(existingManual[projectId] || []), ...(incomingManual[projectId] || [])])]
    manual[projectId] = ids.filter((id) => !deletedIds.has(id))
  }

  for (const key of Object.keys(result)) {
    const parsed = parseGoodsAcquiredDayKey(key)
    if (parsed && winners.has(parsed.projectId)) delete result[key]
  }

  for (const [projectId, side] of winners) {
    const source = side === "incoming" ? incoming : existing
    const allowed = new Set(manual[projectId] || [])
    const prefix = `${projectId}::`
    for (const [key, value] of Object.entries(source || {})) {
      if (!key.startsWith(prefix)) continue
      const dayId = key.slice(prefix.length)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dayId) || !allowed.has(dayId)) continue
      result[key] = value
    }
  }

  for (const key of Object.keys(result)) {
    const parsed = parseGoodsAcquiredDayKey(key)
    if (!parsed) continue
    if ((deleted[parsed.projectId] || []).includes(parsed.dayId)) {
      delete result[key]
      continue
    }
    if (cleared[parsed.projectId] && !(manual[parsed.projectId] || []).includes(parsed.dayId)) {
      delete result[key]
    }
  }

  result.__manualDailyFiles__ = manual
  result.__deletedDays__ = deleted
  result.__goodsAcquiredFileEpoch__ = epoch
  result.__goodsAcquiredClearedV2__ = cleared
  result.__goodsAcquiredManualModeV1__ = {
    ...(existing?.__goodsAcquiredManualModeV1__ &&
    typeof existing.__goodsAcquiredManualModeV1__ === "object"
      ? existing.__goodsAcquiredManualModeV1__
      : {}),
    ...(incoming?.__goodsAcquiredManualModeV1__ &&
    typeof incoming.__goodsAcquiredManualModeV1__ === "object"
      ? incoming.__goodsAcquiredManualModeV1__
      : {}),
  }
  return result
}

function mergeGoodsReceivedStores(existing, incoming) {
  const result = mergeSnapshotStores(existing || {}, incoming || {})
  const deletedLists = [
    readGoodsAcquiredIdLists(existing, "__deletedDays__"),
    readGoodsAcquiredIdLists(incoming, "__deletedDays__"),
  ]
  const manualLists = [
    readGoodsAcquiredIdLists(existing, "__manualDailyFiles__"),
    readGoodsAcquiredIdLists(incoming, "__manualDailyFiles__"),
  ]
  const projectIds = new Set([
    ...Object.keys(deletedLists[0]),
    ...Object.keys(deletedLists[1]),
    ...Object.keys(manualLists[0]),
    ...Object.keys(manualLists[1]),
  ])
  const deleted = {}
  const manual = {}

  for (const projectId of projectIds) {
    const deletedIds = new Set([
      ...(deletedLists[0][projectId] || []),
      ...(deletedLists[1][projectId] || []),
    ])
    deleted[projectId] = [...deletedIds].sort()
    manual[projectId] = [
      ...new Set([...(manualLists[0][projectId] || []), ...(manualLists[1][projectId] || [])]),
    ].filter((id) => !deletedIds.has(id))
  }

  for (const key of Object.keys(result)) {
    const parsed = parseGoodsAcquiredDayKey(key)
    if (!parsed) continue
    if ((deleted[parsed.projectId] || []).includes(parsed.dayId)) delete result[key]
  }

  const existingEpoch = readGoodsAcquiredEpoch({
    __goodsAcquiredFileEpoch__: existing?.__goodsReceivedFileEpoch__,
  })
  const incomingEpoch = readGoodsAcquiredEpoch({
    __goodsAcquiredFileEpoch__: incoming?.__goodsReceivedFileEpoch__,
  })
  const epoch = { ...existingEpoch }
  for (const [projectId, value] of Object.entries(incomingEpoch)) {
    epoch[projectId] = Math.max(epoch[projectId] || 0, value)
  }

  result.__manualDailyFiles__ = {
    ...(result.__manualDailyFiles__ && typeof result.__manualDailyFiles__ === "object"
      ? result.__manualDailyFiles__
      : {}),
    ...manual,
  }
  result.__deletedDays__ = {
    ...(result.__deletedDays__ && typeof result.__deletedDays__ === "object"
      ? result.__deletedDays__
      : {}),
    ...deleted,
  }
  result.__goodsReceivedFileEpoch__ = {
    ...(result.__goodsReceivedFileEpoch__ && typeof result.__goodsReceivedFileEpoch__ === "object"
      ? result.__goodsReceivedFileEpoch__
      : {}),
    ...epoch,
  }
  result.__goodsReceivedManualModeV1__ = {
    ...(existing?.__goodsReceivedManualModeV1__ &&
    typeof existing.__goodsReceivedManualModeV1__ === "object"
      ? existing.__goodsReceivedManualModeV1__
      : {}),
    ...(incoming?.__goodsReceivedManualModeV1__ &&
    typeof incoming.__goodsReceivedManualModeV1__ === "object"
      ? incoming.__goodsReceivedManualModeV1__
      : {}),
  }
  return result
}

export function mergeSharedStorageValue(key, existingValue, incomingValue) {
  if (typeof incomingValue === "string") {
    incomingValue = stripDemoSharedValue(incomingValue)
  }
  if (typeof existingValue === "string") {
    existingValue = stripDemoSharedValue(existingValue)
  }

  if (typeof incomingValue !== "string") {
    return typeof existingValue === "string" ? existingValue : incomingValue
  }

  if (typeof existingValue !== "string") {
    return incomingValue
  }

  if (key === DELETED_PROJECT_IDS_KEY) {
    return JSON.stringify(mergeDeletedProjectIdLists(existingValue, incomingValue))
  }

  if (key === PROJECTS_REGISTRY_KEY) {
    return keepRicherRegistryValue(existingValue, incomingValue)
  }

  if (key === "grove-ceo-dashboard-credentials") {
    return JSON.stringify(mergeCeoCredentials(existingValue, incomingValue))
  }

  if (key === "grove-boq") {
    const existingBoq = parseJsonObject(existingValue)
    const incomingBoq = parseJsonObject(incomingValue)
    if (!existingBoq) return incomingValue
    if (!incomingBoq) return existingValue
    return JSON.stringify(mergeBoqStore(existingBoq, incomingBoq))
  }

  if (key === "grove-actual-cost-analysis") {
    const existingRows = parseJsonObject(existingValue)
    const incomingRows = parseJsonObject(incomingValue)
    if (!existingRows) return incomingValue
    if (!incomingRows) return existingValue
    return JSON.stringify(mergeActualCostAnalysisStore(existingRows, incomingRows))
  }

  if (key === "grove-rate-build-up-memory") {
    const existingMemory = parseJsonObject(existingValue)
    const incomingMemory = parseJsonObject(incomingValue)
    if (!existingMemory) return incomingValue
    if (!incomingMemory) return existingValue
    return JSON.stringify(mergeRateBuildUpMemoryStore(existingMemory, incomingMemory))
  }

  const existing = parseJsonObject(existingValue)
  const incoming = parseJsonObject(incomingValue)
  if (!existing) return incomingValue
  if (!incoming) return existingValue

  if (
    key === "grove-goods-acquired" ||
    key === "grove-bulk-material-request" ||
    key === "grove-material-receipts" ||
    key === "grove-material-site-stock"
  ) {
    return JSON.stringify(mergeGoodsAcquiredStores(existing, incoming))
  }

  if (key === "grove-goods-received") {
    return JSON.stringify(mergeGoodsReceivedStores(existing, incoming))
  }

  if (key === "grove-sheq-incident") {
    return JSON.stringify(mergeSheqIncidentStores(existing, incoming))
  }

  if (key === "grove-sheq-site-inspection") {
    return JSON.stringify(mergeSheqSiteInspectionStores(existing, incoming))
  }

  if (key === "grove-sheq-weekly-report") {
    return JSON.stringify(mergeSheqSiteInspectionStores(existing, incoming))
  }

  if (key === "grove-plant-operator-registers") {
    return JSON.stringify(mergePlantOperatorRegisterStores(existing, incoming))
  }

  if (key === "grove-site-staff-registers") {
    return JSON.stringify(
      pruneFutureSiteStaffMonths(
        mergeNamedRegisterStores(existing, incoming, SITE_STAFF_IDENTITY_FIELDS)
      )
    )
  }

  if (key === "grove-labor-registers") {
    return JSON.stringify(
      pruneFutureSiteStaffMonths(
        mergeNamedRegisterStores(existing, incoming, LABOR_IDENTITY_FIELDS)
      )
    )
  }

  if (key === "grove-induction-registers") {
    return JSON.stringify(mergeNamedRegisterStores(existing, incoming, INDUCTION_IDENTITY_FIELDS))
  }

  if (key === "grove-material-schedules" || key === "grove-material-schedule-drafts") {
    return JSON.stringify(mergeMaterialScheduleStore(existing, incoming))
  }

  if (SNAPSHOT_STORAGE_KEYS.has(key)) {
    return JSON.stringify(mergeSnapshotStores(existing, incoming))
  }

  return JSON.stringify(mergeProjectKeyedStores(existing, incoming))
}

export function mergeSharedStorageMaps(existingStorage = {}, incomingStorage = {}) {
  const merged = { ...stripDemoSharedStorage(existingStorage) }

  for (const [key, incomingValue] of Object.entries(incomingStorage)) {
    merged[key] = mergeSharedStorageValue(key, merged[key], incomingValue)
  }

  const deletedIds = collectDeletedProjectIds(existingStorage, incomingStorage, merged)
  return applyDeletedProjectIds(stripDemoSharedStorage(merged), deletedIds)
}

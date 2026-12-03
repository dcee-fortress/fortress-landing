import { getGroveItem, removeGroveItem } from "@/lib/groveClientStore"
import {
  buildEarnedValueActivities,
  summarizeEarnedValueActivities,
} from "@/lib/activities"
import {
  DAILY_SLOT_TEMPLATES,
  sortSlots,
} from "@/lib/dailySlots"
import {
  getDailyFile,
  getDailyFiles,
  getMonthlyFile,
  getWeeklyFile,
} from "@/lib/projectFiles"
import {
  syncActivitiesFromMaterialSchedules,
  hasMaterialScheduleDataForDay,
  getActualCostActivitiesForDays,
  getActualCostTotalForDay,
  dayUsesValuationCarryForward,
  getPreviousValuationSlotIds,
  readMaterialScheduleEditorRows,
  ensureUneditedValuationsRolled,
  ACTUAL_COST_SCHEDULE_TYPE,
} from "@/lib/materialSchedule"
import { ensurePeriodFilesForDay } from "@/lib/periodFiles"
import {
  getCustomProjectById,
  getCustomProjects,
  getProjectEffectiveThroughDate,
  isEndedProject,
} from "@/lib/projectRegistry"
import { addDays, dayIdFromDate, getTodayDayId, parseDayId } from "@/lib/dailyFiles"
import { parsePlantCostAmount } from "@/lib/plantCostCalculations"
import {
  getDaySummaryForDisplay,
  getMonthSummaryForDisplay,
  getProjectSummaryForDisplay,
  getWeekSummaryForDisplay,
} from "@/lib/demoMode"

export const PROJECT_DATA_STORAGE_KEY = "grove-primary-project-data"
const DAILY_REPORT_NOTE_STORAGE_KEY = "grove-daily-report-notes"

function splitDailyTotal(total, parts) {
  const base = Math.floor(total / parts)
  const values = Array.from({ length: parts }, () => base)
  let remainder = total - base * parts

  for (let index = 0; remainder > 0; index += 1) {
    values[index % parts] += 1
    remainder -= 1
  }

  return values
}

export function formatSlotLabel(startTime, endTime) {
  if (!startTime || !endTime) return "Hourly dashboard"
  return `${startTime} – ${endTime}`
}

export function parseTimeToMinutes(time) {
  const [hours, minutes] = time.split(":").map(Number)
  return hours * 60 + minutes
}

function normalizeActivity(activity) {
  return {
    id: activity.id ?? `activity-${Math.random().toString(36).slice(2, 9)}`,
    description: activity.description ?? "",
    valueEarned: parsePlantCostAmount(activity.valueEarned) ?? 0,
    production: parsePlantCostAmount(activity.production) ?? 0,
  }
}

export function normalizeSlot(slot, _dailyFile, template) {
  const startTime = slot.startTime ?? template?.startTime ?? "07:00"
  const endTime = slot.endTime ?? template?.endTime ?? "09:00"

  return {
    id: slot.id,
    startTime,
    endTime,
    label: formatSlotLabel(startTime, endTime),
    order: slot.order ?? template?.order ?? 0,
    activities: [],
  }
}

export function buildBlankSlotWithActivities(template) {
  return {
    id: template.id,
    startTime: template.startTime,
    endTime: template.endTime,
    label: formatSlotLabel(template.startTime, template.endTime),
    order: template.order,
    activities: [],
  }
}

export function buildBlankSlotsWithActivities() {
  return DAILY_SLOT_TEMPLATES.map((template) => buildBlankSlotWithActivities(template))
}

export function buildDefaultSlotWithActivities(template, dailyFile, slotIndex, slotCount) {
  const earned = splitDailyTotal(dailyFile.valueEarned ?? 0, slotCount)
  const output = splitDailyTotal(dailyFile.production ?? 0, slotCount)

  const activities = buildEarnedValueActivities({
    valueEarned: earned[slotIndex],
    production: output[slotIndex],
  })

  return {
    id: template.id,
    startTime: template.startTime,
    endTime: template.endTime,
    label: formatSlotLabel(template.startTime, template.endTime),
    order: template.order,
    activities,
  }
}

export function buildDefaultSlotsWithActivities(dailyFile) {
  const slotCount = DAILY_SLOT_TEMPLATES.length

  return DAILY_SLOT_TEMPLATES.map((template, index) =>
    buildDefaultSlotWithActivities(template, dailyFile, index, slotCount)
  )
}

function migrateLegacyStore(parsed) {
  if (!parsed || typeof parsed !== "object") return {}

  const hasLegacyDayKeys = Object.keys(parsed).some((key) => /^\d{4}-\d{2}-\d{2}$/.test(key))
  if (hasLegacyDayKeys) {
    return { "1": parsed }
  }

  return parsed
}

let storeCache = null
let storeCacheRaw = null

function readStore() {
  if (typeof window === "undefined") return {}

  try {
    const raw = getGroveItem(PROJECT_DATA_STORAGE_KEY)
    if (storeCache !== null && raw === storeCacheRaw) {
      return storeCache
    }

    const parsed = raw ? migrateLegacyStore(JSON.parse(raw)) : {}
    storeCache = parsed
    storeCacheRaw = raw
    return parsed
  } catch {
    return {}
  }
}

function writeStore(store) {
  if (typeof window === "undefined") return Promise.resolve()

  const serialized = JSON.stringify(store)
  // Keep the in-memory valuation store current immediately so dashboards and
  // material-schedule links appear without waiting on Postgres.
  storeCache = store
  storeCacheRaw = serialized

  const currentRaw = getGroveItem(PROJECT_DATA_STORAGE_KEY)
  if (serialized === currentRaw) {
    return Promise.resolve()
  }

  return import("@/lib/saveToPostgres")
    .then(({ saveGroveKey }) => saveGroveKey(PROJECT_DATA_STORAGE_KEY, serialized, { replace: true }))
    .then((saved) => {
      storeCache = store
      storeCacheRaw = typeof saved === "string" ? saved : serialized
    })
}

export function removeProjectValuationDaysBefore(projectId, beforeDayId) {
  if (typeof window === "undefined" || !projectId || !beforeDayId) return false
  const store = readStore()
  const projectStore = store[projectId]
  if (!projectStore || typeof projectStore !== "object") return false
  let changed = false
  for (const dayId of Object.keys(projectStore)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayId) && dayId < beforeDayId) {
      delete projectStore[dayId]
      changed = true
    }
  }
  if (!changed) return false
  writeStore(store)
  return true
}

export function invalidateProjectDataCache() {
  storeCache = null
  storeCacheRaw = null
}

export function removeProjectData(projectId) {
  const store = readStore()
  delete store[projectId]
  writeStore(store)
}

export function clearAllProjectData() {
  if (typeof window === "undefined") return
  removeGroveItem(PROJECT_DATA_STORAGE_KEY)
  invalidateProjectDataCache()
}

export function stripLegacyTargetCostFromStoredActivities(projectId) {
  const store = readStore()
  const projectStore = store[projectId]
  if (!projectStore) return false

  let changed = false

  for (const dayId of Object.keys(projectStore)) {
    const slots = projectStore[dayId]
    if (!Array.isArray(slots)) continue

    projectStore[dayId] = slots.map((slot) => ({
      ...slot,
      activities: (slot.activities ?? []).map((activity) => ({
        id: activity.id,
        description: activity.description ?? "",
        valueEarned: parsePlantCostAmount(activity.valueEarned) ?? 0,
        production: parsePlantCostAmount(activity.production) ?? 0,
      })),
    }))
    changed = true
  }

  if (changed) {
    store[projectId] = projectStore
    writeStore(store)
  }

  return changed
}

export function getDailyFileById(projectId, dayId) {
  return getDailyFile(projectId, dayId)
}

function applyMaterialSchedulesToSlot(projectId, dayId, slot) {
  return {
    ...slot,
    activities: syncActivitiesFromMaterialSchedules(projectId, dayId, slot),
  }
}

export function getSlotsForDay(projectId, dayId) {
  const dailyFile = getDailyFileById(projectId, dayId) || { id: dayId, label: dayId }
  const store = readStore()
  const projectStore = store[projectId] ?? {}
  const stored = projectStore[dayId]

  if (!stored?.length) {
    return []
  }

  const uniqueSlots = []
  const seen = new Set()
  for (const slot of stored) {
    if (!slot?.id || seen.has(slot.id)) continue
    seen.add(slot.id)
    uniqueSlots.push(slot)
  }

  return sortSlots(
    uniqueSlots.map((slot) => {
      const template = DAILY_SLOT_TEMPLATES.find((item) => item.id === slot.id)
      const normalized = normalizeSlot(slot, dailyFile, template)
      return applyMaterialSchedulesToSlot(projectId, dayId, normalized)
    })
  )
}

export function getProjectStoreDayIds(projectId) {
  const store = readStore()
  const projectStore = store[projectId] ?? {}

  return Object.keys(projectStore).filter(
    (dayId) =>
      /^\d{4}-\d{2}-\d{2}$/.test(dayId) &&
      Array.isArray(projectStore[dayId]) &&
      projectStore[dayId].length > 0
  )
}

function serializeSlotForStorage(slot) {
  return {
    id: slot.id,
    startTime: slot.startTime,
    endTime: slot.endTime,
    label: slot.label,
    order: slot.order,
  }
}

export function saveSlotsForDay(projectId, dayId, slots) {
  const store = readStore()
  const projectStore = store[projectId] ?? {}
  const uniqueSlots = []
  const seen = new Set()
  for (const slot of sortSlots(slots.map(serializeSlotForStorage))) {
    if (!slot?.id || seen.has(slot.id)) continue
    seen.add(slot.id)
    uniqueSlots.push(slot)
  }
  projectStore[dayId] = uniqueSlots
  store[projectId] = projectStore
  return writeStore(store)
}

export function stripLegacyStoredSlotActivities(projectId) {
  const store = readStore()
  const projectStore = store[projectId]
  if (!projectStore) return false

  let changed = false

  for (const dayId of Object.keys(projectStore)) {
    const slots = projectStore[dayId]
    if (!Array.isArray(slots)) continue

    const hadLegacyActivities = slots.some((slot) => slot?.activities?.length)
    projectStore[dayId] = slots.map(serializeSlotForStorage)
    if (hadLegacyActivities) changed = true
  }

  if (changed) {
    store[projectId] = projectStore
    writeStore(store)
  }

  return changed
}

export function writeProjectDaySlots(projectId, dayId, slots) {
  saveSlotsForDay(projectId, dayId, slots)
}

const UNTITLED_ACTIVITY = "Untitled activity"

export const ROAD_PROCESSING_DASHBOARD_LABEL = "Road processing and compaction"

/** Valuations entry keeps watering / grading / compaction separate; dashboards combine them. */
export function isRoadProcessingActivity(description) {
  const text = String(description ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
  if (!text.startsWith("road ")) return false
  return (
    /\bwatering\b/.test(text) ||
    /\bgrading\b/.test(text) ||
    /\bcompaction\b/.test(text) ||
    text === "road processing and compaction"
  )
}

function consolidateRoadProcessingActivities(activities) {
  const others = []
  const byDate = new Map()

  for (const activity of activities) {
    const description = activity.description?.trim() || UNTITLED_ACTIVITY
    if (!isRoadProcessingActivity(description)) {
      others.push(activity)
      continue
    }
    const date = String(activity.date ?? "").trim()
    const current = byDate.get(date) ?? {
      date,
      description: ROAD_PROCESSING_DASHBOARD_LABEL,
      valueEarned: 0,
      production: 0,
    }
    current.valueEarned += parsePlantCostAmount(activity.valueEarned) ?? 0
    current.production += parsePlantCostAmount(activity.production) ?? 0
    byDate.set(date, current)
  }

  if (byDate.size === 0) return activities

  const consolidated = [...byDate.values()].map((row, index) => ({
    id: `road-processing-and-compaction-${row.date || index}`,
    date: row.date,
    description: row.description,
    valueEarned: Math.round(row.valueEarned * 100) / 100,
    production: Math.round(row.production * 100) / 100,
  }))

  return [...others, ...consolidated]
}

export function mergeActivities(allActivities) {
  const grouped = new Map()

  for (const activity of allActivities) {
    const description = activity.description.trim() || "Untitled activity"
    const date = String(activity.date ?? "").trim()
    const key = `${date}::${description}`
    const current = grouped.get(key) ?? {
      date,
      description,
      valueEarned: 0,
      production: 0,
    }

    const valueEarned = parsePlantCostAmount(activity.valueEarned) ?? 0
    const production = parsePlantCostAmount(activity.production) ?? 0

    grouped.set(key, {
      date,
      description,
      valueEarned: current.valueEarned + valueEarned,
      production: Math.round((current.production + production) * 100) / 100,
    })
  }

  const merged = [...grouped.values()]
    .sort((left, right) => {
      const byDate = String(left.date).localeCompare(String(right.date))
      if (byDate !== 0) return byDate
      return left.description.localeCompare(right.description)
    })
    .map((row, index) => ({
      id: `merged-${index}-${row.date}-${row.description}`,
      ...row,
    }))

  return consolidateRoadProcessingActivities(merged)
}

export function getSummaryFromSlots(slots) {
  const activities = slots.flatMap((slot) => slot.activities ?? [])
  return summarizeEarnedValueActivities(mergeActivities(activities))
}

export function getDaySummary(projectId, dayId) {
  return getDaySummaryFromSlots(projectId, dayId, getSlotsForDay(projectId, dayId))
}

export function getDaySummaryFromSlots(projectId, dayId, slots) {
  const file = getDailyFileById(projectId, dayId)
  const live = getSummaryFromSlots(slots)
  return getDaySummaryForDisplay(projectId, dayId, live, file)
}

export function getDayValueEarnedByIds(projectId, dayIds) {
  const values = {}

  for (const dayId of dayIds) {
    if (!hasMaterialScheduleDataForDay(projectId, dayId)) {
      values[dayId] = null
      continue
    }

    values[dayId] = getActualCostTotalForDay(projectId, dayId)
  }

  return values
}

export function getWeekValueEarnedByIds(projectId, weekIds) {
  const weekDayMap = {}
  const uniqueDayIds = new Set()

  for (const weekId of weekIds) {
    const dayIds = getDayIdsInWeek(projectId, weekId)
    weekDayMap[weekId] = dayIds
    for (const dayId of dayIds) {
      uniqueDayIds.add(dayId)
    }
  }

  const dayTotals = getDayValueEarnedByIds(projectId, [...uniqueDayIds])
  const values = {}

  for (const weekId of weekIds) {
    values[weekId] = weekDayMap[weekId].reduce((sum, dayId) => sum + (dayTotals[dayId] ?? 0), 0)
  }

  return values
}

export function getMonthValueEarnedByIds(projectId, monthIds) {
  const monthDayMap = {}
  const uniqueDayIds = new Set()

  for (const monthId of monthIds) {
    const dayIds = getDayIdsInMonth(projectId, monthId)
    monthDayMap[monthId] = dayIds
    for (const dayId of dayIds) {
      uniqueDayIds.add(dayId)
    }
  }

  const dayTotals = getDayValueEarnedByIds(projectId, [...uniqueDayIds])
  const values = {}

  for (const monthId of monthIds) {
    values[monthId] = monthDayMap[monthId].reduce((sum, dayId) => sum + (dayTotals[dayId] ?? 0), 0)
  }

  return values
}

export function getDayIdsInWeek(projectId, weekId) {
  const week = getWeeklyFile(projectId, weekId)
  if (!week) return []

  const [year, month, day] = weekId.split("-").map(Number)
  const start = new Date(year, month - 1, day)

  return Array.from({ length: 7 }, (_, index) => {
    const current = new Date(start)
    current.setDate(start.getDate() + index)
    return `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, "0")}-${String(current.getDate()).padStart(2, "0")}`
  }).filter((dayId) => getDailyFileById(projectId, dayId))
}

export function getDayIdsInMonth(projectId, monthId) {
  const [year, month] = monthId.split("-").map(Number)

  return getDailyFiles(projectId)
    .filter((file) => {
      const [fileYear, fileMonth] = file.id.split("-").map(Number)
      return fileYear === year && fileMonth === month
    })
    .map((file) => file.id)
}

export function getSummaryForDayIds(projectId, dayIds) {
  const activities = getActualCostActivitiesForDays(projectId, dayIds).filter((activity) => {
    const cost = parsePlantCostAmount(activity.valueEarned) ?? 0
    const production = parsePlantCostAmount(activity.production) ?? 0
    return cost !== 0 || production !== 0
  })
  const summary = summarizeEarnedValueActivities(mergeSimilarActivities(activities))

  return {
    ...summary,
    totals: {
      ...summary.totals,
      valueEarned: Math.round((summary.totals.valueEarned ?? 0) * 100) / 100,
    },
  }
}

export function getWeekSummary(projectId, weekId) {
  const file = getWeeklyFile(projectId, weekId)
  const live = getSummaryForDayIds(projectId, getDayIdsInWeek(projectId, weekId))
  return getWeekSummaryForDisplay(projectId, weekId, live, file)
}

export function getMonthSummary(projectId, monthId) {
  const file = getMonthlyFile(projectId, monthId)
  const live = getSummaryForDayIds(projectId, getDayIdsInMonth(projectId, monthId))
  return getMonthSummaryForDisplay(projectId, monthId, live, file)
}

export function getProjectCostToDate(projectId) {
  const dayIds = getDailyFiles(projectId).map((file) => file.id)
  const dayTotals = getDayValueEarnedByIds(projectId, dayIds)

  return Object.values(dayTotals).reduce((sum, value) => sum + (value ?? 0), 0)
}

const NARRATIVE_FILLER_WORDS = new Set(["a", "an", "and", "the", "of", "for", "to", "on", "in", "at", "with"])

function stemNarrativeWord(word) {
  let stem = word
  if (stem.length > 3 && stem.endsWith("s") && !/(ss|us|is)$/.test(stem)) {
    stem = stem.slice(0, -1)
  }
  for (const suffix of ["ation", "ing", "ed"]) {
    if (stem.endsWith(suffix) && stem.length - suffix.length >= 4) {
      return stem.slice(0, -suffix.length)
    }
  }
  return stem
}

function normalizeActivityNarrative(description) {
  return String(description ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word && !NARRATIVE_FILLER_WORDS.has(word))
    .map(stemNarrativeWord)
    .join("")
}

function editDistance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i]
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
    }
    previous = current
  }

  return previous[b.length]
}

function isSimilarNarrative(a, b) {
  if (a === b) return true
  if (a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false

  const shorter = Math.min(a.length, b.length)
  const allowedTypos = shorter >= 12 ? 2 : shorter >= 6 ? 1 : 0
  if (allowedTypos === 0 || Math.abs(a.length - b.length) > allowedTypos) return false

  return editDistance(a, b) <= allowedTypos
}

/**
 * Groups activities by date + similar narrative so valuations dashboards keep a Date column
 * while still combining same-day typos / wording variants.
 */
export function mergeSimilarActivities(activities) {
  const groups = []

  for (const activity of activities) {
    const label = activity.description?.trim() || UNTITLED_ACTIVITY
    const date = String(activity.date ?? "").trim()
    const narrativeKey = normalizeActivityNarrative(label)
    let group = groups.find(
      (item) => item.date === date && isSimilarNarrative(item.key, narrativeKey)
    )

    if (!group) {
      group = {
        key: narrativeKey,
        date,
        labelCounts: new Map(),
        valueEarned: 0,
        production: 0,
      }
      groups.push(group)
    }

    group.labelCounts.set(label, (group.labelCounts.get(label) ?? 0) + 1)
    group.valueEarned += parsePlantCostAmount(activity.valueEarned) ?? 0
    group.production += parsePlantCostAmount(activity.production) ?? 0
  }

  const merged = groups
    .map((group, index) => {
      const [description] = [...group.labelCounts.entries()].reduce((best, entry) =>
        entry[1] > best[1] ? entry : best
      )

      return {
        id: `project-${index}-${group.date}-${group.key}`,
        date: group.date,
        description,
        valueEarned: Math.round(group.valueEarned * 100) / 100,
        production: Math.round(group.production * 100) / 100,
      }
    })
    .sort((left, right) => {
      const byDate = String(left.date).localeCompare(String(right.date))
      if (byDate !== 0) return byDate
      return left.description.localeCompare(right.description)
    })

  return consolidateRoadProcessingActivities(merged)
}

export function getProjectGrandTotalSummary(projectId) {
  const dayIds = getDailyFiles(projectId).map((file) => file.id)
  return getSummaryForDayIds(projectId, dayIds)
}

export function getProjectSummary(projectId) {
  const live = getProjectGrandTotalSummary(projectId)

  return getProjectSummaryForDisplay(projectId, live)
}

export function getDayTotals(projectId, dayId) {
  const summary = getDaySummary(projectId, dayId)
  return summary.totals
}

export function createSlotFromTemplate(template) {
  return buildBlankSlotWithActivities(template)
}

function withCarriedValuationSlots(projectId, dayId, slots) {
  if (!dayUsesValuationCarryForward(dayId)) return { slots, changed: false }

  const sourceIds = getPreviousValuationSlotIds(projectId, dayId)
  if (sourceIds.length === 0) return { slots, changed: false }

  const next = [...slots]
  const have = new Set(next.map((slot) => slot.id))
  let changed = false

  for (const slotId of sourceIds) {
    if (have.has(slotId)) continue
    const template = DAILY_SLOT_TEMPLATES.find((item) => item.id === slotId)
    if (!template) continue
    next.push(serializeSlotForStorage(buildBlankSlotWithActivities(template)))
    have.add(slotId)
    changed = true
  }

  const slotIds = new Set([...next.map((slot) => slot?.id).filter(Boolean), ...sourceIds])
  for (const slotId of slotIds) {
    readMaterialScheduleEditorRows(projectId, dayId, slotId, ACTUAL_COST_SCHEDULE_TYPE)
  }

  return { slots: changed ? sortSlots(next) : next, changed }
}

export function ensureHourlyDashboardsForDay(projectId, dayId) {
  if (typeof window === "undefined" || !projectId || !dayId) return false

  const store = readStore()
  const projectStore = { ...(store[projectId] ?? {}) }
  let slots = Array.isArray(projectStore[dayId]) ? [...projectStore[dayId]] : []
  let changed = false

  if (slots.length === 0) {
    slots = [serializeSlotForStorage(buildBlankSlotWithActivities(DAILY_SLOT_TEMPLATES[0]))]
    changed = true
  }

  const carried = withCarriedValuationSlots(projectId, dayId, slots)
  if (carried.changed) {
    slots = carried.slots
    changed = true
  }

  ensureUneditedValuationsRolled(projectId)

  if (!changed) return false

  projectStore[dayId] = sortSlots(slots.map(serializeSlotForStorage))
  store[projectId] = projectStore
  writeStore(store)
  return true
}

export function ensureHourlyDashboardsForDateRange(projectId, startDayId, throughDayId) {
  if (typeof window === "undefined" || !projectId || !startDayId || !throughDayId) {
    return false
  }

  if (startDayId > throughDayId) return false

  const store = readStore()
  const projectStore = store[projectId] ?? {}
  let changed = false

  let cursor = parseDayId(startDayId)
  const through = parseDayId(throughDayId)

  while (cursor <= through) {
    const dayId = dayIdFromDate(cursor)
    const existing = projectStore[dayId]
    if (!Array.isArray(existing) || existing.length === 0) {
      projectStore[dayId] = sortSlots(
        [buildBlankSlotWithActivities(DAILY_SLOT_TEMPLATES[0])].map(serializeSlotForStorage)
      )
      changed = true
    }
    cursor = addDays(cursor, 1)
  }

  if (changed) {
    store[projectId] = projectStore
    writeStore(store)
  }

  return changed
}

export function ensureHourlyDashboardsForProject(projectId) {
  // Only ensure today's slot so opening valuations stays fast.
  // Past days get a dashboard when the user opens that daily file.
  if (typeof window === "undefined" || !projectId) return false
  return ensureHourlyDashboardsForDay(projectId, getTodayDayId())
}

export function ensureChadcomStartDayHourlyDashboards() {
  if (typeof window === "undefined") return false

  let changed = false

  for (const project of getCustomProjects()) {
    if (!project?.id || isEndedProject(project)) continue
    if (ensureHourlyDashboardsForProject(project.id)) {
      changed = true
    }
  }

  return changed
}

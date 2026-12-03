import {
  createMonthFile,
  getMonthIdForDay,
  getProjectStartDate,
  isMonthPeriodComplete,
  isWeekPeriodComplete,
} from "@/lib/periodFiles"
import { formatDayLabelFromId } from "@/lib/progressReportGenerator"
import { createWeekFile, getWeekBoundsForDay, parseDayId, weekIdFromStart } from "@/lib/weeklyFiles"

const DAY_ID = /^\d{4}-\d{2}-\d{2}$/

function weekMeta(projectId, dayId) {
  const bounds = getWeekBoundsForDay(parseDayId(dayId), getProjectStartDate(projectId))
  if (!bounds) return { id: dayId, label: formatDayLabelFromId(dayId) || dayId }
  const id = weekIdFromStart(bounds.weekStart)
  const file = createWeekFile({
    weekStart: bounds.weekStart,
    weekEnd: bounds.weekEnd,
    weekNumber: bounds.weekNumber,
    inProgress: !isWeekPeriodComplete(id),
  })
  return { id: file.id, label: file.label }
}

function monthMeta(dayId) {
  const monthId = getMonthIdForDay(dayId)
  const [year, month] = monthId.split("-").map(Number)
  const file = createMonthFile(year, month, !isMonthPeriodComplete(monthId))
  return { id: file.id, label: file.label }
}

/** Group saved day ids into project to date, weeks, or months. */
export function groupSavedDayIds(projectId, dayIds, mode) {
  const ids = [...new Set(dayIds || [])].filter((id) => DAY_ID.test(String(id))).sort()
  if (mode !== "weekly" && mode !== "monthly") {
    return [{ id: "project-to-date", label: "Project to date", dayIds: ids }]
  }
  const groups = new Map()
  for (const dayId of ids) {
    const meta = mode === "monthly" ? monthMeta(dayId) : weekMeta(projectId, dayId)
    const group = groups.get(meta.id) || { id: meta.id, label: meta.label, dayIds: [] }
    group.dayIds.push(dayId)
    groups.set(meta.id, group)
  }
  return [...groups.values()].sort((left, right) => right.id.localeCompare(left.id))
}

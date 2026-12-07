"use client"

import { useEffect, useRef } from "react"
import { notFound } from "next/navigation"
import PageLoadingShell from "@/components/project/PageLoadingShell"
import RestrictedAreaGate from "@/components/project/RestrictedAreaGate"
import MaterialScheduleView from "@/components/project/MaterialScheduleView"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { useProjects } from "@/components/project/ProjectsProvider"
import { useHydratedProjectRoute } from "@/hooks/useHydratedProjectRoute"
import { ensureDailyFilesThroughToday } from "@/lib/dailyFileSync"
import { ensureHourlyDashboardsForDay, getSlotsForDay as readSlotsForDay } from "@/lib/projectData"
import { isValidMaterialScheduleType } from "@/lib/materialSchedule"

function findScheduleSlot(projectId, dayId, slotId, scheduleType, getSlotsForDay) {
  if (!isValidMaterialScheduleType(scheduleType)) return null
  const fromProvider = getSlotsForDay?.(dayId)?.find((item) => item.id === slotId)
  if (fromProvider) return fromProvider
  return readSlotsForDay(projectId, dayId).find((item) => item.id === slotId) ?? null
}

export default function MaterialSchedulePageClient({
  projectId,
  projectName,
  dayId,
  dayLabel,
  slotId,
  scheduleType,
}) {
  const { syncReady } = useProjects()
  const { getSlotsForDay, version } = useProjectData()
  const lastViewRef = useRef(null)
  const { isReady, project } = useHydratedProjectRoute(projectId, () => {
    void version
    return findScheduleSlot(projectId, dayId, slotId, scheduleType, getSlotsForDay)
  })

  useEffect(() => {
    // Reads must stay pure. Creating missing days during render re-saved the
    // schedule, refreshed the page, and crashed with "Maximum call stack size exceeded".
    ensureDailyFilesThroughToday(projectId)
    ensureHourlyDashboardsForDay(projectId, dayId)
  }, [projectId, dayId])

  const slot = isReady
    ? findScheduleSlot(projectId, dayId, slotId, scheduleType, getSlotsForDay)
    : null

  if (project && slot) {
    lastViewRef.current = { project, slot }
  }

  // Keep the open schedule on screen while background sync refreshes providers.
  const view = project && slot ? { project, slot } : lastViewRef.current

  if (isReady && syncReady && !project && !view) {
    notFound()
  }

  if (isReady && syncReady && project && !slot && !view) {
    notFound()
  }

  const shownProject = view?.project
  const shownSlot = view?.slot

  return (
    <RestrictedAreaGate title="Valuations entry">
      {!shownProject || !shownSlot ? (
        <PageLoadingShell />
      ) : (
        <div className="app-page-frame text-zinc-900">
          <div className="mx-auto max-w-6xl">
            <MaterialScheduleView
              projectId={projectId}
              projectName={projectName || shownProject.name}
              dayId={dayId}
              dayLabel={dayLabel}
              slotId={slotId}
              slotLabel={`${shownSlot.startTime} – ${shownSlot.endTime}`}
              scheduleType={scheduleType}
            />
          </div>
        </div>
      )}
    </RestrictedAreaGate>
  )
}

"use client"

import { usePathname } from "next/navigation"
import MaterialSchedulePageClient from "@/components/project/MaterialSchedulePageClient"

function parseValuationsEntryPath(pathname) {
  const match = String(pathname || "").match(
    /^\/project\/([^/]+)\/dashboard\/daily-value\/([^/]+)\/hourly\/([^/]+)\/material-schedule\/([^/]+)\/?$/
  )
  if (!match) return null
  return {
    projectId: match[1],
    dayId: match[2],
    slotId: match[3],
    scheduleType: match[4],
  }
}

export default function ValuationsRouteGate({ children }) {
  const pathname = usePathname()
  const route = parseValuationsEntryPath(pathname)

  if (!route || route.scheduleType !== "value-earned") {
    return children
  }

  return (
    <MaterialSchedulePageClient
      projectId={route.projectId}
      dayId={route.dayId}
      dayLabel={route.dayId}
      slotId={route.slotId}
      scheduleType={route.scheduleType}
    />
  )
}

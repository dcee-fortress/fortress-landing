"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useProjects } from "@/components/project/ProjectsProvider"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { ensureDailyFilesThroughToday } from "@/lib/dailyFileSync"

/**
 * Local-first project route unlock. Once a project/item has painted, keep it
 * sticky across sync version bumps so the page never remounts to a skeleton.
 */
export function useHydratedProjectRoute(projectId, resolveItem) {
  const hasHydrated = useHasHydrated()
  const router = useRouter()
  const { getProject, syncReady, refresh, version } = useProjects()
  const resolveRef = useRef(resolveItem)
  const preparedRef = useRef(new Set())
  const lastProjectRef = useRef(null)
  const lastItemRef = useRef(null)
  const [checked, setChecked] = useState(false)

  resolveRef.current = resolveItem

  const liveProject = hasHydrated ? getProject(projectId) : null
  if (liveProject) lastProjectRef.current = liveProject

  useEffect(() => {
    if (!hasHydrated || !projectId) return

    const project = getProject(projectId)
    if (!project) {
      // Keep showing the last local project while background sync catches up.
      if (lastProjectRef.current?.id === projectId) {
        setChecked(true)
        return
      }
      // Wait for local hydrate/syncReady before treating the project as missing.
      if (!syncReady) return
      router.replace("/")
      return
    }

    lastProjectRef.current = project

    // Rebuild calendar file lists before unlocking the route. Sync used to wipe
    // registry.files, which made daily pages call notFound() on first paint.
    if (!preparedRef.current.has(projectId)) {
      preparedRef.current.add(projectId)
      let changed = false
      try {
        changed = Boolean(ensureDailyFilesThroughToday(projectId))
      } catch {
        // Non-blocking; resolveItem / next navigation can retry.
      }
      if (changed) refresh()
    }

    setChecked(true)
    // `version` re-runs this when projects arrive from cache/Postgres.
  }, [getProject, hasHydrated, projectId, refresh, router, syncReady, version])

  const project =
    liveProject ||
    (lastProjectRef.current?.id === projectId ? lastProjectRef.current : null)

  let item = null
  if (hasHydrated && project && resolveRef.current) {
    try {
      item = resolveRef.current(project)
    } catch {
      item = null
    }
  }
  if (item) lastItemRef.current = item
  else if (checked && lastItemRef.current) item = lastItemRef.current

  // Ready as soon as local cache has the project — do not wait on sync.
  // A missing item waits for the calendar rebuild below before it counts as not found.
  const isReady = Boolean(hasHydrated && project && (checked || (liveProject && item)))

  return {
    isReady,
    syncReady: syncReady && checked,
    project,
    item,
  }
}

"use client"

import PageLoadingShell from "@/components/project/PageLoadingShell"
import { useProjects } from "@/components/project/ProjectsProvider"
import DailyGoodsReceivedListView from "@/components/project/DailyGoodsReceivedListView"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { useHydratedProjectRoute } from "@/hooks/useHydratedProjectRoute"

export default function DailyGoodsReceivedListPageClient({ projectId }) {
  const hasHydrated = useHasHydrated()
  const { getProject } = useProjects()
  const { isReady, project: routeProject } = useHydratedProjectRoute(projectId, () => true)

  // Paint from cache immediately — do not wait on daily-file ensure.
  const project = routeProject || (hasHydrated ? getProject(projectId) : null)

  if (!hasHydrated) {
    return <PageLoadingShell />
  }

  if (!project && isReady) {
    return <PageLoadingShell />
  }

  return (
    <div className="app-page-frame text-zinc-900">
      <div className="app-content-shell">
        <DailyGoodsReceivedListView
          projectId={projectId}
          projectName={project?.name || ""}
        />
      </div>
    </div>
  )
}

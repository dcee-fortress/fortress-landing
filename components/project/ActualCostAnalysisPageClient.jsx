"use client"

import { useRouter } from "next/navigation"
import PageLoadingShell from "@/components/project/PageLoadingShell"
import { useProjects } from "@/components/project/ProjectsProvider"
import ActualCostAnalysisView from "@/components/project/ActualCostAnalysisView"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { getRateAnalysisHubHref } from "@/lib/rateAnalysis"

export default function ActualCostAnalysisPageClient({ projectId }) {
  const router = useRouter()
  const hasHydrated = useHasHydrated()
  const { getProject, syncReady } = useProjects()
  const project = getProject(projectId)

  if (!hasHydrated || (!project && !syncReady)) {
    return <PageLoadingShell columns={8} rows={10} />
  }

  if (!project) return null

  return (
    <ActualCostAnalysisView
      projectId={projectId}
      projectName={project.name}
      onClose={() => router.push(getRateAnalysisHubHref(projectId))}
    />
  )
}

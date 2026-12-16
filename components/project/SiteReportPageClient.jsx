"use client"

import { notFound } from "next/navigation"
import PageLoadingShell from "@/components/project/PageLoadingShell"
import { useProjects } from "@/components/project/ProjectsProvider"
import SiteReport from "@/components/project/SiteReport"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { useHydratedProjectRoute } from "@/hooks/useHydratedProjectRoute"
import { getDailyFile, getMonthlyFile, getWeeklyFile } from "@/lib/projectFiles"

function findSiteReportFile(projectId, period, fileId) {
  if (period === "project-to-date") return { id: "project-to-date", label: "Project to date" }
  if (period === "weekly") return getWeeklyFile(projectId, fileId)
  if (period === "monthly") return getMonthlyFile(projectId, fileId)
  return getDailyFile(projectId, fileId)
}

function stubFile(period, fileId) {
  if (!fileId) return null
  if (period === "weekly") return { id: fileId, label: `Week ${fileId}` }
  if (period === "monthly") return { id: fileId, label: fileId }
  return { id: fileId, label: fileId }
}

export default function SiteReportPageClient({ projectId, period, fileId }) {
  const hasHydrated = useHasHydrated()
  const { getProject, syncReady } = useProjects()
  const { isReady, project: routeProject, item: file } = useHydratedProjectRoute(projectId, () =>
    findSiteReportFile(projectId, period, fileId)
  )

  // Prefer cache project immediately — do not wait on daily-file ensure for first paint.
  const project = routeProject || (hasHydrated ? getProject(projectId) : null)
  const resolvedFile = file || stubFile(period, fileId)

  if (!hasHydrated) {
    return <PageLoadingShell />
  }

  if (syncReady && isReady && !project) {
    notFound()
  }

  if (syncReady && isReady && !resolvedFile) {
    notFound()
  }

  if (!project || !resolvedFile) {
    return (
      <div className="app-page-frame text-zinc-900">
        <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
          <PageLoadingShell />
        </div>
      </div>
    )
  }

  return (
    <div className="app-page-frame text-zinc-900">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <SiteReport
          projectName={project.name}
          projectId={projectId}
          period={period}
          file={resolvedFile}
        />
      </div>
    </div>
  )
}

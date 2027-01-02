import PageLoadingShell from "@/components/project/PageLoadingShell"
import { getProjectForRoute, isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function MaterialSchedulePage({ params }) {
  const { projectId, scheduleType } = await params
  const project = getProjectForRoute(projectId)

  if (!project || !isActiveProject(projectId) || scheduleType !== "value-earned") {
    notFound()
  }

  return <PageLoadingShell />
}

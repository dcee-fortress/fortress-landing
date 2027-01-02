import WeeklyValuationsPageClient from "@/components/project/WeeklyValuationsPageClient"
import { isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function WeeklyValuationPage({ params }) {
  const { projectId, weekId } = await params

  if (!isActiveProject(projectId) || !/^\d{4}-\d{2}-\d{2}$/.test(String(weekId || ""))) {
    notFound()
  }

  return <WeeklyValuationsPageClient projectId={projectId} weekId={weekId} />
}

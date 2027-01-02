import WeeklyValuationsPageClient from "@/components/project/WeeklyValuationsPageClient"
import { isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function WeeklyValuationsPage({ params }) {
  const { projectId } = await params

  if (!isActiveProject(projectId)) {
    notFound()
  }

  return <WeeklyValuationsPageClient projectId={projectId} />
}

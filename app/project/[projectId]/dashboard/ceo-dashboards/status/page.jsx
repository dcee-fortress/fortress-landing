import ProjectStatusPageClient from "@/components/project/ProjectStatusPageClient"
import { isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function ProjectStatusPage({ params }) {
  const { projectId } = await params

  if (!isActiveProject(projectId)) {
    notFound()
  }

  return <ProjectStatusPageClient projectId={projectId} />
}

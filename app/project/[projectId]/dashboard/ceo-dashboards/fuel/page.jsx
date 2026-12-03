import CeoFuelPageClient from "@/components/project/CeoFuelPageClient"
import { isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function CeoFuelPage({ params }) {
  const { projectId } = await params

  if (!isActiveProject(projectId)) {
    notFound()
  }

  return <CeoFuelPageClient projectId={projectId} />
}

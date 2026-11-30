import { isActiveProject } from "@/lib/projectList"
import { getGoodsReceivedDailyHref } from "@/lib/projectRoutes"
import { notFound, redirect } from "next/navigation"

export default async function MaterialSchedulesPage({ params }) {
  const { projectId } = await params
  if (!isActiveProject(projectId)) notFound()
  // Land on daily fuel consumed files so Fuel schedule opens the entry list immediately.
  redirect(getGoodsReceivedDailyHref(projectId))
}

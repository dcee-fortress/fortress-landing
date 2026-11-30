import DailyGoodsReceivedListPageClient from "@/components/project/DailyGoodsReceivedListPageClient"
import { isActiveProject } from "@/lib/projectList"
import { notFound } from "next/navigation"

export default async function FuelSchedulePage({ params }) {
  const { projectId } = await params
  if (!isActiveProject(projectId)) notFound()
  // Render the daily fuel consumed list directly — no redirect hop that doubles online latency.
  return <DailyGoodsReceivedListPageClient projectId={projectId} />
}

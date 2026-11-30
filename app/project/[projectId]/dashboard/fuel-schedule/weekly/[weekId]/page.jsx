import { redirect } from "next/navigation"

export default async function Page({ params }) {
  const { projectId, weekId } = await params
  redirect(`/project/${projectId}/dashboard/fuel-schedule/fuel-received/weekly/${weekId}`)
}

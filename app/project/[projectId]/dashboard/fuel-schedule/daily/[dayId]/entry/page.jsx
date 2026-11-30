import { redirect } from "next/navigation"

export default async function Page({ params }) {
  const { projectId, dayId } = await params
  redirect(`/project/${projectId}/dashboard/fuel-schedule/fuel-received/daily/${dayId}/entry`)
}

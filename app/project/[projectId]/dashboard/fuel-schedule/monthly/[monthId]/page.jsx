import { redirect } from "next/navigation"

export default async function Page({ params }) {
  const { projectId, monthId } = await params
  redirect(`/project/${projectId}/dashboard/fuel-schedule/fuel-received/monthly/${monthId}`)
}

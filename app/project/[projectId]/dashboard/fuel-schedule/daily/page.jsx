import { redirect } from "next/navigation"

export default async function Page({ params }) {
  const { projectId } = await params
  // Legacy /fuel-schedule/daily → fuel consumed (not fuel-on-site).
  redirect(`/project/${projectId}/dashboard/fuel-schedule/fuel-received/daily`)
}

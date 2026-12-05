import { headers } from "next/headers"
import UnifiedPlatformHome from "@/components/fortress/UnifiedPlatformHome"

export default async function Home({ searchParams }) {
  const hdrs = await headers()
  const host = hdrs.get("host") || ""
  const params = await searchParams
  const forceFortress = String(params?.platform || "") === "fortress"
  return <UnifiedPlatformHome initialHost={host} forceFortress={forceFortress} />
}

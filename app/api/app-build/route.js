import { publishedBuildId } from "@/lib/publishedBuild"

export const dynamic = "force-dynamic"

/** A few dozen bytes. The phone uses this to see whether a new interface was published. */
export function GET() {
  return Response.json(
    { id: publishedBuildId() },
    { headers: { "Cache-Control": "no-store" } }
  )
}

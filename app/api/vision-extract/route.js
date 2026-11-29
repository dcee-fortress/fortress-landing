import {
  clientIpFromHeaders,
  DRAWING_RATE_LIMIT,
  extractVisionSchedule,
  isGoogleUnreachableError,
} from "@/lib/vision/geminiVision"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const visionInputs = Array.isArray(body?.visionInputs)
      ? body.visionInputs
      : (Array.isArray(body?.dataUrls) ? body.dataUrls : [body?.dataUrl])
          .filter(Boolean)
          .map((dataUrl) => ({ dataUrl }))

    const result = await extractVisionSchedule({
      visionInputs,
      corrections: typeof body?.corrections === "string" ? body.corrections : "",
      ip: clientIpFromHeaders(request.headers),
    })

    return Response.json(result, {
      headers: {
        "X-RateLimit-Limit": String(DRAWING_RATE_LIMIT),
        "X-RateLimit-Remaining": String(result.rateLimit?.remaining ?? 0),
      },
    })
  } catch (error) {
    if (error?.fallback || error?.code === "GOOGLE_UNREACHABLE" || isGoogleUnreachableError(error)) {
      return Response.json(
        {
          fallback: true,
          error: "Google unreachable",
          mode: "offline",
        },
        { status: 200 },
      )
    }

    const status = Number(error?.status) || 502
    const headers = {}
    if (status === 429 && error?.retryAfterSec) {
      headers["Retry-After"] = String(error.retryAfterSec)
      headers["X-RateLimit-Limit"] = String(DRAWING_RATE_LIMIT)
      headers["X-RateLimit-Remaining"] = "0"
    }
    return Response.json({ error: error?.message || "Vision extract failed" }, { status, headers })
  }
}

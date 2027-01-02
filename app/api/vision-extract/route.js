import {
  clientIpFromHeaders,
  DRAWING_RATE_LIMIT,
  extractVisionSchedule,
  isGoogleUnreachableError,
} from "@/lib/vision/geminiVision"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 180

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
      deviceId: typeof body?.deviceId === "string" ? body.deviceId : "",
      bigPdf: body?.bigPdf === true,
      pdfDataUrl: typeof body?.pdfDataUrl === "string" ? body.pdfDataUrl : "",
      sketch: body?.sketch && typeof body.sketch === "object" ? body.sketch : null,
    })

    return Response.json(result, {
      headers: {
        "X-RateLimit-Limit": String(DRAWING_RATE_LIMIT),
        "X-RateLimit-Remaining": String(result.rateLimit?.remaining ?? 0),
      },
    })
  } catch (error) {
    if (error?.code === "FORTRESS_BUSY") {
      return Response.json(
        {
          error: error.message,
          code: "FORTRESS_BUSY",
        },
        { status: 429 },
      )
    }
    if (error?.code === "GEMINI_TIMEOUT") {
      return Response.json(
        { error: "Drawing read timed out", code: "GEMINI_TIMEOUT" },
        { status: 504 },
      )
    }
    if (
      error?.fallback ||
      error?.code === "GOOGLE_UNREACHABLE" ||
      error?.code === "GEMINI_NOT_CONFIGURED" ||
      isGoogleUnreachableError(error) ||
      /not configured|GEMINI_API_KEY|unreachable|fetch failed/i.test(String(error?.message || ""))
    ) {
      return Response.json(
        {
          fallback: true,
          error: error?.code === "GEMINI_NOT_CONFIGURED" ? "Fortress is not configured" : "Fortress is unreachable",
          code: error?.code || "GOOGLE_UNREACHABLE",
          mode: "offline",
          needsApiKey: error?.code === "GEMINI_NOT_CONFIGURED" || /not configured|GEMINI_API_KEY/i.test(String(error?.message || "")),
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
    return Response.json(
      {
        error: error?.message || "Vision extract failed",
        code: error?.code || (status === 429 ? "RATE_LIMIT" : undefined),
        retryAfterSec: error?.retryAfterSec,
      },
      { status, headers },
    )
  }
}

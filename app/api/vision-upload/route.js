import { isGoogleUnreachableError, startVisionPdfUpload } from "@/lib/vision/geminiVision"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const result = await startVisionPdfUpload({
      name: body?.name,
      size: body?.size,
      mimeType: body?.mimeType,
    })
    return Response.json(result)
  } catch (error) {
    const message = error?.message || "Could not start PDF upload"

    // Never 502 when Google is down / key missing — client falls back to inline pages / Tesseract.
    if (
      error?.fallback ||
      error?.code === "GOOGLE_UNREACHABLE" ||
      error?.code === "GEMINI_NOT_CONFIGURED" ||
      isGoogleUnreachableError(error) ||
      /not configured|GEMINI_API_KEY/i.test(message)
    ) {
      return Response.json(
        {
          fallback: true,
          error: /not configured|GEMINI_API_KEY/i.test(message) ? "Fortress is not configured" : "Fortress is unreachable",
          code: error?.code || "GOOGLE_UNREACHABLE",
          needsApiKey: /not configured|GEMINI_API_KEY/i.test(message),
          mode: "inline_pages",
        },
        { status: 200 },
      )
    }

    const status = /50 MB|Upload a PDF/i.test(message) ? 400 : 502
    return Response.json({ error: message }, { status })
  }
}

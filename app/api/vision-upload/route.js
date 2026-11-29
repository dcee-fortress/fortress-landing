import { startVisionPdfUpload } from "@/lib/vision/geminiVision"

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
    const status = /not configured/i.test(message)
      ? 503
      : /50 MB|Upload a PDF/i.test(message)
        ? 400
        : 502
    return Response.json({ error: message }, { status })
  }
}

import {
  isGoogleUnreachableError,
  MAX_VISION_UPLOAD_CHUNK_BYTES,
  uploadVisionPdfChunk,
} from "@/lib/vision/geminiVision"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(request) {
  try {
    const token = request.headers.get("x-fortress-upload-token")
    const offsetText = request.headers.get("x-goog-upload-offset")
    const command = request.headers.get("x-goog-upload-command")
    const offset = Number(offsetText)
    if (!/^\d+$/.test(String(offsetText || "")) || !Number.isSafeInteger(offset)) {
      return Response.json({ error: "Invalid PDF upload chunk request." }, { status: 400 })
    }
    const ab = await request.arrayBuffer()
    if (ab.byteLength > MAX_VISION_UPLOAD_CHUNK_BYTES) {
      return Response.json({ error: "PDF upload chunks must not exceed 4 MB." }, { status: 400 })
    }
    const result = await uploadVisionPdfChunk({
      token,
      offset,
      command,
      bytes: Buffer.from(ab),
    })
    return Response.json(result)
  } catch (error) {
    const message = error?.message || "Could not upload the PDF chunk to Fortress."
    if (error?.fallback || error?.code === "GOOGLE_UNREACHABLE" || isGoogleUnreachableError(error)) {
      return Response.json(
        {
          fallback: true,
          error: "Google unreachable",
          mode: "inline_pages",
        },
        { status: 200 },
      )
    }
    const status = /not configured/i.test(message)
      ? 503
      : /Invalid PDF upload/i.test(message)
        ? 400
        : 502
    return Response.json({ error: message }, { status })
  }
}

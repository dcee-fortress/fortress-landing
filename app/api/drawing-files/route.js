import { appendDrawingChunk, finishDrawingFile, startDrawingFile } from "@/lib/vision/drawingFileStore"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const CHUNK_LIMIT = 1024 * 1024

export async function POST(request) {
  try {
    const contentType = request.headers.get("content-type") || ""
    if (contentType.includes("application/octet-stream")) {
      const id = request.headers.get("x-drawing-id")
      const offset = Number(request.headers.get("x-drawing-offset"))
      const ab = await request.arrayBuffer()
      if (ab.byteLength > CHUNK_LIMIT) {
        return Response.json({ ok: false }, { headers: { "Cache-Control": "no-store" } })
      }
      const result = await appendDrawingChunk({ id, offset, bytes: Buffer.from(ab) })
      return Response.json(result, { headers: { "Cache-Control": "no-store" } })
    }
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "")
    if (action === "start") {
      const result = await startDrawingFile({
        name: body.name,
        size: body.size,
        mime: body.mime,
      })
      return Response.json(result, { headers: { "Cache-Control": "no-store" } })
    }
    if (action === "finish") {
      const result = await finishDrawingFile({ id: body.id })
      return Response.json(result, { headers: { "Cache-Control": "no-store" } })
    }
    return Response.json({ ok: false }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return Response.json({ ok: false }, { status: 200, headers: { "Cache-Control": "no-store" } })
  }
}

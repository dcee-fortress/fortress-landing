import { lookupFabDrawingMemory, rememberFabDrawingMemory } from "@/lib/vision/fabDrawingMemoryStore"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const action = String(body?.action || "lookup")
    if (action === "remember") {
      const result = await rememberFabDrawingMemory({
        fingerprint: body.fingerprint,
        fileName: body.fileName,
        visual: body.visual,
        tokens: body.tokens,
        extraction: body.extraction,
        corrections: body.corrections,
      })
      return Response.json(result, { headers: { "Cache-Control": "no-store" } })
    }
    const result = await lookupFabDrawingMemory({
      fingerprint: body.fingerprint,
      visual: body.visual,
      tokens: body.tokens,
    })
    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return Response.json({ ok: false, hit: "" }, { status: 200, headers: { "Cache-Control": "no-store" } })
  }
}

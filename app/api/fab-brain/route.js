import { askFabBrainServer } from "@/lib/vision/fabBrain"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 30

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}))
    const result = await askFabBrainServer({
      mode: body.mode === "assess_correction" ? "assess_correction" : "explain",
      question: body.question || body.text || "",
      context: body.context || {},
    })
    return Response.json(result)
  } catch (error) {
    const status = Number(error?.status) || 500
    return Response.json({ error: error?.message || "Fab brain failed" }, { status })
  }
}

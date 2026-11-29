import { getGeminiApiKey, GEMINI_VISION_MODELS } from "@/lib/vision/geminiVision"

export const dynamic = "force-dynamic"

export async function GET() {
  return Response.json({
    ok: true,
    service: "fortress-unified-platform",
    geminiConfigured: Boolean(getGeminiApiKey()),
    visionModels: GEMINI_VISION_MODELS,
    at: Date.now(),
  })
}

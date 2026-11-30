import {
  resolveGeminiApiKey,
  getGeminiVisionModels,
  GEMINI_VISION_MODELS,
} from "@/lib/vision/geminiVision"

export const dynamic = "force-dynamic"

export async function GET() {
  const apiKey = await resolveGeminiApiKey()
  let visionModels = GEMINI_VISION_MODELS
  if (apiKey) {
    try {
      visionModels = await getGeminiVisionModels(apiKey)
    } catch {
      /* keep bootstrap list */
    }
  }

  return Response.json({
    ok: true,
    service: "fortress-unified-platform",
    geminiConfigured: Boolean(apiKey),
    visionModels,
    visionModelsAuto: true,
    geminiKeySource: process.env.GEMINI_API_KEY_URL
      ? "url"
      : process.env.GEMINI_API_KEY
        ? "env"
        : apiKey
          ? "cache"
          : "none",
    at: Date.now(),
  })
}

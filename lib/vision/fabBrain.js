/**
 * Fabrication brain — Gemini text Q&A for drawing / gate formula explanations.
 */

import {
  discoverGeminiVisionModels,
  rememberRejectedGeminiModel,
  resolveGeminiApiKey,
} from "./geminiVision.js"
import { fetchGoogle, isGoogleUnreachableError } from "./googleFetch.js"

const parseJsonLoose = (text) => {
  const raw = String(text || "").trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1] : raw
  const start = body.indexOf("{")
  const end = body.lastIndexOf("}")
  if (start < 0 || end <= start) throw new Error("AI did not return JSON")
  return JSON.parse(body.slice(start, end + 1))
}

const callOnce = async ({ apiKey, model, mode, question, context }) => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
  const gate = context.gate || {}
  const lines = Array.isArray(context.lines) ? context.lines : []
  const lineBlurb = lines
    .map((row) => `- ${row.material}: ${row.quantity} ${row.unitLabel || ""} · formula: ${row.formula || "—"}`)
    .join("\n")
  const trace = Array.isArray(context.takeoffTrace) ? context.takeoffTrace : []
  const traceBlurb = trace
    .map(
      (row) =>
        `- ${row.item}: ${row.total} ${row.unit || ""} — ${row.how || ""} — read at ${row.where || "the drawing"}`,
    )
    .join("\n")
  const drawingJob = context.kind === "drawing"

  const system = `You are Fortress fabrication brain (Zimbabwe steel / gate QS).
Always explain WHY a number exists. Be concrete with the user's numbers.
Return ONLY JSON:
{
  "reply": "markdown-friendly explanation for the user",
  "adopt": true|false,
  "reason": "why adopt or reject",
  "methodPatch": null
}
For mode=explain, set adopt=false and methodPatch=null unless the user clearly teaches a new method.
For mode=assess_correction, set adopt=true when the correction is a coherent fabrication method.`

  const userBlock =
    mode === "assess_correction"
      ? `Mode: assess_correction
User correction / preferred formula:
${question}

Current gate: width=${gate.width}m height=${gate.height}m type=${gate.gateType} design=${gate.design} spacing=${gate.spacing}
Current materials:
${lineBlurb || "(none)"}`
      : `Mode: explain
User question:
${question}

${
  drawingJob
    ? `This is a fabrication drawing take-off.
Job: ${context.jobType || "structure"}
Sheets: ${(context.drawingNames || []).join(", ") || "uploaded drawing"}
Building: length=${context.building?.length || "—"}m width=${context.building?.width || "—"}m
Materials:
${lineBlurb || "(none)"}
Trace:
${traceBlurb || "(no trace recorded)"}`
    : `Current gate: width=${gate.width}m height=${gate.height}m type=${gate.gateType} design=${gate.design} spacing=${gate.spacing}
Current materials:
${lineBlurb || "(none)"}`
}`

  let response
  try {
    response = await fetchGoogle(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${system}\n\n${userBlock}` }] }],
        generationConfig: { temperature: 0.2 },
      }),
    })
  } catch (error) {
    if (isGoogleUnreachableError(error)) {
      const unreachable = new Error("Google unreachable")
      unreachable.code = "GOOGLE_UNREACHABLE"
      unreachable.status = 503
      throw unreachable
    }
    throw error
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const err = new Error(payload?.error?.message || "Gemini fab-brain request failed")
    err.status = response.status
    err.model = model
    throw err
  }
  const text = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text).join("\n") || ""
  return parseJsonLoose(text)
}

export async function askFabBrainServer({ mode = "explain", question = "", context = {} } = {}) {
  const apiKey = await resolveGeminiApiKey()
  if (!apiKey) {
    throw Object.assign(new Error("GEMINI_API_KEY missing on server"), {
      status: 503,
      code: "GEMINI_NOT_CONFIGURED",
      fallback: true,
    })
  }

  let models = await discoverGeminiVisionModels(apiKey)
  let lastError = null
  let refreshed = false

  for (let index = 0; index < models.length; index += 1) {
    const model = models[index]
    try {
      return await callOnce({
        apiKey,
        model,
        mode: mode === "assess_correction" ? "assess_correction" : "explain",
        question,
        context,
      })
    } catch (error) {
      lastError = error
      const msg = String(error?.message || "")
      const retryable =
        error?.status === 404 ||
        error?.status === 429 ||
        error?.status === 503 ||
        /not found|not supported|no longer available|quota|overloaded|unavailable|high demand|RESOURCE_EXHAUSTED/i.test(
          msg,
        )
      if (!retryable) throw error

      const retired =
        error?.status === 404 || /not found|not supported|no longer available/i.test(msg)
      if (retired) {
        rememberRejectedGeminiModel(apiKey, model)
        if (!refreshed) {
          refreshed = true
          models = await discoverGeminiVisionModels(apiKey)
          index = -1
        }
      }
    }
  }
  throw lastError || new Error("Fab brain failed")
}

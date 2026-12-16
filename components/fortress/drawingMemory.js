import { tokensFromSchedule, tokensFromText, uniqueTokens } from "@/lib/vision/drawingVectors"
import { pdfMemorySignature } from "./pdfPageImages"

async function postMemory(body) {
  const response = await fetch("/api/fab-drawing-memory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  return response.json().catch(() => ({ ok: false, hit: "" }))
}

function visualFromCanvas(canvas) {
  const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false })
  if (!context) return []
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  const size = 8
  const vec = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const x0 = Math.floor((x * image.width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / size))
      const y0 = Math.floor((y * image.height) / size)
      const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / size))
      let sum = 0
      let count = 0
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const index = (yy * image.width + xx) * 4
          sum += image.data[index] * 0.3 + image.data[index + 1] * 0.59 + image.data[index + 2] * 0.11
          count += 1
        }
      }
      vec.push(count ? sum / count / 255 : 0)
    }
  }
  let square = 0
  for (const value of vec) square += value * value
  const length = Math.sqrt(square)
  return length ? vec.map((value) => value / length) : vec
}

export function visualVectorFromImageUrl(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl || String(dataUrl).endsWith("base64,") || typeof Image === "undefined") {
      resolve([])
      return
    }
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = 64
      canvas.height = 64
      const context = canvas.getContext("2d", { alpha: false })
      if (context) {
        context.fillStyle = "#ffffff"
        context.fillRect(0, 0, 64, 64)
        context.drawImage(image, 0, 0, 64, 64)
      }
      resolve(visualFromCanvas(canvas))
    }
    image.onerror = () => resolve([])
    image.src = dataUrl
  })
}

export async function buildDrawingSignature({ dataUrl = "", file = null, fingerprint = "" } = {}) {
  let visual = []
  let text = ""
  const pdf = file && (/pdf/i.test(file.type || "") || /\.pdf$/i.test(file.name || ""))
  if (pdf) {
    const signature = await pdfMemorySignature(file)
    visual = signature.visual || []
    text = signature.text || ""
  } else if (dataUrl) {
    visual = await visualVectorFromImageUrl(dataUrl)
  }
  const tokens = uniqueTokens(tokensFromText(text))
  return { fingerprint: String(fingerprint || ""), visual, text, tokens, fileName: file?.name || "" }
}

export async function lookupDrawingMemory(signature) {
  if (!signature?.fingerprint && !signature?.visual?.length && !signature?.tokens?.length) return null
  try {
    const result = await postMemory({
      action: "lookup",
      fingerprint: signature.fingerprint,
      visual: signature.visual,
      tokens: signature.tokens,
    })
    if (!result?.ok || !result?.hit || !result?.memory?.extraction) return null
    return result
  } catch {
    return null
  }
}

export async function rememberDrawingMemory({
  fingerprint = "",
  fileName = "",
  visual = [],
  tokens = [],
  extraction = null,
  corrections = "",
} = {}) {
  if (!fingerprint || !extraction) return { ok: false }
  const learned = uniqueTokens([...tokens, ...tokensFromSchedule(extraction), ...tokensFromText(corrections)])
  try {
    return await postMemory({
      action: "remember",
      fingerprint,
      fileName,
      visual,
      tokens: learned,
      extraction,
      corrections,
    })
  } catch {
    return { ok: false }
  }
}

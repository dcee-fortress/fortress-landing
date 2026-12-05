import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const TRAINEDDATA_URL =
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"

const traineddataIsReadable = (filePath) => {
  try {
    const bytes = readFileSync(filePath)
    if (bytes.length < 1024 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return false
    const unpacked = gunzipSync(bytes)
    return unpacked.length > 1024
  } catch {
    return false
  }
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const destDir = join(root, "public", "tesseract")
const langDir = join(destDir, "lang")

mkdirSync(langDir, { recursive: true })

const copies = [
  ["node_modules/tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["node_modules/tesseract.js/dist/tesseract.esm.min.js", "tesseract.esm.min.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm", "tesseract-core-simd-lstm.wasm"],
]

for (const [fromRel, toName] of copies) {
  const from = join(root, ...fromRel.split("/"))
  if (!existsSync(from)) {
    console.warn(`Missing ${fromRel} — run npm install`)
    continue
  }
  copyFileSync(from, join(destDir, toName))
}

const lang = join(langDir, "eng.traineddata.gz")
if (!traineddataIsReadable(lang)) {
  const response = await fetch(TRAINEDDATA_URL)
  if (!response.ok) {
    throw new Error(`Could not download Tesseract language data (${response.status})`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  writeFileSync(lang, bytes)
  if (!traineddataIsReadable(lang)) {
    throw new Error("Downloaded Tesseract language data is still not a valid gzip file.")
  }
  console.log("Replaced truncated eng.traineddata.gz")
}
console.log("Tesseract assets ready under public/tesseract/")

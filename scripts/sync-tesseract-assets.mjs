import { copyFileSync, existsSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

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
if (!existsSync(lang)) {
  console.warn(
    "Missing public/tesseract/lang/eng.traineddata.gz — download once from https://github.com/naptha/tessdata/raw/gh-pages/4.0.0/eng.traineddata.gz",
  )
} else {
  console.log("Tesseract assets ready under public/tesseract/")
}

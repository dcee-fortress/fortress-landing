import { copyFileSync, existsSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const src = join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs")
const destDir = join(root, "public", "pdfjs")
const dest = join(destDir, "pdf.worker.min.mjs")

if (!existsSync(src)) {
  console.warn("pdfjs-dist worker missing — run npm install")
  process.exit(0)
}

mkdirSync(destDir, { recursive: true })
copyFileSync(src, dest)
console.log("Synced public/pdfjs/pdf.worker.min.mjs")

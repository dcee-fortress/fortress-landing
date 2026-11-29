import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

const LIVE = process.env.GROVE_LIVE_DATA_URL || "https://rodcroft-fortress.vercel.app/api/shared-storage"
const LOCAL = "http://localhost:3000/api/shared-storage"
const DISK = path.join(process.cwd(), "data", "grove-shared-storage.local.json")

function parseMaybe(value) {
  if (value == null) return null
  return typeof value === "string" ? JSON.parse(value) : value
}

console.log("Fetching live shared storage…")
const liveRes = await fetch(LIVE, { cache: "no-store" })
if (!liveRes.ok) throw new Error(`Live fetch failed: ${liveRes.status}`)
const live = await liveRes.json()
if (live?.error && !live["grove-projects-registry"]) {
  throw new Error(`Live error: ${live.error}`)
}

const ms = parseMaybe(live["grove-material-schedules"]) || {}
const chadcombeDays = [
  ...new Set(
    Object.keys(ms)
      .filter((key) => key.startsWith("p-1789313935790::"))
      .map((key) => key.split("::")[1])
  ),
].sort()
console.log("Live Chadcombe valuation days:", chadcombeDays.slice(-15).join(", "))
console.log(
  "Has 2026-11-04:",
  Boolean(ms["p-1789313935790::2026-11-04::0700-0900::value-earned"]?.length)
)

await mkdir(path.dirname(DISK), { recursive: true })
await writeFile(DISK, JSON.stringify(live), "utf8")
console.log("Wrote local disk snapshot:", DISK)

const keys = Object.fromEntries(
  Object.entries(live).filter(([, value]) => typeof value === "string")
)

console.log("Posting snapshot to local API…")
const localWrite = await fetch(LOCAL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ keys, replaceKeys: Object.keys(keys) }),
})
const localText = await localWrite.text()
console.log("Local POST", localWrite.status, localText.slice(0, 180))

if (!localWrite.ok) {
  console.log("Local POST failed — disk snapshot is ready; restarting will load it into memory.")
}

const check = await fetch(`${LOCAL}?t=${Date.now()}`, { cache: "no-store" })
const after = await check.json()
const afterMs = parseMaybe(after["grove-material-schedules"]) || {}
const afterDays = [
  ...new Set(
    Object.keys(afterMs)
      .filter((key) => key.startsWith("p-1789313935790::"))
      .map((key) => key.split("::")[1])
  ),
].sort()
console.log("Local Chadcombe days after sync:", afterDays.slice(-15).join(", ") || "(none yet)")
console.log(
  "Local has 2026-11-04:",
  Boolean(afterMs["p-1789313935790::2026-11-04::0700-0900::value-earned"]?.length)
)

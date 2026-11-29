import fs from "fs"
import path from "path"
import pg from "pg"

const projectId = "p-1789313935790"
const thuKey = `${projectId}::2026-11-05::0700-0900::value-earned`
const backup = JSON.parse(fs.readFileSync(new URL("./_thu-backup.json", import.meta.url), "utf8"))

if (!Array.isArray(backup.saved) || backup.saved.length !== 7) {
  throw new Error("Thursday backup is not the 7 saved rows.")
}
if (String(backup.saved[0]?.production) !== "104.4") {
  throw new Error("Thursday backup is not the saved 5 Nov page.")
}

function brief(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "NONE"
  return rows.map((row) => `${row?.activityDescription || ""}:${row?.production || ""}`).join(" | ")
}

function patchSchedules(raw) {
  const store = JSON.parse(raw || "{}")
  const before = brief(store[thuKey])
  store[thuKey] = backup.saved
  return { json: JSON.stringify(store), before, after: brief(store[thuKey]) }
}

function patchDrafts(raw) {
  const store = JSON.parse(raw || "{}")
  const before = brief(store[thuKey])
  store[thuKey] = Array.isArray(backup.draft) ? backup.draft : backup.saved
  store[`${thuKey}::meta`] = { edited: false }
  return { json: JSON.stringify(store), before, after: brief(store[thuKey]) }
}

function connectionString() {
  const raw = [
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.DIRECT_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
  ].find((value) => value && /^postgres(ql)?:\/\//i.test(String(value).trim()))
  if (!raw) throw new Error("Postgres is not configured.")
  const url = new URL(String(raw).trim().replace(/^["']|["']$/g, ""))
  url.searchParams.delete("sslmode")
  return url.toString()
}

const pool = new pg.Pool({
  connectionString: connectionString(),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8000,
  query_timeout: 20000,
})

const diskFile = path.join(process.cwd(), "data", "grove-shared-storage.local.json")
const current = await pool.query(
  `SELECT storage_key, storage_value
   FROM grove_shared_storage
   WHERE storage_key = ANY($1::text[])`,
  [["grove-material-schedules", "grove-material-schedule-drafts"]]
)
const byKey = Object.fromEntries(current.rows.map((row) => [row.storage_key, row.storage_value]))
const schedules = patchSchedules(byKey["grove-material-schedules"])
const drafts = patchDrafts(byKey["grove-material-schedule-drafts"])

console.log(`DB Thursday saved before: ${schedules.before}`)
console.log(`DB Thursday draft before: ${drafts.before}`)

await pool.query(
  `INSERT INTO grove_shared_storage (storage_key, storage_value, updated_at)
   VALUES ($1, $2, NOW())
   ON CONFLICT (storage_key)
   DO UPDATE SET storage_value = EXCLUDED.storage_value, updated_at = NOW()`,
  ["grove-material-schedules", schedules.json]
)
await pool.query(
  `INSERT INTO grove_shared_storage (storage_key, storage_value, updated_at)
   VALUES ($1, $2, NOW())
   ON CONFLICT (storage_key)
   DO UPDATE SET storage_value = EXCLUDED.storage_value, updated_at = NOW()`,
  ["grove-material-schedule-drafts", drafts.json]
)

if (fs.existsSync(diskFile)) {
  const disk = JSON.parse(fs.readFileSync(diskFile, "utf8"))
  const diskSchedules = patchSchedules(disk["grove-material-schedules"])
  const diskDrafts = patchDrafts(disk["grove-material-schedule-drafts"])
  disk["grove-material-schedules"] = diskSchedules.json
  disk["grove-material-schedule-drafts"] = diskDrafts.json
  fs.writeFileSync(diskFile, JSON.stringify(disk))
  console.log(`Disk Thursday saved before: ${diskSchedules.before}`)
}

const check = await pool.query(
  `SELECT storage_value FROM grove_shared_storage WHERE storage_key = $1`,
  ["grove-material-schedules"]
)
const restored = JSON.parse(check.rows[0].storage_value)
console.log(`DB Thursday saved after: ${brief(restored[thuKey])}`)
await pool.end()

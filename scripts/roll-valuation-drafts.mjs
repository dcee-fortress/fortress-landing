import fs from "fs"
import path from "path"
import pg from "pg"

const projectId = "p-1789313935790"
const slotKey = (dayId) => `${projectId}::${dayId}::0700-0900::value-earned`
const sourceDayId = "2026-11-05"
const targetDayIds = ["2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10"]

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

function displayDate(dayId) {
  const [year, month, day] = dayId.split("-")
  return `${Number(day)}/${Number(month)}/${year}`
}

function carryRows(rows, dayId) {
  return rows.map((row, index) => ({
    ...row,
    id: `mat-roll-${dayId}-${index + 1}`,
    date: displayDate(dayId),
  }))
}

const pool = new pg.Pool({
  connectionString: connectionString(),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8000,
  query_timeout: 20000,
})

const result = await pool.query(
  `SELECT storage_value FROM grove_shared_storage WHERE storage_key = $1`,
  ["grove-material-schedule-drafts"]
)
const savedResult = await pool.query(
  `SELECT storage_value FROM grove_shared_storage WHERE storage_key = $1`,
  ["grove-material-schedules"]
)
const drafts = JSON.parse(result.rows[0].storage_value)
const saved = JSON.parse(savedResult.rows[0].storage_value)
const source = saved[slotKey(sourceDayId)]
if (!Array.isArray(source) || source.length !== 7 || String(source[0]?.production) !== "104.4") {
  throw new Error("Thursday saved valuations are not the 5 Nov page.")
}

for (const dayId of targetDayIds) {
  const key = slotKey(dayId)
  const meta = drafts[`${key}::meta`]
  if (meta?.edited === true) {
    console.log(`skip edited ${dayId}`)
    continue
  }
  if (Array.isArray(saved[key]) && saved[key].some((row) => String(row?.activityDescription || "").trim())) {
    console.log(`skip saved ${dayId}`)
    continue
  }
  drafts[key] = carryRows(source, dayId)
  drafts[`${key}::meta`] = { edited: false }
  console.log(`rolled ${dayId} ${drafts[key][0].activityDescription}:${drafts[key][0].production} date ${drafts[key][0].date}`)
}

await pool.query(
  `UPDATE grove_shared_storage
   SET storage_value = $2, updated_at = NOW()
   WHERE storage_key = $1`,
  ["grove-material-schedule-drafts", JSON.stringify(drafts)]
)

const localDisk = path.join(process.cwd(), "data", "grove-shared-storage.local.json")
if (fs.existsSync(localDisk)) fs.unlinkSync(localDisk)

const fixer = `<!doctype html>
<meta charset="utf-8">
<script>
const sourceDay = ${JSON.stringify(source)}
const targets = ${JSON.stringify(targetDayIds)}
function displayDate(dayId) {
  const [year, month, day] = dayId.split("-")
  return Number(day) + "/" + Number(month) + "/" + year
}
function carry(dayId) {
  return sourceDay.map((row, index) => ({ ...row, id: "mat-roll-" + dayId + "-" + (index + 1), date: displayDate(dayId) }))
}
function patch(raw, keyName) {
  const store = JSON.parse(raw || "{}")
  if (keyName === "grove-material-schedules") {
    store["p-1789313935790::2026-11-05::0700-0900::value-earned"] = sourceDay
  }
  if (keyName === "grove-material-schedule-drafts") {
    store["p-1789313935790::2026-11-05::0700-0900::value-earned"] = sourceDay
    store["p-1789313935790::2026-11-05::0700-0900::value-earned::meta"] = { edited: false }
    for (const dayId of targets) {
      const key = "p-1789313935790::" + dayId + "::0700-0900::value-earned"
      store[key] = carry(dayId)
      store[key + "::meta"] = { edited: false }
    }
  }
  return JSON.stringify(store)
}
for (const keyName of ["grove-material-schedules", "grove-material-schedule-drafts"]) {
  const cacheKey = "grove-cache:" + keyName
  const current = localStorage.getItem(cacheKey)
  if (current) localStorage.setItem(cacheKey, patch(current, keyName))
  const session = sessionStorage.getItem("grove-client-store-v1")
  if (session) {
    const snapshot = JSON.parse(session)
    if (typeof snapshot[keyName] === "string") {
      snapshot[keyName] = patch(snapshot[keyName], keyName)
      sessionStorage.setItem("grove-client-store-v1", JSON.stringify(snapshot))
    }
  }
}
location.replace("/project/p-1789313935790/dashboard/daily-value/2026-11-06/hourly/0700-0900/material-schedule/value-earned")
</script>
`
fs.writeFileSync(path.join(process.cwd(), "public", "thu-fix.html"), fixer)
await pool.end()
console.log("drafts updated")

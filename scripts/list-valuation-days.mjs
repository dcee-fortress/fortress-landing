import pg from "pg"

function connectionString() {
  const raw = [
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.DIRECT_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
  ].find((value) => value && /^postgres(ql)?:\/\//i.test(String(value).trim()))
  const url = new URL(String(raw).trim().replace(/^["']|["']$/g, ""))
  url.searchParams.delete("sslmode")
  return url.toString()
}

const pool = new pg.Pool({
  connectionString: connectionString(),
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8000,
})
const result = await pool.query(
  `SELECT storage_key, storage_value
   FROM grove_shared_storage
   WHERE storage_key = ANY($1::text[])`,
  [["grove-material-schedules", "grove-material-schedule-drafts"]]
)
const map = Object.fromEntries(result.rows.map((row) => [row.storage_key, JSON.parse(row.storage_value)]))
const projectId = "p-1789313935790"
const days = [
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
  "2026-11-07",
  "2026-11-08",
  "2026-11-09",
  "2026-11-10",
]
const saved = map["grove-material-schedules"] || {}
const drafts = map["grove-material-schedule-drafts"] || {}

function brief(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return "NONE"
  return `${rows.length} ${rows
    .slice(0, 2)
    .map((row) => `${row.activityDescription || ""}:${row.production || ""}`)
    .join(" | ")}`
}

for (const day of days) {
  const prefix = `${projectId}::${day}::`
  const slots = new Set()
  for (const key of [...Object.keys(saved), ...Object.keys(drafts)]) {
    if (!key.startsWith(prefix) || key.endsWith("::meta")) continue
    slots.add(key.slice(prefix.length).split("::")[0])
  }
  console.log(`DAY ${day}`)
  for (const slot of slots) {
    const key = `${prefix}${slot}::value-earned`
    console.log(`  ${slot} saved ${brief(saved[key])}`)
    console.log(`  ${slot} draft ${brief(drafts[key])} meta ${JSON.stringify(drafts[`${key}::meta`] || null)}`)
  }
}
await pool.end()

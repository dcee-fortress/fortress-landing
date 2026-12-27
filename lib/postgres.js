import pg from "pg"

let pool = null

function stripWrappingQuotes(value) {
  const raw = String(value ?? "").trim()
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    return raw.slice(1, -1)
  }
  return raw
}

function normalizeConnectionString(raw) {
  const value = stripWrappingQuotes(raw)
  if (!value || !/^postgres(ql)?:\/\//i.test(value)) return ""

  try {
    const url = new URL(value)
    // Newer pg treats sslmode=require as verify-full; we terminate TLS ourselves.
    url.searchParams.delete("sslmode")
    return url.toString()
  } catch {
    return value
  }
}

export function postgresAvailable() {
  return Boolean(connectionString())
}

/**
 * Prefer a direct/session Postgres URL for writes.
 * Pooler (6543 / pgbouncer) can auth or transaction-mode fail on Vercel.
 */
function connectionString() {
  const candidates = [
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.DIRECT_URL,
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
  ]

  for (const candidate of candidates) {
    const value = normalizeConnectionString(candidate)
    if (value) return value
  }

  return ""
}

function runsOnCloudflareWorkers() {
  return globalThis.navigator?.userAgent === "Cloudflare-Workers"
}

function postgresSsl() {
  // Workers verify the database certificate. Node hosts keep the current TLS setup.
  return runsOnCloudflareWorkers() ? true : { rejectUnauthorized: false }
}

let hyperdriveConnectionString = ""

async function workerConnection() {
  if (!hyperdriveConnectionString) {
    try {
      const { env } = await import("cloudflare:workers")
      hyperdriveConnectionString = String(env?.HYPERDRIVE?.connectionString || "")
    } catch {
      hyperdriveConnectionString = ""
    }
  }
  if (hyperdriveConnectionString) {
    // Hyperdrive already holds the TLS session to Postgres.
    return { connectionString: hyperdriveConnectionString, ssl: false }
  }
  return { connectionString: connectionString(), ssl: postgresSsl() }
}

export function getPostgresPool() {
  if (!postgresAvailable()) return null
  if (!pool) {
    pool = new pg.Pool({
      connectionString: connectionString(),
      ssl: postgresSsl(),
      max: 5,
      // The Supabase pooler can take longer than a few seconds to accept a connection.
      // A short timeout was rejecting saves, so entries stayed only on the device.
      connectionTimeoutMillis: 30_000,
      idleTimeoutMillis: 10_000,
      query_timeout: 30_000,
    })
  }
  return pool
}

let poolReset = null

function isTransientPostgresError(error) {
  const message = String(error?.message || error || "")
  const code = String(error?.code || "")
  return /timeout|ECONNRESET|ECONNREFUSED|Connection terminated|connection error|Client has encountered a connection error/i.test(
    message
  ) || code === "57014" || code === "57P01" || code === "ECONNRESET"
}

async function resetPostgresPool() {
  const failedPool = pool
  if (!failedPool || poolReset) return
  pool = null
  poolReset = failedPool
    .end()
    .catch(() => {})
    .finally(() => {
      if (poolReset) poolReset = null
    })
  await poolReset
}

async function queryWithFreshClient(text, params) {
  const worker = await workerConnection()
  const client = new pg.Client({
    connectionString: worker.connectionString,
    ssl: worker.ssl,
    connectionTimeoutMillis: 30_000,
    query_timeout: 30_000,
  })
  await client.connect()
  try {
    return await client.query(text, params)
  } finally {
    await client.end().catch(() => {})
  }
}

export async function query(text, params = []) {
  if (!postgresAvailable()) throw new Error("Postgres is not configured.")

  // Workers cannot reuse a TCP socket from an earlier request.
  if (runsOnCloudflareWorkers()) {
    try {
      return await queryWithFreshClient(text, params)
    } catch (error) {
      if (!isTransientPostgresError(error)) throw error
      return await queryWithFreshClient(text, params)
    }
  }

  const client = getPostgresPool()
  if (!client) throw new Error("Postgres is not configured.")
  try {
    return await client.query(text, params)
  } catch (error) {
    // Drop a bad pool after auth/network failure so the next request retries cleanly.
    // Only end it once. Ending it again makes every in-flight query fail immediately.
    await resetPostgresPool()
    if (!isTransientPostgresError(error)) throw error
    const retryClient = getPostgresPool()
    if (!retryClient) throw error
    return await retryClient.query(text, params)
  }
}

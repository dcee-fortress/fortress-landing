import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { promisify } from "node:util"
import { query, postgresAvailable } from "@/lib/postgres"
import { prepareAccountData } from "@/lib/fortressAccountShape"

const scryptAsync = promisify(scrypt)
const MAX_SESSIONS = 12

let tableReady = null

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase()
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex")
  const hash = (await scryptAsync(password, salt, 32)).toString("hex")
  return `${salt}:${hash}`
}

async function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || "").split(":")
  if (!salt || !hash) return false
  const next = await scryptAsync(password, salt, 32)
  const prev = Buffer.from(hash, "hex")
  if (next.length !== prev.length) return false
  return timingSafeEqual(next, prev)
}

function tokenHash(raw) {
  return createHash("sha256").update(String(raw)).digest("hex")
}

function newSessionToken() {
  const raw = randomBytes(32).toString("hex")
  return { raw, hash: tokenHash(raw) }
}

async function ensureAccountTable() {
  if (!postgresAvailable()) throw new Error("Postgres is not configured.")
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS fortress_ceo_accounts (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        session_tokens JSONB NOT NULL DEFAULT '[]'::jsonb,
        account_data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
    )
      .then(() => true)
      .catch((error) => {
        tableReady = null
        throw error
      })
  }
  await tableReady
}

function publicAccount(row) {
  const data = row?.account_data && typeof row.account_data === "object" ? row.account_data : {}
  const account = { ...data, id: row.id, email: row.email }
  delete account.password
  return account
}

async function rememberSession(id, sessions, hash) {
  const next = [...(Array.isArray(sessions) ? sessions : []), hash].slice(-MAX_SESSIONS)
  await query(
    `UPDATE fortress_ceo_accounts
     SET session_tokens = $2::jsonb, updated_at = updated_at
     WHERE id = $1`,
    [id, JSON.stringify(next)]
  )
  return next
}

export async function registerFortressAccount({ email, password, account }) {
  const normalized = normalizeEmail(email)
  const secret = String(password || "")
  if (!normalized || !secret.trim()) {
    return { ok: false, status: 400, error: "Enter your email and password." }
  }
  await ensureAccountTable()
  const existing = await query(`SELECT id FROM fortress_ceo_accounts WHERE email = $1`, [normalized])
  if (existing.rows.length) {
    return { ok: false, status: 409, error: "An account with that email already exists. Use Login." }
  }
  const id = String(account?.id || "").trim() || `account-${Date.now()}`
  const data = prepareAccountData({ ...account, id, email: normalized })
  const passwordHash = await hashPassword(secret)
  const session = newSessionToken()
  try {
    await query(
      `INSERT INTO fortress_ceo_accounts (id, email, password_hash, session_tokens, account_data, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, NOW())`,
      [id, normalized, passwordHash, JSON.stringify([session.hash]), JSON.stringify(data)]
    )
  } catch (error) {
    if (error?.code === "23505") {
      return { ok: false, status: 409, error: "An account with that email already exists. Use Login." }
    }
    throw error
  }
  return { ok: true, token: session.raw, account: { ...data, id, email: normalized } }
}

export async function loginFortressAccount({ email, password }) {
  const normalized = normalizeEmail(email)
  const secret = String(password || "")
  if (!normalized || !secret.trim()) {
    return { ok: false, status: 400, error: "Enter your email and password." }
  }
  await ensureAccountTable()
  const result = await query(
    `SELECT id, email, password_hash, session_tokens, account_data
     FROM fortress_ceo_accounts WHERE email = $1`,
    [normalized]
  )
  const row = result.rows[0]
  if (!row) return { ok: false, status: 404, code: "unknown", error: "That email or password does not match an account." }
  const matches = await verifyPassword(secret, row.password_hash)
  if (!matches) {
    return { ok: false, status: 401, code: "password", error: "That email or password does not match an account." }
  }
  const session = newSessionToken()
  await rememberSession(row.id, row.session_tokens, session.hash)
  return { ok: true, token: session.raw, account: publicAccount(row) }
}

async function accountForToken(rawToken) {
  const hash = tokenHash(rawToken)
  await ensureAccountTable()
  const result = await query(
    `SELECT id, email, session_tokens, account_data
     FROM fortress_ceo_accounts
     WHERE session_tokens ? $1`,
    [hash]
  )
  return result.rows[0] || null
}

export async function readFortressAccount(rawToken) {
  if (!rawToken) return { ok: false, status: 401, error: "Sign in again." }
  const row = await accountForToken(rawToken)
  if (!row) return { ok: false, status: 401, error: "Sign in again." }
  return { ok: true, account: publicAccount(row) }
}

export async function saveFortressAccount(rawToken, account) {
  if (!rawToken) return { ok: false, status: 401, error: "Sign in again." }
  const row = await accountForToken(rawToken)
  if (!row) return { ok: false, status: 401, error: "Sign in again." }
  const data = prepareAccountData({ ...account, id: row.id, email: row.email })
  await query(
    `UPDATE fortress_ceo_accounts
     SET account_data = $2::jsonb, updated_at = NOW()
     WHERE id = $1`,
    [row.id, JSON.stringify(data)]
  )
  return { ok: true, account: { ...data, id: row.id, email: row.email } }
}

export async function deleteFortressAccount(rawToken) {
  if (!rawToken) return { ok: false, status: 401, error: "Sign in again." }
  const row = await accountForToken(rawToken)
  if (!row) return { ok: false, status: 401, error: "Sign in again." }
  await query(`DELETE FROM fortress_ceo_accounts WHERE id = $1`, [row.id])
  return { ok: true }
}

import { createHash } from "node:crypto"
import { query, postgresAvailable } from "@/lib/postgres"

const MAX_BYTES = 50 * 1024 * 1024
const MAX_CHUNK = 1024 * 1024

let tableReady = null

async function ensureTables() {
  if (!postgresAvailable()) return false
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS fortress_drawing_files (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL DEFAULT '',
        mime TEXT NOT NULL DEFAULT 'application/pdf',
        size_bytes INTEGER NOT NULL DEFAULT 0,
        complete BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    )
      .then(() =>
        query(
          `CREATE TABLE IF NOT EXISTS fortress_drawing_chunks (
            file_id TEXT NOT NULL,
            offset_bytes INTEGER NOT NULL,
            bytes BYTEA NOT NULL,
            PRIMARY KEY (file_id, offset_bytes)
          )`,
        ),
      )
      .then(() => true)
      .catch((error) => {
        tableReady = null
        throw error
      })
  }
  await tableReady
  return true
}

function cleanName(name) {
  return String(name || "drawing").replace(/[\r\n]/g, " ").slice(0, 180)
}

export async function startDrawingFile({ name, size, mime }) {
  const bytes = Number(size)
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_BYTES) {
    return { ok: false }
  }
  if (!(await ensureTables())) return { ok: false }
  const id = globalThis.crypto?.randomUUID?.() || `draw-${Date.now()}`
  await query(
    `INSERT INTO fortress_drawing_files (id, file_name, mime, size_bytes)
     VALUES ($1, $2, $3, $4)`,
    [id, cleanName(name), String(mime || "application/pdf").slice(0, 80), bytes],
  )
  return { ok: true, id }
}

export async function appendDrawingChunk({ id, offset, bytes }) {
  if (!(await ensureTables())) return { ok: false }
  const fileId = String(id || "")
  const start = Number(offset)
  if (!fileId || !Number.isSafeInteger(start) || start < 0 || !Buffer.isBuffer(bytes) || bytes.length === 0) {
    return { ok: false }
  }
  if (bytes.length > MAX_CHUNK) return { ok: false }
  const found = await query(`SELECT size_bytes FROM fortress_drawing_files WHERE id = $1`, [fileId])
  const expected = Number(found.rows[0]?.size_bytes)
  if (!expected || start + bytes.length > expected) return { ok: false }
  await query(
    `INSERT INTO fortress_drawing_chunks (file_id, offset_bytes, bytes)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_id, offset_bytes) DO UPDATE SET bytes = EXCLUDED.bytes`,
    [fileId, start, bytes],
  )
  return { ok: true }
}

export async function finishDrawingFile({ id }) {
  if (!(await ensureTables())) return { ok: false }
  const fileId = String(id || "")
  if (!fileId) return { ok: false }
  const found = await query(
    `SELECT f.size_bytes, COALESCE(SUM(octet_length(c.bytes)), 0)::int AS received
     FROM fortress_drawing_files f
     LEFT JOIN fortress_drawing_chunks c ON c.file_id = f.id
     WHERE f.id = $1
     GROUP BY f.size_bytes`,
    [fileId],
  )
  const row = found.rows[0]
  if (!row || Number(row.received) !== Number(row.size_bytes)) return { ok: false }
  await query(`UPDATE fortress_drawing_files SET complete = TRUE WHERE id = $1`, [fileId])
  return { ok: true, id: fileId }
}

async function readDrawingBytes(id) {
  const chunks = await query(
    `SELECT bytes FROM fortress_drawing_chunks WHERE file_id = $1 ORDER BY offset_bytes`,
    [id],
  )
  return Buffer.concat(chunks.rows.map((row) => Buffer.from(row.bytes)))
}

/** Find a stored drawing whose SHA-256 matches the fingerprint the browser already holds. */
export async function findDrawingFile({ fingerprint, name }) {
  const wanted = String(fingerprint || "").toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(wanted)) return { ok: false }
  if (!(await ensureTables())) return { ok: false }
  const candidates = await query(
    `SELECT id, file_name, mime, size_bytes
     FROM fortress_drawing_files
     WHERE complete = TRUE AND file_name = $1
     ORDER BY created_at DESC
     LIMIT 6`,
    [cleanName(name)],
  )
  for (const row of candidates.rows) {
    const bytes = await readDrawingBytes(row.id)
    if (createHash("sha256").update(bytes).digest("hex") === wanted) {
      return { ok: true, id: row.id, name: row.file_name, mime: row.mime, size: Number(row.size_bytes) }
    }
  }
  return { ok: false }
}

export async function readDrawingChunk({ id, offset }) {
  const fileId = String(id || "")
  const start = Number(offset)
  if (!fileId || !Number.isSafeInteger(start) || start < 0) return null
  if (!(await ensureTables())) return null
  const found = await query(
    `SELECT c.bytes FROM fortress_drawing_chunks c
     JOIN fortress_drawing_files f ON f.id = c.file_id
     WHERE c.file_id = $1 AND c.offset_bytes = $2 AND f.complete = TRUE`,
    [fileId, start],
  )
  return found.rows[0] ? Buffer.from(found.rows[0].bytes) : null
}

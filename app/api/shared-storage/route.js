import {
  removeSharedValue,
  readSharedStorage,
  readSharedStorageRevision,
  replaceSharedStorage,
  writeSharedValue,
  writeSharedValues,
} from "@/lib/serverSharedStore"
import {
  parseStorageUpdatedAt,
  SHARED_STORAGE_KEYS,
  STORAGE_UPDATED_AT_KEY,
} from "@/lib/sharedStorageMerge"
import { readRequestJson } from "@/lib/safeJson"

function writtenKeysPayload(storage, updates) {
  const keys = {}
  for (const key of Object.keys(updates || {})) {
    if (typeof storage?.[key] === "string") keys[key] = storage[key]
  }
  if (typeof storage?.[STORAGE_UPDATED_AT_KEY] === "string") {
    keys[STORAGE_UPDATED_AT_KEY] = storage[STORAGE_UPDATED_AT_KEY]
  }
  const updatedAtMs = parseStorageUpdatedAt(storage?.[STORAGE_UPDATED_AT_KEY])
  return {
    ok: true,
    keys,
    updatedAt: updatedAtMs ? new Date(updatedAtMs).toISOString() : new Date().toISOString(),
  }
}

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

// Includes grove-cumulative-valuation so Chadcombe's sheet is stored with the other shared keys.
const allowedKeys = new Set(SHARED_STORAGE_KEYS)

export async function GET(request) {
  try {
    const check = new URL(request.url).searchParams.get("check")
    if (check === "1") {
      const updatedAt = await readSharedStorageRevision()
      return Response.json(
        { updatedAt },
        { headers: { "Cache-Control": "no-store" } }
      )
    }

    const storage = await readSharedStorage()
    return Response.json(storage, {
      headers: { "Cache-Control": "no-store" },
    })
  } catch {
    return Response.json(
      { error: "Shared storage is temporarily unavailable." },
      { status: 503 }
    )
  }
}

export async function POST(request) {
  try {
    const payload = await readRequestJson(request, {})
    if (payload?.keys && typeof payload.keys === "object" && !Array.isArray(payload.keys)) {
      const updates = {}
      for (const [key, value] of Object.entries(payload.keys)) {
        if (!allowedKeys.has(key) || typeof value !== "string") {
          return Response.json({ error: "Invalid shared storage payload." }, { status: 400 })
        }
        updates[key] = value
      }
      const storage = await writeSharedValues(updates, {
        replaceKeys: Array.isArray(payload.replaceKeys) ? payload.replaceKeys : [],
        allowEmptyBoq: payload.allowEmptyBoq === true,
      })
      // Return only the keys that were written. Sending the full project store
      // on every save froze page opens.
      return Response.json(writtenKeysPayload(storage, updates))
    }

    if (!allowedKeys.has(payload?.key) || typeof payload.value !== "string") {
      return Response.json({ error: "Invalid shared storage payload." }, { status: 400 })
    }

    const value = await writeSharedValue(payload.key, payload.value, {
      replace: payload.replace === true,
      allowEmptyBoq: payload.allowEmptyBoq === true,
    })
    const updatedAt = await readSharedStorageRevision()
    return Response.json({
      ok: true,
      value,
      updatedAt: updatedAt || new Date().toISOString(),
    })
  } catch {
    return Response.json(
      { error: "Could not update shared storage." },
      { status: 503 }
    )
  }
}

export async function PUT(request) {
  try {
    const payload = await readRequestJson(request, {})
    if (payload?.replace !== true || !payload.storage || typeof payload.storage !== "object") {
      return Response.json({ error: "Invalid shared storage replacement." }, { status: 400 })
    }

    const storage = await replaceSharedStorage(payload.storage, {
      forceEmpty: payload.forceEmpty === true,
    })
    return Response.json({ ok: true, storage })
  } catch {
    return Response.json(
      { error: "Could not replace shared storage." },
      { status: 503 }
    )
  }
}

export async function DELETE(request) {
  try {
    const payload = await readRequestJson(request, {})
    if (!allowedKeys.has(payload?.key)) {
      return Response.json({ error: "Invalid shared storage key." }, { status: 400 })
    }

    await removeSharedValue(payload.key)
    return Response.json({ ok: true })
  } catch {
    return Response.json({ error: "Could not clear shared storage." }, { status: 503 })
  }
}

import { readRequestJson } from "@/lib/safeJson"
import {
  deleteFortressAccount,
  loginFortressAccount,
  readFortressAccount,
  registerFortressAccount,
  saveFortressAccount,
} from "@/lib/fortressAccounts"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

function bearer(request) {
  const header = request.headers.get("authorization") || ""
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match ? match[1].trim() : ""
}

export async function GET(request) {
  try {
    const result = await readFortressAccount(bearer(request))
    if (!result.ok) {
      return Response.json({ ok: false, error: result.error }, { status: result.status || 401 })
    }
    return Response.json({ ok: true, account: result.account }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return Response.json({ ok: false, error: "Check connection." }, { status: 503 })
  }
}

export async function POST(request) {
  try {
    const body = await readRequestJson(request)
    const action = String(body?.action || "")
    if (action === "register") {
      const result = await registerFortressAccount({
        email: body.email,
        password: body.password,
        account: body.account,
      })
      return Response.json(
        result.ok
          ? { ok: true, token: result.token, account: result.account }
          : { ok: false, error: result.error },
        { status: result.ok ? 200 : result.status || 400, headers: { "Cache-Control": "no-store" } }
      )
    }
    if (action === "login") {
      const result = await loginFortressAccount({ email: body.email, password: body.password })
      return Response.json(
        result.ok
          ? { ok: true, token: result.token, account: result.account }
          : { ok: false, code: result.code || "", error: result.error },
        { status: result.ok ? 200 : result.status || 400, headers: { "Cache-Control": "no-store" } }
      )
    }
    if (action === "save") {
      const result = await saveFortressAccount(bearer(request), body.account)
      return Response.json(
        result.ok ? { ok: true, account: result.account } : { ok: false, error: result.error },
        { status: result.ok ? 200 : result.status || 400, headers: { "Cache-Control": "no-store" } }
      )
    }
    return Response.json({ ok: false, error: "Unknown account action." }, { status: 400 })
  } catch (error) {
    console.error("Fortress accounts request failed:", error?.message || error)
    return Response.json({ ok: false, error: "Check connection." }, { status: 503 })
  }
}

export async function DELETE(request) {
  try {
    const result = await deleteFortressAccount(bearer(request))
    return Response.json(
      { ok: Boolean(result.ok) },
      { status: result.ok ? 200 : result.status || 401, headers: { "Cache-Control": "no-store" } }
    )
  } catch {
    return Response.json({ ok: false, error: "Check connection." }, { status: 503 })
  }
}

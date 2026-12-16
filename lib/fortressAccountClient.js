import { storage } from "@/components/fortress/storage"
import { accountForSync } from "@/lib/fortressAccountShape"

const TOKEN_KEY = "fortress-account-tokens"

function readTokenMap() {
  try {
    const parsed = JSON.parse(storage.getItem(TOKEN_KEY) || "{}")
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

export function readAccountToken(accountId) {
  if (!accountId) return ""
  return String(readTokenMap()[accountId] || "")
}

export function rememberAccountToken(accountId, token) {
  if (!accountId || !token) return
  const next = { ...readTokenMap(), [accountId]: token }
  storage.setItem(TOKEN_KEY, JSON.stringify(next))
}

export function forgetAccountToken(accountId) {
  if (!accountId) return
  const next = { ...readTokenMap() }
  delete next[accountId]
  storage.setItem(TOKEN_KEY, JSON.stringify(next))
}

export const CHECK_CONNECTION = "Check connection."

function isConnectionFailure(status, error) {
  if (status === 502 || status === 503 || status === 504) return true
  const text = String(error || "").toLowerCase()
  return (
    text.includes("database") ||
    text.includes("postgres") ||
    text.includes("could not be reached") ||
    text.includes("network") ||
    text.includes("fetch failed")
  )
}

function shownError(data, fallback) {
  if (isConnectionFailure(data?.status, data?.error)) return CHECK_CONNECTION
  return data?.error || fallback
}

async function postAccount(body, token) {
  const headers = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch("/api/fortress-accounts", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  return { status: response.status, ...data }
}

export async function registerFortressAccount({ email, password, account }) {
  try {
    const data = await postAccount({
      action: "register",
      email,
      password,
      account: accountForSync(account),
    })
    if (data.ok && data.account && data.token) {
      return { ok: true, account: data.account, token: data.token }
    }
    if (data.status === 409) {
      return { ok: false, code: "exists", error: "An account with that email already exists. Use Login." }
    }
    return {
      ok: false,
      code: isConnectionFailure(data.status, data.error) ? "offline" : "failed",
      error: shownError(data, "Could not save this account. Try again."),
    }
  } catch {
    return { ok: false, code: "offline", error: CHECK_CONNECTION }
  }
}

export async function loginFortressAccount(email, password) {
  try {
    const data = await postAccount({ action: "login", email, password })
    if (data.ok && data.account && data.token) {
      return { ok: true, account: data.account, token: data.token }
    }
    if (data.status === 404 || data.code === "unknown") {
      return { ok: false, code: "unknown", error: "That email or password does not match an account." }
    }
    if (data.status === 401) {
      return { ok: false, code: "password", error: "That email or password does not match an account." }
    }
    return {
      ok: false,
      code: isConnectionFailure(data.status, data.error) ? "offline" : "failed",
      error: shownError(data, "Could not sign you in. Try again."),
    }
  } catch {
    return { ok: false, code: "offline", error: CHECK_CONNECTION }
  }
}

export async function fetchFortressAccount(token) {
  try {
    const response = await fetch("/api/fortress-accounts", {
      headers: { Authorization: `Bearer ${token}` },
    })
    const data = await response.json().catch(() => ({}))
    if (response.ok && data.account) return { ok: true, account: data.account }
    return { ok: false, status: response.status }
  } catch {
    return { ok: false, code: "offline" }
  }
}

export async function saveFortressAccount(account, token) {
  try {
    const data = await postAccount({ action: "save", account: accountForSync(account) }, token)
    if (data.ok) return { ok: true, account: data.account }
    return { ok: false, status: data.status }
  } catch {
    return { ok: false, code: "offline" }
  }
}

function websiteIds(account) {
  return new Set((account?.websites || []).map((site) => site?.id).filter(Boolean))
}

/** Put every account saved on this phone into the live store so another device can sign in. */
export async function publishSavedFortressAccounts(accounts) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ok: false, code: "offline" }
  }
  const list = Array.isArray(accounts) ? accounts : []
  for (const account of list) {
    const email = String(account?.email || "").trim()
    const password = String(account?.password || "")
    if (!email || !password.trim()) continue
    const login = await loginFortressAccount(email, password)
    if (login.code === "offline") return { ok: false, code: "offline" }
    if (login.code === "unknown") {
      const registered = await registerFortressAccount({ email, password, account })
      if (registered.code === "offline") return { ok: false, code: "offline" }
      if (registered.ok) rememberAccountToken(registered.account.id, registered.token)
      continue
    }
    if (!login.ok) continue
    const id = login.account.id || account.id
    rememberAccountToken(id, login.token)
    const cloudIds = websiteIds(login.account)
    const missing = (account.websites || []).filter((site) => !site?.id || !cloudIds.has(site.id))
    if (!missing.length) continue
    const websites = [...(login.account.websites || []), ...missing]
    await saveFortressAccount(
      {
        ...login.account,
        ...accountForSync(account),
        id,
        email: login.account.email || email,
        websites,
      },
      login.token
    )
  }
  return { ok: true }
}

export async function deleteFortressAccount(token) {
  try {
    const response = await fetch("/api/fortress-accounts", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })
    return { ok: response.ok }
  } catch {
    return { ok: false }
  }
}

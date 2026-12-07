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
      code: "failed",
      error: data.error || "The live database could not save this account. Try again.",
    }
  } catch {
    return {
      ok: false,
      code: "offline",
      error: "The live database could not be reached. Connect to the internet and try again.",
    }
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
    return { ok: false, code: "failed", error: data.error || "The live database could not sign you in. Try again." }
  } catch {
    return { ok: false, code: "offline", error: "The live database could not be reached." }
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

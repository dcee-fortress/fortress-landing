"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import {
  RESTRICTED_AREA_REMEMBER_KEY,
  isRestrictedAreaRemembered,
  unlockRestrictedArea,
  validateRestrictedAreaCredentials,
} from "@/lib/restrictedAreaAuth"
import {
  SAVED_LOGIN_AUTO_OPEN_LIMIT,
  getSavedLoginStatus,
  recordSavedLoginAutoOpen,
} from "@/lib/savedLoginLimit"

export default function RestrictedAreaGate({
  title = "Restricted area",
  description = "Enter the username and password to open this page. Without saving, you will be asked again next time.",
  children,
  validateCredentials = validateRestrictedAreaCredentials,
  unlock = unlockRestrictedArea,
  isRemembered = isRestrictedAreaRemembered,
  rememberKey = RESTRICTED_AREA_REMEMBER_KEY,
  tone = "default",
}) {
  const gold = tone === "gold"
  const hasHydrated = useHasHydrated()
  // null on SSR for hydration match; resolved before paint on the client.
  const [access, setAccess] = useState(null)
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState("")
  const countedRef = useRef(false)

  useLayoutEffect(() => {
    const remembered = Boolean(isRemembered())
    const renewalDue = !remembered && getSavedLoginStatus(rememberKey).renewalDue
    setAccess({ unlocked: remembered, auto: remembered, renewalDue })
    if (renewalDue) setRemember(true)
  }, [isRemembered, rememberKey])

  useEffect(() => {
    if (!hasHydrated) return
    const remembered = isRemembered()
    const renewalDue = !remembered && getSavedLoginStatus(rememberKey).renewalDue
    setAccess((current) => {
      if (current?.unlocked) return current
      return { unlocked: remembered, auto: remembered, renewalDue }
    })
    if (renewalDue) setRemember(true)
  }, [hasHydrated, isRemembered, rememberKey])

  useEffect(() => {
    if (!access?.auto || countedRef.current) return
    countedRef.current = true
    recordSavedLoginAutoOpen(rememberKey)
  }, [access, rememberKey])

  const ready = access !== null
  const unlocked = Boolean(access?.unlocked)
  const renewalDue = Boolean(access?.renewalDue)

  function handleSubmit(event) {
    event.preventDefault()
    if (!validateCredentials(username, password)) {
      setError("Incorrect username or password.")
      return
    }
    unlock({ remember })
    setError("")
    setAccess({ unlocked: true, auto: false, renewalDue: false })
  }

  const cardClass = `app-rise w-full max-w-md rounded-2xl px-6 py-8 ${
    gold ? "app-gold-lining" : "border border-zinc-200 bg-white shadow-sm"
  }`

  if (!ready) {
    // Tiny non-blocking placeholder — no full-page skeleton that freezes the shell.
    return (
      <div className="app-page-frame text-zinc-900" aria-busy="true" suppressHydrationWarning>
        <div className="app-content-shell py-8 text-center text-sm text-zinc-500">Opening…</div>
      </div>
    )
  }

  if (!unlocked) {
    return (
      <div className="app-page-frame text-zinc-900">
        <div className="app-content-shell flex min-h-[60vh] items-center justify-center">
          <div className={cardClass}>
            <header className="space-y-1">
              <p
                className={`text-sm font-medium uppercase tracking-wide ${
                  gold ? "text-amber-700" : "text-zinc-500"
                }`}
              >
                Login required
              </p>
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">{title}</h1>
              <p className="text-sm text-zinc-500">{description}</p>
              {renewalDue ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  Your saved login has opened this area automatically {SAVED_LOGIN_AUTO_OPEN_LIMIT} times.
                  Enter the username and password to renew it for another{" "}
                  {SAVED_LOGIN_AUTO_OPEN_LIMIT} automatic openings.
                </p>
              ) : null}
            </header>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label htmlFor="restricted-username" className="block text-sm font-medium text-zinc-700">
                  Username
                </label>
                <input
                  id="restricted-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value)
                    setError("")
                  }}
                  autoFocus
                  className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-500/20"
                />
              </div>

              <div>
                <label htmlFor="restricted-password" className="block text-sm font-medium text-zinc-700">
                  Password
                </label>
                <input
                  id="restricted-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value)
                    setError("")
                  }}
                  className="mt-1.5 w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-500 focus:ring-2 focus:ring-zinc-500/20"
                />
              </div>

              <label className="flex items-start gap-2 text-sm text-zinc-700">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-500/30"
                />
                <span>
                  Save username and password so this opens automatically for the next{" "}
                  {SAVED_LOGIN_AUTO_OPEN_LIMIT} visits
                </span>
              </label>

              {error ? <p className="text-sm text-red-600">{error}</p> : null}

              <button
                type="submit"
                className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800"
              >
                Unlock
              </button>
            </form>
          </div>
        </div>
      </div>
    )
  }

  return <div className="app-rise">{children}</div>
}

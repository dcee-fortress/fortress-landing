"use client"

import { useEffect } from "react"
import Link from "next/link"
import { appHomeForHost, isRodcroftHost } from "@/lib/hostApps"
import { hydrateGroveStoreFromSession } from "@/lib/groveClientStore"

/**
 * Last-resort shell. Opens only the app that belongs to this domain.
 */
export default function OfflinePage() {
  const rodcroft = typeof window !== "undefined" && isRodcroftHost(window.location.hostname)
  const brand = rodcroft ? "Rodcroft" : "Fortress"
  const home =
    typeof window !== "undefined" ? appHomeForHost(window.location.hostname) : "/"

  useEffect(() => {
    hydrateGroveStoreFromSession()
    const here = appHomeForHost(window.location.hostname)
    try {
      const firstOpen = window.sessionStorage.getItem("rodcroft-session-open") !== "1"
      const last = window.sessionStorage.getItem("rodcroft-last-path")
      if (!firstOpen && isRodcroftHost(window.location.hostname) && last && last.startsWith("/project/")) {
        window.location.replace(last)
        return
      }
    } catch {
      /* ignore */
    }
    if (window.location.pathname !== here) window.location.replace(here)
  }, [])

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-100 px-6 text-center">
      <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">{brand}</p>
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Opening {brand}…</h1>
      <p className="max-w-md text-sm text-zinc-600">
        {rodcroft
          ? "Loading the Rodcroft workspace saved on this device."
          : "Loading the Fortress platform saved on this device."}
      </p>
      <Link
        href={home}
        className="rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white"
      >
        Continue to {brand}
      </Link>
    </main>
  )
}

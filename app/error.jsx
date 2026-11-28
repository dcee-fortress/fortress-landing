"use client"

import { useEffect } from "react"
import Link from "next/link"
import { APP_BRAND } from "@/lib/appBrand"
import { RODCROFT_CHADCOMBE_PROJECT_ID } from "@/lib/projectList"
import { hydrateGroveStoreFromSession } from "@/lib/groveClientStore"

const HOME = `/project/${RODCROFT_CHADCOMBE_PROJECT_ID}`

/**
 * Never leave Rodcroft on a dead error screen — especially offline.
 * Recover into the last project shell; data still comes from localStorage.
 */
export default function Error({ reset }) {
  useEffect(() => {
    hydrateGroveStoreFromSession()
    const timer = window.setTimeout(() => {
      try {
        const last = window.sessionStorage.getItem("rodcroft-last-path")
        if (last && last.startsWith("/project/")) {
          window.location.replace(last)
          return
        }
      } catch {
        /* ignore */
      }
      if (typeof reset === "function") {
        try {
          reset()
          return
        } catch {
          /* fall through */
        }
      }
      window.location.replace(HOME)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [reset])

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-zinc-100 px-6 text-center">
      <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">{APP_BRAND}</p>
      <h1 className="text-xl font-semibold text-zinc-900">Opening your saved workspace…</h1>
      <p className="max-w-md text-sm text-zinc-600">
        Using the last data synced on this device. You can keep working offline; changes sync when
        you reconnect.
      </p>
      <Link href={HOME} className="rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white">
        Continue
      </Link>
    </main>
  )
}

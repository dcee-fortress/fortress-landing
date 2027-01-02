"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"

/**
 * Small top-right spinner while a Rodcroft page is opening.
 * Non-blocking: the open UI stays usable (WhatsApp-style).
 */
export default function RouteOpenLoadingIndicator() {
  const pathname = usePathname()
  const [fromPath, setFromPath] = useState("")
  const visible = Boolean(fromPath) && fromPath === pathname

  useEffect(() => {
    let hideTimer = 0

    const show = () => {
      setFromPath(window.location.pathname)
      window.clearTimeout(hideTimer)
      // Safety: never leave the spinner spinning forever.
      hideTimer = window.setTimeout(() => setFromPath(""), 45_000)
    }

    const onClick = (event) => {
      if (event.defaultPrevented) return
      if (event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null
      if (!anchor) return
      if (anchor.hasAttribute("download")) return
      if (anchor.target && anchor.target !== "_self") return

      let url
      try {
        url = new URL(anchor.href, window.location.origin)
      } catch {
        return
      }
      if (url.origin !== window.location.origin) return

      const next = `${url.pathname}${url.search}`
      const current = `${window.location.pathname}${window.location.search}`
      if (next === current) return
      show()
    }

    const onPending = () => show()
    const onReady = () => {
      window.clearTimeout(hideTimer)
      setFromPath("")
    }

    document.addEventListener("click", onClick, true)
    window.addEventListener("popstate", onPending)
    window.addEventListener("rodcroft-route-pending", onPending)
    window.addEventListener("rodcroft-route-ready", onReady)
    return () => {
      document.removeEventListener("click", onClick, true)
      window.removeEventListener("popstate", onPending)
      window.removeEventListener("rodcroft-route-pending", onPending)
      window.removeEventListener("rodcroft-route-ready", onReady)
      window.clearTimeout(hideTimer)
    }
  }, [])

  if (!visible) return null

  return (
    <span
      role="status"
      aria-live="polite"
      aria-label="Opening page"
      title="Opening…"
      className="app-loading-delayed pointer-events-none inline-flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <span className="block h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-zinc-900" />
      <span className="sr-only">Opening page…</span>
    </span>
  )
}

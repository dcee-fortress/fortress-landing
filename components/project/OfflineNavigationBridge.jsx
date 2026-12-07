"use client"

import { useEffect } from "react"
import { readOnline, shouldUseSavedPages } from "@/components/fortress/offline"
import { hydrateGroveStoreFromSession } from "@/lib/groveClientStore"

function isAppPath(pathname) {
  return (
    pathname.startsWith("/project/") ||
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/settings") ||
    pathname === "/" ||
    pathname.startsWith("/~offline")
  )
}

/**
 * Offline-only hard navigation fallback so cached HTML can open.
 * Online / installed PWA: leave Next soft navigation alone so the open UI
 * never blanks while the next page paints (WhatsApp-style).
 */
export default function OfflineNavigationBridge() {
  useEffect(() => {
    hydrateGroveStoreFromSession()

    const onClick = (event) => {
      if (event.defaultPrevented) return
      if (event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      // Soft nav keeps the shell interactive. A dead connection opens the saved page.
      if (!shouldUseSavedPages()) return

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
      if (!isAppPath(url.pathname)) return
      if (`${url.pathname}${url.search}` === `${window.location.pathname}${window.location.search}`) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      window.location.assign(`${url.pathname}${url.search}${url.hash}`)
    }

    const hardNavigate = (url) => {
      const raw = typeof url === "string" ? url : url && typeof url.href === "string" ? url.href : ""
      if (!shouldUseSavedPages() || !raw) return false
      let parsed
      try {
        parsed = new URL(raw, window.location.origin)
      } catch {
        return false
      }
      if (parsed.origin !== window.location.origin) return false
      if (!isAppPath(parsed.pathname)) return false
      const next = `${parsed.pathname}${parsed.search}`
      if (next === `${window.location.pathname}${window.location.search}`) return false
      window.location.assign(`${next}${parsed.hash}`)
      return true
    }

    const { pushState, replaceState } = window.history
    window.history.pushState = function patchedPushState(state, title, url) {
      if (hardNavigate(url)) return
      return pushState.call(window.history, state, title, url)
    }
    window.history.replaceState = function patchedReplaceState(state, title, url) {
      if (hardNavigate(url)) return
      return replaceState.call(window.history, state, title, url)
    }

    const onPop = () => {
      if (!readOnline()) window.location.reload()
    }

    document.addEventListener("click", onClick, true)
    window.addEventListener("popstate", onPop)
    return () => {
      document.removeEventListener("click", onClick, true)
      window.removeEventListener("popstate", onPop)
      window.history.pushState = pushState
      window.history.replaceState = replaceState
    }
  }, [])

  return null
}

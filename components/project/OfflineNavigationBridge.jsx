"use client"

import { useEffect } from "react"
import { preferCacheFirstNavigation } from "@/components/fortress/offline"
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
 * Offline, slow network, or installed Rodcroft app: force full document navigations
 * so the service worker can open cached HTML without waiting on RSC/network.
 */
export default function OfflineNavigationBridge() {
  useEffect(() => {
    hydrateGroveStoreFromSession()

    const onClick = (event) => {
      if (!preferCacheFirstNavigation()) return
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
      if (!isAppPath(url.pathname)) return
      if (`${url.pathname}${url.search}` === `${window.location.pathname}${window.location.search}`) {
        return
      }

      event.preventDefault()
      event.stopPropagation()
      window.location.assign(`${url.pathname}${url.search}${url.hash}`)
    }

    document.addEventListener("click", onClick, true)
    return () => document.removeEventListener("click", onClick, true)
  }, [])

  return null
}

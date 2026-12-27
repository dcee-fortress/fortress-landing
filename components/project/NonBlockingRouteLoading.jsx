"use client"

import { useEffect } from "react"

/**
 * Next.js route `loading.jsx` fallback.
 * Does not blank the page — only tips the top-right open spinner.
 */
export default function NonBlockingRouteLoading() {
  useEffect(() => {
    window.dispatchEvent(new Event("rodcroft-route-pending"))
    return () => {
      window.dispatchEvent(new Event("rodcroft-route-ready"))
    }
  }, [])

  return null
}

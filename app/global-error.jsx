"use client"

import { useEffect } from "react"
import { APP_BRAND } from "@/lib/appBrand"
import { RODCROFT_CHADCOMBE_PROJECT_ID } from "@/lib/projectList"

const HOME = `/project/${RODCROFT_CHADCOMBE_PROJECT_ID}`

export default function GlobalError({ reset }) {
  useEffect(() => {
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
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#f4f4f5" }}>
        <main
          style={{
            minHeight: "100dvh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "0.75rem",
            padding: "1.5rem",
            textAlign: "center",
          }}
        >
          <p style={{ margin: 0, fontSize: "0.875rem", color: "#71717a" }}>{APP_BRAND}</p>
          <h1 style={{ margin: 0, fontSize: "1.25rem", color: "#18181b" }}>
            Opening your saved workspace…
          </h1>
          <p style={{ margin: 0, maxWidth: "28rem", fontSize: "0.875rem", color: "#52525b" }}>
            Using the last data on this device. Offline edits stay local until you reconnect.
          </p>
          <a
            href={HOME}
            style={{
              marginTop: "0.5rem",
              borderRadius: "0.5rem",
              background: "#18181b",
              color: "#fff",
              padding: "0.65rem 1rem",
              textDecoration: "none",
              fontSize: "0.875rem",
              fontWeight: 600,
            }}
          >
            Continue
          </a>
        </main>
      </body>
    </html>
  )
}

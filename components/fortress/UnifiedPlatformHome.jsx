"use client"

import { useEffect } from "react"
import AppShell from "@/components/project/AppShell"
import GroveLanding from "@/components/project/GroveLanding"
import FortressApp from "@/components/fortress/App"
import { RODCROFT_CHADCOMBE_PROJECT_ID } from "@/components/fortress/fortressMetadata"

/** CEO platform: buy a website, open a fabrication app. Never the Rodcroft QS job. */
const FORTRESS_CEO_HOSTS = new Set([
  "fortress-zw.vercel.app",
  "www.fortress-zw.vercel.app",
  "fortress-zw.com",
  "www.fortress-zw.com",
  "fortress-zw.co.zw",
  "www.fortress-zw.co.zw",
])

/** Rodcroft construction app only. */
const RODCROFT_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "rodcroft-fortress.vercel.app",
  "rodcroft.fortress.vercel.app",
  "rodcroft.vercel.app",
])

export default function UnifiedPlatformHome({ initialHost = "", forceFortress = false }) {
  const host =
    typeof window !== "undefined"
      ? window.location.hostname.toLowerCase()
      : String(initialHost || "").toLowerCase().split(":")[0]

  const search =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
  const localTenant = search?.get("subdomain")?.toLowerCase() || ""
  const showFortress = forceFortress || search?.get("platform") === "fortress"
  const isFortressCeoHost = FORTRESS_CEO_HOSTS.has(host)
  const isRodcroftHost =
    !showFortress &&
    !isFortressCeoHost &&
    (RODCROFT_HOSTS.has(host) ||
      host === "rodcroft.localhost" ||
      localTenant === "rodcroft")
  const isLegacyRodcroftDirect =
    !showFortress &&
    typeof window !== "undefined" &&
    search?.get("mode") === "rodcroft-native"

  useEffect(() => {
    if (!isRodcroftHost && !isLegacyRodcroftDirect) return
    const projectPath = `/project/${RODCROFT_CHADCOMBE_PROJECT_ID}`
    if (window.location.pathname === projectPath) return
    window.location.replace(projectPath)
  }, [isRodcroftHost, isLegacyRodcroftDirect])

  if (isRodcroftHost || isLegacyRodcroftDirect) {
    return (
      <AppShell>
        <GroveLanding />
      </AppShell>
    )
  }

  return <FortressApp />
}

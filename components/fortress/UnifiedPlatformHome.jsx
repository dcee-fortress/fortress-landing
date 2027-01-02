"use client"

import { useEffect } from "react"
import AppShell from "@/components/project/AppShell"
import GroveLanding from "@/components/project/GroveLanding"
import FortressApp from "@/components/fortress/App"
import { RODCROFT_CHADCOMBE_PROJECT_ID } from "@/lib/projectList"
import { isFortressCeoHost, isRodcroftHost as hostIsRodcroft } from "@/lib/hostApps"

export default function UnifiedPlatformHome({ initialHost = "", forceFortress = false }) {
  const host =
    typeof window !== "undefined"
      ? window.location.hostname.toLowerCase()
      : String(initialHost || "").toLowerCase().split(":")[0]

  const search =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
  const localTenant = search?.get("subdomain")?.toLowerCase() || ""
  const showFortress = forceFortress || search?.get("platform") === "fortress"
  const fortressCeo = isFortressCeoHost(host)
  const isRodcroftHost =
    !showFortress &&
    !fortressCeo &&
    (hostIsRodcroft(host) ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "rodcroft.localhost" ||
      localTenant === "rodcroft")
  const isLegacyRodcroftDirect =
    !showFortress &&
    !fortressCeo &&
    typeof window !== "undefined" &&
    search?.get("mode") === "rodcroft-native"

  useEffect(() => {
    if (!isRodcroftHost && !isLegacyRodcroftDirect) return
    const projectPath = `/project/${RODCROFT_CHADCOMBE_PROJECT_ID}`
    if (window.location.pathname === projectPath) return
    window.location.replace(projectPath)
    try {
      window.sessionStorage.setItem("rodcroft-session-open", "1")
    } catch {
      /* the home page still opens */
    }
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

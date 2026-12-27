"use client"

import { useEffect } from "react"
import { isRodcroftHost, isRodcroftProjectPath } from "@/lib/hostApps"

/** The open address owns the tab name. Fortress never titles itself Rodcroft. */
export default function HostDocumentTitle() {
  useEffect(() => {
    const rodcroft =
      isRodcroftHost(window.location.hostname) || isRodcroftProjectPath(window.location.pathname)
    document.title = rodcroft ? "Rodcroft" : "Fortress"
  }, [])
  return null
}

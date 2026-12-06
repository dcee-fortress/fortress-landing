"use client"

import { useEffect } from "react"
import { isRodcroftHost } from "@/lib/hostApps"

/** The open address owns the tab name. Fortress never titles itself Rodcroft. */
export default function HostDocumentTitle() {
  useEffect(() => {
    document.title = isRodcroftHost(window.location.hostname) ? "Rodcroft" : "Fortress"
  }, [])
  return null
}

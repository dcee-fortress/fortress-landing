"use client"

import { useRef } from "react"
import { notFound } from "next/navigation"
import { useProjects } from "@/components/project/ProjectsProvider"
import PageLoadingShell from "@/components/project/PageLoadingShell"

export default function ProjectPageClientShell({ projectId, className = "", children }) {
  const { getProject, syncReady } = useProjects()
  const project = getProject(projectId)
  const lastProjectRef = useRef(null)

  if (project && !project.routePlaceholder) {
    lastProjectRef.current = project
  }

  const shown = project && !project.routePlaceholder ? project : lastProjectRef.current

  if (!shown) {
    // First paint with no local cache yet — keep waiting briefly without remount loops.
    if (!syncReady) {
      return <PageLoadingShell className={className} />
    }
    notFound()
  }

  return children(shown)
}

"use client"

import MaterialAnalysisView from "@/components/project/MaterialAnalysisView"
import ProjectPageClientShell from "@/components/project/ProjectPageClientShell"
import SiteControlNav from "@/components/project/SiteControlNav"

export default function CeoMaterialsOverviewPageClient({ projectId }) {
  return (
    <ProjectPageClientShell projectId={projectId}>
      {(project) => (
        <div className="app-page-frame text-zinc-900">
          <div className="app-content-shell space-y-6">
            <header className="space-y-2">
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
                Site control
              </p>
              <h1
                suppressHydrationWarning
                className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
              >
                {project.name || "Project"}
              </h1>
              <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
                Material description, cost planned, cost spent, and cost remaining for the project, or
                open Daily for one day.
              </p>
            </header>

            <SiteControlNav projectId={projectId} active="materials" />

            <MaterialAnalysisView
              projectId={projectId}
              projectName={project.name}
              hideHeader
            />
          </div>
        </div>
      )}
    </ProjectPageClientShell>
  )
}

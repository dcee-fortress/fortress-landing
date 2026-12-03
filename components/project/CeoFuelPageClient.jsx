"use client"

import GoodsReceivedRollupView from "@/components/project/GoodsReceivedRollupView"
import ProjectPageClientShell from "@/components/project/ProjectPageClientShell"
import SiteControlNav from "@/components/project/SiteControlNav"

export default function CeoFuelPageClient({ projectId }) {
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
                Fuel name, unit, quantity of fuel consumed, and total cost for the whole project.
                Fuel names are Blend, Petrol, and Diesel.
              </p>
            </header>

            <SiteControlNav projectId={projectId} active="fuel" />

            <GoodsReceivedRollupView
              projectId={projectId}
              projectName={project.name}
              title="Fuel consumed"
              description="Project to date fuel consumed from every daily fuel consumed file."
              mode="project-to-date"
              hideHeader
              hideBulkFuelCard
            />
          </div>
        </div>
      )}
    </ProjectPageClientShell>
  )
}

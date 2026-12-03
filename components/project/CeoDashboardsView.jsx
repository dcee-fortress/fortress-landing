"use client"

import Icon from "@/components/icon/icon"
import Link from "next/link"
import QsOverviewDashboardView from "@/components/project/QsOverviewDashboardView"
import SiteControlNav from "@/components/project/SiteControlNav"
import { getProjectHomeHref } from "@/lib/projectRoutes"

export default function CeoDashboardsView({ projectId, projectName }) {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getProjectHomeHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to project home
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Site control</p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
          Project to date valuations from daily entries. Bill rate and allowable rate come from Rate
          build-up. Margin % is (bill cost − actual cost) / bill cost × 100. Margin and margin % at
          15% and below are red. Above 15% is green.
        </p>
      </header>

      <SiteControlNav projectId={projectId} active="valuations" />

      <QsOverviewDashboardView
        projectId={projectId}
        projectName={projectName}
        period="project-to-date"
        periodLabel="Project to date"
        marginOnly
      />
    </div>
  )
}

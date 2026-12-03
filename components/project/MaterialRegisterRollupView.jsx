"use client"

import { useMemo } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import MaterialRegisterTable from "@/components/project/MaterialRegisterTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { useProjects } from "@/components/project/ProjectsProvider"
import { groupSavedDayIds } from "@/lib/materialPeriodGroups"
import { getMaterialRegister } from "@/lib/materialRegister"
import { getMaterialRegisterHref } from "@/lib/projectRoutes"

const MODE_LABEL = {
  "project-to-date": "Project to date",
  monthly: "Monthly",
  weekly: "Weekly",
}

export default function MaterialRegisterRollupView({
  projectId,
  projectName,
  kind,
  mode = "project-to-date",
}) {
  const register = getMaterialRegister(kind)
  const hasHydrated = useHasHydrated()
  const { version } = useProjects()
  void version
  const periodLabel = MODE_LABEL[mode] || MODE_LABEL["project-to-date"]

  const periods = useMemo(() => {
    if (!hasHydrated) return []
    const groups = groupSavedDayIds(projectId, register.getDayIds(projectId), mode)
    return groups
      .map((group) => ({
        ...group,
        lines: register.getDashboardLinesForDayIds(projectId, group.dayIds),
      }))
      .filter((group) => group.lines.length > 0)
  }, [hasHydrated, mode, projectId, register, version])

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getMaterialRegisterHref(projectId, kind)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to {register.title}
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          {periodLabel} {register.noun}
        </p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-2xl text-sm text-zinc-500 sm:text-base">{register.rollupNote}</p>
      </header>

      {!hasHydrated ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <p className="px-6 py-8 text-sm text-zinc-500">Loading…</p>
        </section>
      ) : periods.length === 0 ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <p className="px-6 py-8 text-sm text-zinc-500">
            No {register.noun} in {periodLabel.toLowerCase()} yet. Add entries on{" "}
            {register.dailyTitle.toLowerCase()}.
          </p>
        </section>
      ) : (
        periods.map((period) => (
          <section
            key={period.id}
            className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
              <h2 className="text-base font-semibold text-zinc-900">{period.label}</h2>
              <TableExportButtons
                columns={register.dashboardColumns}
                rows={period.lines}
                title={`${period.label} ${register.noun}`}
                projectName={projectName}
                filename={`${period.id}-${register.noun}`}
              />
            </div>
            <MaterialRegisterTable
              columns={register.dashboardColumns}
              lines={period.lines}
              emptyMessage={`No ${register.noun} in this period yet.`}
            />
          </section>
        ))
      )}
    </div>
  )
}

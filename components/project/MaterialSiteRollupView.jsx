"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import MaterialRegisterTable from "@/components/project/MaterialRegisterTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useProjects } from "@/components/project/ProjectsProvider"
import { groupSavedDayIds } from "@/lib/materialPeriodGroups"
import { getMaterialSiteDataDayIds, getMaterialSiteProjectLines } from "@/lib/materialSiteStock"
import { getMaterialSiteHref } from "@/lib/projectRoutes"

const COLUMNS = [
  { key: "description", label: "Description", align: "left", kind: "text" },
  { key: "broughtOnSite", label: "Material on site", align: "right", kind: "number", total: false },
  { key: "materialUsed", label: "Material used", align: "right", kind: "number", total: false },
  { key: "materialLeft", label: "Material left on site", align: "right", kind: "number", total: false },
]

const MODE_LABEL = {
  "project-to-date": "Project to date",
  monthly: "Monthly",
  weekly: "Weekly",
}

export default function MaterialSiteRollupView({
  projectId,
  projectName,
  mode = "project-to-date",
}) {
  const { version } = useProjects()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(true)
  }, [])
  const periodLabel = MODE_LABEL[mode] || MODE_LABEL["project-to-date"]

  const periods = useMemo(() => {
    if (!ready) return []
    const groups = groupSavedDayIds(projectId, getMaterialSiteDataDayIds(projectId), mode)
    return groups
      .map((group) => ({
        ...group,
        lines: getMaterialSiteProjectLines(projectId, group.dayIds),
      }))
      .filter((group) => group.lines.length > 0)
  }, [mode, projectId, ready, version])

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getMaterialSiteHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to Material on site
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">{periodLabel}</p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
          Material used is the total from the valuations entered in this period. Material left is
          what remains on site after that use. Similar descriptions share one line.
        </p>
      </header>

      {!ready ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <p className="px-6 py-8 text-sm text-zinc-500">Loading…</p>
        </section>
      ) : periods.length === 0 ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <p className="px-6 py-8 text-sm text-zinc-500">No material on site yet.</p>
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
                columns={COLUMNS}
                rows={period.lines}
                title={`${period.label} material on site`}
                projectName={projectName}
                filename={`${period.id}-material-on-site`}
                showTotal={false}
              />
            </div>
            <MaterialRegisterTable
              columns={COLUMNS}
              lines={period.lines}
              emptyMessage="No material on site yet."
            />
          </section>
        ))
      )}
    </div>
  )
}

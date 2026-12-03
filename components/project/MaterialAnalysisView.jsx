"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import MaterialRegisterTable from "@/components/project/MaterialRegisterTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useProjects } from "@/components/project/ProjectsProvider"
import { formatDayLabelFromId } from "@/lib/progressReportGenerator"
import {
  getMaterialAnalysisDayIds,
  getMaterialAnalysisRows,
  MATERIAL_ANALYSIS_COLUMNS,
} from "@/lib/materialSiteStock"
import { getSiteMaterialScheduleHref } from "@/lib/projectRoutes"

const PERIODS = [
  { key: "project-to-date", label: "Project to date" },
  { key: "daily", label: "Daily" },
]

function AnalysisTable({ projectId, projectName, title, dayIds, filename }) {
  const lines = getMaterialAnalysisRows(projectId, dayIds)
  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold text-zinc-900">{title}</h2>
        <TableExportButtons
          columns={MATERIAL_ANALYSIS_COLUMNS}
          rows={lines}
          title={title}
          projectName={projectName}
          filename={filename}
          showTotal={false}
        />
      </div>
      <MaterialRegisterTable
        columns={MATERIAL_ANALYSIS_COLUMNS}
        lines={lines}
        showTotal={false}
        showEmptyHeader
        emptyMessage="No material planned or material received yet."
      />
    </section>
  )
}

export default function MaterialAnalysisView({ projectId, projectName, hideHeader = false }) {
  const { version } = useProjects()
  const [ready, setReady] = useState(false)
  const [period, setPeriod] = useState("project-to-date")
  const [dayId, setDayId] = useState("")
  void version

  useEffect(() => {
    setReady(true)
  }, [])

  const dayIds = ready ? getMaterialAnalysisDayIds(projectId) : []

  return (
    <div className="space-y-6">
      {hideHeader ? null : (
        <header className="space-y-2">
          <Link
            href={getSiteMaterialScheduleHref(projectId)}
            className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
          >
            <Icon name="arrow-left" size={16} />
            Back to Material schedule
          </Link>
          <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Material analysis</p>
          <h1
            suppressHydrationWarning
            className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
          >
            {projectName || "Project"}
          </h1>
        </header>
      )}

      <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
        Cost planned is the total cost on material planned. Cost spent is the material received
        cost. Cost remaining is cost planned minus cost spent.
      </p>

      <div className="no-print flex flex-wrap gap-2" role="tablist" aria-label="Material analysis period">
        {PERIODS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={period === item.key}
            onClick={() => {
              setPeriod(item.key)
              setDayId("")
            }}
            className={
              period === item.key
                ? "rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white"
                : "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      {!ready ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : period === "daily" && dayId ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setDayId("")}
            className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
          >
            <Icon name="arrow-left" size={16} />
            Back to daily files
          </button>
          <AnalysisTable
            projectId={projectId}
            projectName={projectName}
            title={formatDayLabelFromId(dayId) || dayId}
            dayIds={[dayId]}
            filename={`material-analysis-${dayId}`}
          />
        </div>
      ) : period === "daily" ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <div className="border-b border-zinc-200 px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold text-zinc-900">Daily material analysis</h2>
            <p className="text-sm text-zinc-500">
              Open a day to see cost planned, cost spent, and cost remaining.
            </p>
          </div>
          {dayIds.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-500">
              No daily material planned or material received files yet.
            </p>
          ) : (
            <ul>
              {dayIds.map((id) => (
                <li key={id} className="border-b border-zinc-100 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => setDayId(id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-zinc-50 sm:px-5"
                  >
                    <span className="font-medium text-zinc-900">{formatDayLabelFromId(id) || id}</span>
                    <Icon name="chevron-right" size={18} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <AnalysisTable
          projectId={projectId}
          projectName={projectName}
          title="Project to date"
          filename="material-analysis-project-to-date"
        />
      )}
    </div>
  )
}

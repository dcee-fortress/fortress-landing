"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import ProjectPageClientShell from "@/components/project/ProjectPageClientShell"
import SiteControlNav from "@/components/project/SiteControlNav"
import ValuationCostCards from "@/components/project/ValuationCostCards"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { withRateBuildUpLookupCache } from "@/lib/actualCostAnalysis"
import {
  getCeoWeeklyValuationHref,
  getCeoWeeklyValuationsHref,
  getProjectHomeHref,
} from "@/lib/projectRoutes"
import {
  marginToneClassFromPercent,
  qsOverviewColumnsForMode,
  qsOverviewTotalsLead,
  summarizeQsOverviewRows,
} from "@/lib/qsOverview"
import {
  createWeeklyValuationContext,
  getWeeklyValuationFile,
  getWeeklyValuationFiles,
  getWeeklyValuationRows,
  weeklyCellText,
  weeklyColumnLabel,
} from "@/lib/weeklyValuations"

const TOTAL_KEYS = new Set([
  "production",
  "allowableCost",
  "billCost",
  "directCost",
  "actualCost",
  "margin",
  "marginPercent",
])

/** Re-reads valuations and rate build-up whenever either changes. */
function useValuationRevision() {
  const { version } = useProjectData()
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let timer = 0
    const bump = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setRevision((current) => current + 1), 80)
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") bump()
    }
    window.addEventListener("rodcroft-valuations-change", bump)
    window.addEventListener("rodcroft-rate-build-up-mode", bump)
    window.addEventListener("pageshow", bump)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("rodcroft-valuations-change", bump)
      window.removeEventListener("rodcroft-rate-build-up-mode", bump)
      window.removeEventListener("pageshow", bump)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  return `${version}:${revision}`
}

function isMarginColumn(key) {
  return key === "margin" || key === "marginPercent"
}

function WeeklyFilesList({ projectId, weeks, ready }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold tracking-tight text-zinc-900">Weekly valuations</h2>
      <ul className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
        {weeks.length === 0 ? (
          <li className="px-6 py-10 text-center text-sm text-zinc-500">
            {ready ? "No weekly files yet." : "Loading weekly files…"}
          </li>
        ) : (
          weeks.map((week) => (
            <li key={week.id}>
              <Link
                href={getCeoWeeklyValuationHref(projectId, week.id)}
                prefetch={false}
                className="flex items-center justify-between gap-4 px-5 py-4 transition hover:bg-zinc-50"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold text-zinc-900">
                    <span className="truncate">{week.label}</span>
                    {week.inProgress ? (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
                        In progress
                      </span>
                    ) : null}
                  </p>
                  <p className="text-sm text-zinc-500">
                    {week.count
                      ? `${week.count} ${week.count === 1 ? "activity" : "activities"} · Actual cost ${weeklyCellText("actualCost", week.totals.actualCost)}`
                      : "No valuations entries yet"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {week.count ? (
                    <span
                      className={`hidden rounded-md px-2 py-1 text-sm tabular-nums sm:inline ${marginToneClassFromPercent(week.totals.marginPercent)}`}
                    >
                      Margin {weeklyCellText("margin", week.totals.margin)}
                    </span>
                  ) : null}
                  <Icon name="chevron-right" size={18} className="text-zinc-400" />
                </div>
              </Link>
            </li>
          ))
        )}
      </ul>
    </section>
  )
}

function WeeklyMarginTable({ week, columns, rows, totals, contractMode, ready }) {
  const totalsLead = qsOverviewTotalsLead(columns)

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-900">
          {week ? `Weekly margin table · ${week.label}` : "Weekly margin table"}
        </h2>
        <p className="text-sm text-zinc-500">
          Production and actual cost add up from this week&apos;s daily valuations.{" "}
          {contractMode === "sub" ? "Bill, allowable, and direct costs are" : "Bill and direct costs are"} the
          rate build-up rate × production.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="max-h-[calc(100dvh-var(--app-header-height)-1rem)] overflow-auto overscroll-contain">
          <table className="w-full min-w-[1200px] border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-30">
              <tr className="bg-amber-50 text-zinc-900">
                <th
                  colSpan={columns.length}
                  className="border border-amber-200 bg-amber-50 px-3 py-2 text-left text-sm font-semibold"
                >
                  {contractMode === "sub" ? "Subcontractor mode" : "Main contractor mode"}
                </th>
              </tr>
              <tr className="bg-zinc-900 text-white">
                {columns.map((column) => (
                  <th
                    key={column.key}
                    className={`border border-zinc-700 bg-zinc-900 px-3 py-3 font-semibold text-white ${
                      column.align === "left" ? "text-left" : "text-right"
                    } ${column.key === "activityDescription" ? "min-w-[16rem]" : ""}`}
                  >
                    {weeklyColumnLabel(column, contractMode)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="border border-zinc-200 px-4 py-10 text-center text-zinc-500"
                  >
                    {!ready
                      ? "Loading weekly margin table…"
                      : week
                        ? "No valuations entries for this week yet."
                        : "This week could not be found."}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id}>
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={`border border-zinc-200 px-3 py-3 ${
                          column.align === "right" ? "whitespace-nowrap text-right tabular-nums" : "text-left"
                        } ${
                          column.key === "activityDescription" ? "max-w-[28rem] break-words" : ""
                        } ${
                          column.key === "billNo" || column.key === "unit" ? "whitespace-nowrap" : ""
                        } ${
                          column.key === "actualRate" && row.actualRate === "N/A"
                            ? "font-semibold text-red-600"
                            : isMarginColumn(column.key)
                              ? marginToneClassFromPercent(row.marginPercent)
                              : "text-zinc-900"
                        }`}
                      >
                        {weeklyCellText(column.key, row[column.key])}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 ? (
              <tfoot>
                <tr className="bg-zinc-50 font-semibold">
                  {columns.map((column, index) => {
                    if (index === 0) {
                      return (
                        <td key={column.key} colSpan={totalsLead} className="border border-zinc-200 px-3 py-3">
                          Totals
                        </td>
                      )
                    }
                    if (index < totalsLead) return null
                    return (
                      <td
                        key={column.key}
                        className={`whitespace-nowrap border border-zinc-200 px-3 py-3 text-right tabular-nums ${
                          isMarginColumn(column.key) ? marginToneClassFromPercent(totals.marginPercent) : ""
                        }`}
                      >
                        {TOTAL_KEYS.has(column.key) ? weeklyCellText(column.key, totals[column.key]) : ""}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </div>
    </section>
  )
}

function WeeklyValuationsView({ projectId, projectName, weekId }) {
  const revision = useValuationRevision()
  const ready = useHasHydrated()

  const data = useMemo(() => {
    void revision
    if (!ready) return null
    return withRateBuildUpLookupCache(() => {
      const context = createWeeklyValuationContext(projectId)
      const contractMode = context.mode
      if (weekId) {
        const week = getWeeklyValuationFile(projectId, weekId)
        const rows = week ? getWeeklyValuationRows(projectId, weekId, context) : []
        return { contractMode, week, rows, totals: summarizeQsOverviewRows(rows, contractMode) }
      }
      const allRows = []
      const weeks = getWeeklyValuationFiles(projectId).map((file) => {
        const rows = getWeeklyValuationRows(projectId, file.id, context)
        allRows.push(...rows)
        return { ...file, count: rows.length, totals: summarizeQsOverviewRows(rows, contractMode) }
      })
      return { contractMode, weeks, totals: summarizeQsOverviewRows(allRows, contractMode) }
    })
  }, [projectId, weekId, ready, revision])

  const contractMode = data?.contractMode ?? "main"
  const columns = useMemo(
    () =>
      qsOverviewColumnsForMode(contractMode, { billNumber: true, directCost: true }).filter(
        (column) => column.key !== "date"
      ),
    [contractMode]
  )

  const exportPdf = async (mode) => {
    if (!data) return
    const pdf = await import("@/lib/weeklyValuationsPdf")
    if (weekId) {
      if (!data.week) throw new Error("This week could not be found.")
      await pdf.exportWeeklyValuationPdf({
        projectName,
        week: data.week,
        columns,
        rows: data.rows,
        totals: data.totals,
        contractMode,
        mode,
      })
      return
    }
    await pdf.exportWeeklyValuationListPdf({ projectName, weeks: data.weeks, contractMode, mode })
  }

  return (
    <div className="app-page-frame text-zinc-900">
      <div className="app-content-shell space-y-6 bg-white">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-2">
            <Link
              href={weekId ? getCeoWeeklyValuationsHref(projectId) : getProjectHomeHref(projectId)}
              prefetch={false}
              className="no-print inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
            >
              <Icon name="arrow-left" size={16} />
              {weekId ? "Back to weekly valuations" : "Back to project home"}
            </Link>
            <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Site control</p>
            <h1
              suppressHydrationWarning
              className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
            >
              {projectName || "Project"}
            </h1>
          </div>
          <ExportPdfButton
            disabled={!data}
            onClick={() => exportPdf("download")}
            onShareWhatsApp={() => exportPdf("whatsapp")}
          />
        </header>
        <SiteControlNav projectId={projectId} active="weekly" />
        {weekId ? (
          <div className="space-y-8">
            {data?.week ? <ValuationCostCards totals={data.totals} /> : null}
            <WeeklyMarginTable
              week={data?.week ?? null}
              columns={columns}
              rows={data?.rows ?? []}
              totals={data?.totals ?? {}}
              contractMode={contractMode}
              ready={ready}
            />
          </div>
        ) : (
          <div className="space-y-8">
            {data ? (
              <div className="space-y-2">
                <p className="text-sm text-zinc-500">All weekly valuations</p>
                <ValuationCostCards totals={data.totals} />
              </div>
            ) : null}
            <WeeklyFilesList projectId={projectId} weeks={data?.weeks ?? []} ready={ready} />
          </div>
        )}
      </div>
    </div>
  )
}

export default function WeeklyValuationsPageClient({ projectId, weekId = "" }) {
  return (
    <ProjectPageClientShell projectId={projectId}>
      {(project) => (
        <WeeklyValuationsView projectId={projectId} projectName={project.name} weekId={weekId} />
      )}
    </ProjectPageClientShell>
  )
}

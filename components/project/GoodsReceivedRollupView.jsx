"use client"

import { useMemo } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import AcquiredGoodsBalanceHeading from "@/components/project/AcquiredGoodsBalanceHeading"
import GoodsReceivedDashboardTable, {
  GOODS_RECEIVED_DASHBOARD_COLUMNS,
} from "@/components/project/GoodsReceivedDashboardTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { useProjects } from "@/components/project/ProjectsProvider"
import { getGoodsAcquiredTotalsForDayIds } from "@/lib/goodsAcquired"
import {
  getGoodsReceivedDashboardLinesForDayIds,
  getGoodsReceivedDayIds,
  getGoodsReceivedDayIdsInMonth,
  getGoodsReceivedDayIdsInWeek,
} from "@/lib/goodsReceived"
import { getMonthlyFiles, getWeeklyFiles } from "@/lib/projectFiles"
import { getGoodsReceivedHref } from "@/lib/projectRoutes"

export default function GoodsReceivedRollupView({
  projectId,
  projectName,
  title,
  description,
  mode,
  hideHeader = false,
  hideBulkFuelCard = false,
}) {
  const hasHydrated = useHasHydrated()
  const { version } = useProjects()
  void version

  const periods = useMemo(() => {
    if (!hasHydrated) return []

    if (mode === "project-to-date") {
      const dayIds = getGoodsReceivedDayIds(projectId)
      return [
        {
          id: "project-to-date",
          label: "Project to date",
          dayIds,
          lines: getGoodsReceivedDashboardLinesForDayIds(projectId, dayIds, {
            combineSimilar: true,
          }),
          acquiredTotals: getGoodsAcquiredTotalsForDayIds(projectId, dayIds),
        },
      ]
    }

    const files = mode === "weekly" ? getWeeklyFiles(projectId) : getMonthlyFiles(projectId)

    return files
      .map((file) => {
        const dayIds =
          mode === "weekly"
            ? getGoodsReceivedDayIdsInWeek(projectId, file.id)
            : getGoodsReceivedDayIdsInMonth(projectId, file.id)
        return {
          id: file.id,
          label: file.label,
          dayIds,
          lines: getGoodsReceivedDashboardLinesForDayIds(projectId, dayIds),
          acquiredTotals: getGoodsAcquiredTotalsForDayIds(projectId, dayIds),
        }
      })
      .filter((period) => period.lines.length > 0 || period.dayIds.length > 0)
  }, [hasHydrated, mode, projectId, version])

  const visiblePeriods =
    periods.length > 0 ? periods.filter((period) => period.lines.length > 0) : []

  return (
    <div className="space-y-6">
      {hideHeader ? null : (
      <header className="space-y-2">
        <Link
          href={getGoodsReceivedHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to Fuel consumed
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">{title}</p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-2xl text-sm text-zinc-500 sm:text-base">{description}</p>
      </header>
      )}

      {!hasHydrated ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : visiblePeriods.length === 0 ? (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
            <h2 className="text-base font-semibold text-zinc-900">Fuel consumed table</h2>
            <TableExportButtons
              columns={GOODS_RECEIVED_DASHBOARD_COLUMNS}
              rows={[]}
              title={title || "Fuel consumed"}
              projectName={projectName}
              filename={title || "fuel-consumed"}
            />
          </div>
          <GoodsReceivedDashboardTable
            lines={[]}
            emptyMessage="No fuel consumed in this period yet. Add entries on daily fuel consumed."
          />
        </section>
      ) : (
        <div className="space-y-4">
          {visiblePeriods.map((period) => (
            <section key={period.id} className="space-y-3">
              {hideBulkFuelCard ? null : (
              <AcquiredGoodsBalanceHeading
                totalQuantity={period.acquiredTotals?.totalQuantity || 0}
                totalCost={period.acquiredTotals?.totalCost || 0}
                periodLabel={period.label}
              />
              )}
              <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-900">
                      {mode === "project-to-date" ? "Fuel consumed table" : period.label}
                    </h2>
                    <p className="mt-0.5 text-sm text-zinc-500">
                      {mode === "project-to-date"
                        ? "Project to date fuel consumed — Fuel name, Unit, Quantity of fuel consumed, and Total cost. Cumulative totals from every daily fuel consumed file."
                        : "Rolled up from the daily fuel consumed entry. The same fuel name is one line."}
                    </p>
                  </div>
                  <TableExportButtons
                    columns={GOODS_RECEIVED_DASHBOARD_COLUMNS}
                    rows={period.lines}
                    title={`${title || "Fuel consumed"} · ${period.label}`}
                    projectName={projectName}
                    filename={`${title || "fuel-consumed"}-${period.label}`}
                  />
                </div>
                <GoodsReceivedDashboardTable lines={period.lines} />
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

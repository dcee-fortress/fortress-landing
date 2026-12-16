"use client"

import { useMemo } from "react"
import { readRateBuildUpMode } from "@/lib/actualCostAnalysis"
import Link from "next/link"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import Icon from "@/components/icon/icon"
import MaterialRegisterTable from "@/components/project/MaterialRegisterTable"
import GoodsReceivedDashboardTable, {
  GOODS_RECEIVED_DASHBOARD_COLUMNS,
} from "@/components/project/GoodsReceivedDashboardTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import {
  getFuelConsumedLines,
  listCostingDayIds,
} from "@/lib/dailyProductionCosting"
import { getGoodsReceivedDashboardLinesForDayIds, getGoodsReceivedDayIds } from "@/lib/goodsReceived"
import { getMaterialScheduleDayIds, getValuationEntryFuelConsumed } from "@/lib/materialSchedule"
import { getMaterialAnalysisRows, MATERIAL_ANALYSIS_COLUMNS } from "@/lib/materialSiteStock"
import { getMaterialAnalysisDetailsHref } from "@/lib/projectRoutes"
import {
  formatQsOverviewCell,
  getQsOverviewHref,
  getQsOverviewPeriodHref,
  getQsOverviewRowsForPeriod,
  marginToneClassFromPercent,
  qsOverviewColumnsForMode,
  summarizeQsOverviewRows,
} from "@/lib/qsOverview"

const VALUATION_FUEL_COLUMNS = [
  { key: "description", label: "Fuel name", align: "left", kind: "text" },
  { key: "unit", label: "Unit", align: "left", kind: "text" },
  { key: "quantity", label: "Quantity of fuel consumed", align: "right", kind: "number" },
]

export default function QsOverviewDashboardView({
  projectId,
  projectName,
  period,
  fileId,
  periodLabel,
  marginOnly = false,
}) {
  const { version } = useProjectData()
  const hasHydrated = useHasHydrated()

  const contractMode = useMemo(() => {
    void version
    return readRateBuildUpMode(projectId)
  }, [projectId, version])
  const columns = useMemo(() => qsOverviewColumnsForMode(contractMode), [contractMode])

  const rows = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return getQsOverviewRowsForPeriod(projectId, period, fileId)
  }, [hasHydrated, projectId, period, fileId, version])

  const totals = useMemo(
    () => summarizeQsOverviewRows(rows, contractMode),
    [rows, contractMode]
  )
  const fromCumulative = rows.some((row) => row.fromCumulative)

  const materialLines = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return getMaterialAnalysisRows(projectId)
  }, [projectId, version, hasHydrated])

  const fuelView = useMemo(() => {
    void version
    if (!hasHydrated) return { fromValuations: false, lines: [] }
    const costingDayIds = new Set(listCostingDayIds(projectId))
    const entryFuel = getValuationEntryFuelConsumed(projectId, getMaterialScheduleDayIds(projectId))
    const valuationFuel = [
      ...entryFuel.lines,
      ...getFuelConsumedLines(
        projectId,
        [...costingDayIds].filter((dayId) => !entryFuel.days.has(dayId))
      ),
    ]
    const goodsDayIds = getGoodsReceivedDayIds(projectId).filter(
      (dayId) => !costingDayIds.has(dayId) && !entryFuel.days.has(dayId)
    )
    const goodsFuel = getGoodsReceivedDashboardLinesForDayIds(projectId, goodsDayIds, {
      combineSimilar: true,
    })
    if (valuationFuel.length === 0) return { fromValuations: false, lines: goodsFuel }

    const byName = new Map()
    const add = (description, unit, quantity) => {
      const name = String(description || "Fuel").trim() || "Fuel"
      const key = name.toLowerCase()
      const current = byName.get(key) || { description: name, unit: unit || "litres", quantity: 0 }
      current.quantity += Number(quantity) || 0
      if (unit) current.unit = unit
      byName.set(key, current)
    }
    for (const line of valuationFuel) add(line.description, line.unit, line.quantity)
    for (const line of goodsFuel) add(line.description, line.unit, line.quantity)
    return {
      fromValuations: true,
      lines: [...byName.values()].map((row) => ({
        ...row,
        id: `fuel-${row.description.toLowerCase()}`,
      })),
    }
  }, [projectId, version, hasHydrated])

  const fuelLines = fuelView.lines
  const fuelColumns = fuelView.fromValuations ? VALUATION_FUEL_COLUMNS : GOODS_RECEIVED_DASHBOARD_COLUMNS

  const exportOverviewPdf = async (mode = "download") => {
    const { exportMultiSectionPdf } = await import("@/lib/tableExport")
    const { formatMaterialAmount, formatMaterialUnitPriceAmount } = await import(
      "@/lib/plantCostCalculations"
    )

    const exportFuelColumns = (fuelView.fromValuations
      ? VALUATION_FUEL_COLUMNS
      : GOODS_RECEIVED_DASHBOARD_COLUMNS
    ).map((column) => ({
      ...column,
      kind:
        column.key === "totalCost"
          ? "money"
          : column.key === "quantity"
            ? "number"
            : "text",
      total: column.key === "quantity" || column.key === "totalCost",
    }))

    await exportMultiSectionPdf({
      title: `QS overview · ${periodLabel}`,
      projectName,
      filename: `qs-overview-${period}`,
      mode,
      sections: [
        {
          title:
            contractMode === "sub"
              ? "QS margin table — Subcontractor mode. Margin = allowable cost − actual cost."
              : "QS margin table — Main contractor mode. Margin = bill cost − actual cost.",
          showTotal: false,
          columns: columns.map((column) => ({
            key: column.key,
            label:
              column.key === "margin"
                ? contractMode === "sub"
                  ? "Margin (allowable − actual)"
                  : "Margin (bill − actual)"
                : column.key === "marginPercent"
                  ? contractMode === "sub"
                    ? "Margin % of allowable"
                    : "Margin % of bill"
                  : column.label,
            align: column.align,
            kind: "text",
            total: false,
          })),
          rows: rows.map((row) =>
            Object.fromEntries(
              columns.map((column) => [
                column.key,
                formatQsOverviewCell(column.key, row[column.key]),
              ])
            )
          ),
        },
        {
          title: "Material analysis",
          showTotal: false,
          columns: MATERIAL_ANALYSIS_COLUMNS.map((column) => ({
            ...column,
            kind: "text",
            total: false,
          })),
          rows: materialLines.map((row) => {
            const next = { ...row }
            for (const column of MATERIAL_ANALYSIS_COLUMNS) {
              if (column.kind === "number") next[column.key] = formatMaterialAmount(row[column.key])
              if (column.kind === "money" || column.kind === "computed") {
                next[column.key] = formatMaterialUnitPriceAmount(row[column.key])
              }
            }
            return next
          }),
        },
        {
          title: "Project to date fuel consumed",
          showTotal: false,
          columns: exportFuelColumns.map((column) => ({
            ...column,
            kind: "text",
            total: false,
          })),
          rows: fuelLines.map((row) => ({
            ...row,
            quantity: formatMaterialAmount(row.quantity),
            totalCost: formatMaterialUnitPriceAmount(row.totalCost),
          })),
        },
      ],
    })
  }

  return (
    <div className="space-y-8">
      {marginOnly ? null : (
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Link
            href={
              period === "project-to-date"
                ? `${getQsOverviewHref(projectId)}/margin-table`
                : getQsOverviewPeriodHref(projectId, period)
            }
            className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
          >
            <Icon name="arrow-left" size={16} />
            {period === "project-to-date" ? "Back to QS overview" : "Back to period list"}
          </Link>
          <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
            QS overview · {periodLabel}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
            {projectName}
          </h1>
          <p className="max-w-3xl text-sm text-zinc-500">
            {period === "project-to-date" && fromCumulative
              ? "Production starts as the Chadcombe cumulative quantity. The opening actual rate is the rate build-up actual rate. Bill cost = production × bill rate. Allowable cost = production × allowable rate. Actual cost = actual rate × production until a daily valuation is saved. "
              : period === "project-to-date"
              ? "Production, bill cost, and actual cost are added up from each day, from the project start. Actual cost is the project-to-date valuations total. "
              : period === "daily"
                ? "Production, bill cost, and actual cost are this day's valuations entry. Bill cost = this day's production × bill rate. "
                : "Production, bill cost, and actual cost are the days in this period added together. "}
            {fromCumulative
              ? "This cumulative sheet is for Chadcombe. Another uploaded BOQ is not filled from it. "
              : "Actual rate = actual cost ÷ production. Production 0 and cost 0 shows 0. Production 0 and cost above 0 shows N/A in red. "}
            {contractMode === "sub"
              ? "Subcontractor mode. Margin = allowable cost − actual cost. Margin % = (allowable cost − actual cost) / allowable cost × 100."
              : "Main contractor mode. Margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100."}{" "}
            Margin and margin % at 15% and below are shown in red. Above 15% is green.
          </p>
        </div>
        <ExportPdfButton
          className="no-print"
          onClick={() => void exportOverviewPdf("download")}
          onShareWhatsApp={() => void exportOverviewPdf("whatsapp")}
        />
      </header>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-900">
              {marginOnly ? "Project to date valuations" : "QS margin table"}
            </h2>
            <p className="text-sm text-zinc-500">
              {period === "daily"
                ? "This day's production, bill cost, and actual cost from the daily valuations entry."
                : period === "project-to-date" && fromCumulative
                  ? "Opening actual rate is the rate build-up actual rate. Saved daily valuations add to actual cost and production, and the actual rate becomes actual cost ÷ production."
                  : period === "project-to-date"
                  ? "Cumulative production and bill cost from the project start. Actual cost is the project-to-date valuations entry."
                  : "Each activity in this period, with that period's daily production, bill cost, and actual cost added up."}
            </p>
            <p className="mt-1 text-sm font-semibold text-zinc-900">
              {contractMode === "sub"
                ? "Subcontractor mode. Margin = allowable cost − actual cost. Margin % = (allowable cost − actual cost) / allowable cost × 100."
                : "Main contractor mode. Margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100."}
            </p>
          </div>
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
                    {contractMode === "sub"
                      ? "Subcontractor mode. This table's margin = allowable cost − actual cost. Margin % = (allowable cost − actual cost) / allowable cost × 100."
                      : "Main contractor mode. This table's margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100."}
                  </th>
                </tr>
                <tr className="bg-zinc-900 text-white">
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      className={`border border-zinc-700 bg-zinc-900 px-3 py-3 font-semibold text-white ${
                        column.align === "left" ? "text-left" : "text-right"
                      }`}
                    >
                      {column.key === "margin"
                        ? contractMode === "sub"
                          ? "Margin (allowable − actual)"
                          : "Margin (bill − actual)"
                        : column.key === "marginPercent"
                          ? contractMode === "sub"
                            ? "Margin % of allowable"
                            : "Margin % of bill"
                          : column.label}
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
                      No saved valuations entry rows for this period yet.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={`${row.dayId}-${row.id}`}>
                      {columns.map((column) => (
                        <td
                          key={column.key}
                          className={`border border-zinc-200 px-3 py-3 ${
                            column.align === "right" ? "text-right tabular-nums" : "text-left"
                          } ${
                            column.key === "actualRate" && row.actualRate === "N/A"
                              ? "font-semibold text-red-600"
                              : column.key === "margin" || column.key === "marginPercent"
                              ? marginToneClassFromPercent(row.marginPercent)
                              : "text-zinc-900"
                          }`}
                        >
                          {formatQsOverviewCell(column.key, row[column.key])}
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
                          <td key={column.key} colSpan={3} className="border border-zinc-200 px-3 py-3">
                            Totals
                          </td>
                        )
                      }
                      if (index < 3) return null
                      const totaled = ["production", "allowableCost", "billCost", "actualCost", "margin", "marginPercent"].includes(column.key)
                      return (
                        <td
                          key={column.key}
                          className={`border border-zinc-200 px-3 py-3 text-right tabular-nums ${
                            column.key === "margin" || column.key === "marginPercent"
                              ? marginToneClassFromPercent(totals.marginPercent)
                              : ""
                          }`}
                        >
                          {totaled ? formatQsOverviewCell(column.key, totals[column.key]) : ""}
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

      {marginOnly ? null : (
      <>
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900">Material analysis</h2>
          <p className="text-sm text-zinc-500">
            Material description, cost planned, cost spent, and cost remaining. Cost spent is the
            material received cost. Cost remaining is cost planned minus cost spent.
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
            <h3 className="text-base font-semibold text-zinc-900">Material analysis table</h3>
            <TableExportButtons
              columns={MATERIAL_ANALYSIS_COLUMNS}
              rows={materialLines}
              title="Material analysis"
              projectName={projectName}
              filename="material-analysis"
              showTotal={false}
            />
          </div>
          <MaterialRegisterTable
            columns={MATERIAL_ANALYSIS_COLUMNS}
            lines={materialLines}
            showTotal={false}
            emptyMessage="No material planned or material received yet."
          />
          <div className="border-t border-zinc-200 px-4 py-4 sm:px-5">
            <Link
              href={getMaterialAnalysisDetailsHref(projectId)}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800"
            >
              Material analysis details
            </Link>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900">
            Project to date fuel consumed
          </h2>
          <p className="text-sm text-zinc-500">
            {fuelView.fromValuations
              ? "Quantity of fuel consumed is the sum of fuel allocated on daily valuations."
              : "Cumulative fuel consumed from the fuel consumed entry, until daily valuations record fuel allocated."}
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
            <h3 className="text-base font-semibold text-zinc-900">Fuel consumed table</h3>
            <TableExportButtons
              columns={fuelColumns}
              rows={fuelLines}
              title="Project to date fuel consumed"
              projectName={projectName}
              filename="project-to-date-fuel-consumed"
            />
          </div>
          {fuelView.fromValuations ? (
            <MaterialRegisterTable
              columns={VALUATION_FUEL_COLUMNS}
              lines={fuelLines}
              showTotal={false}
              emptyMessage="No fuel allocated on daily valuations yet."
            />
          ) : (
            <GoodsReceivedDashboardTable
              lines={fuelLines}
              emptyMessage="No fuel consumed yet. Add entries on daily fuel consumed."
            />
          )}
        </div>
      </section>
      </>
      )}
    </div>
  )
}

"use client"

import { useMemo } from "react"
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
import { getGoodsReceivedDashboardLinesForDayIds, getGoodsReceivedDayIds } from "@/lib/goodsReceived"
import { getMaterialAnalysisRows } from "@/lib/materialSiteStock"
import { getMaterialAnalysisDetailsHref } from "@/lib/projectRoutes"
import {
  formatQsOverviewCell,
  getQsOverviewHref,
  getQsOverviewPeriodHref,
  getQsOverviewRowsForPeriod,
  marginToneClass,
  QS_OVERVIEW_COLUMNS,
  summarizeQsOverviewRows,
} from "@/lib/qsOverview"

const MATERIAL_ANALYSIS_COLUMNS = [
  { key: "description", label: "Description", align: "left", kind: "text" },
  { key: "requestedQuantity", label: "Bulk material requested", align: "right", kind: "number" },
  { key: "receivedQuantity", label: "Cumulative material received", align: "right", kind: "number" },
  { key: "materialLeft", label: "Balance of material left", align: "right", kind: "number" },
]

export default function QsOverviewDashboardView({
  projectId,
  projectName,
  period,
  fileId,
  periodLabel,
}) {
  const { version } = useProjectData()
  const hasHydrated = useHasHydrated()

  const rows = useMemo(() => {
    void version
    return getQsOverviewRowsForPeriod(projectId, period, fileId)
  }, [projectId, period, fileId, version])

  const totals = useMemo(() => summarizeQsOverviewRows(rows), [rows])

  const materialLines = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return getMaterialAnalysisRows(projectId)
  }, [projectId, version, hasHydrated])

  const fuelLines = useMemo(() => {
    void version
    if (!hasHydrated) return []
    const dayIds = getGoodsReceivedDayIds(projectId)
    return getGoodsReceivedDashboardLinesForDayIds(projectId, dayIds, { combineSimilar: true })
  }, [projectId, version, hasHydrated])

  const exportOverviewPdf = async (mode = "download") => {
    const { exportMultiSectionPdf } = await import("@/lib/tableExport")
    const { formatMaterialAmount, formatMaterialUnitPriceAmount } = await import(
      "@/lib/plantCostCalculations"
    )

    const fuelColumns = GOODS_RECEIVED_DASHBOARD_COLUMNS.map((column) => ({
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
          title: "QS margin table",
          showTotal: false,
          columns: QS_OVERVIEW_COLUMNS.map((column) => ({
            key: column.key,
            label: column.label,
            align: column.align,
            kind: "text",
            total: false,
          })),
          rows: rows.map((row) =>
            Object.fromEntries(
              QS_OVERVIEW_COLUMNS.map((column) => [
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
          rows: materialLines.map((row) => ({
            ...row,
            requestedQuantity: formatMaterialAmount(row.requestedQuantity),
            receivedQuantity: formatMaterialAmount(row.receivedQuantity),
            materialLeft: formatMaterialAmount(row.materialLeft),
          })),
        },
        {
          title: "Project to date fuel consumed",
          showTotal: false,
          columns: fuelColumns.map((column) => ({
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
            Production comes from valuations. Rates come from Rate build up. Actual / bill / allowable
            cost = each rate × production. Material analysis and project-to-date fuel consumed sit
            below the margin table.
          </p>
        </div>
        <ExportPdfButton
          className="no-print"
          onClick={() => void exportOverviewPdf("download")}
          onShareWhatsApp={() => void exportOverviewPdf("whatsapp")}
        />
      </header>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-zinc-900">QS margin table</h2>
            <p className="text-sm text-zinc-500">
              Activity descriptions with production, rates, costs, and margin for this period.
            </p>
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
          <div className="overflow-x-auto px-4 py-4 sm:px-6">
            <table className="w-full min-w-[1200px] border-collapse text-sm">
              <thead>
                <tr className="bg-zinc-900 text-white">
                  {QS_OVERVIEW_COLUMNS.map((column) => (
                    <th
                      key={column.key}
                      className={`border border-zinc-300 px-3 py-3 font-semibold ${
                        column.align === "left" ? "text-left" : "text-right"
                      }`}
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={QS_OVERVIEW_COLUMNS.length}
                      className="border border-zinc-200 px-4 py-10 text-center text-zinc-500"
                    >
                      No saved valuations entry rows for this period yet.
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => (
                    <tr key={`${row.dayId}-${row.id}`}>
                      {QS_OVERVIEW_COLUMNS.map((column) => (
                        <td
                          key={column.key}
                          className={`border border-zinc-200 px-3 py-3 ${
                            column.align === "right" ? "text-right tabular-nums" : "text-left"
                          } ${
                            column.key === "margin" || column.key === "marginPercent"
                              ? marginToneClass(row.margin)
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
                    <td colSpan={3} className="border border-zinc-200 px-3 py-3">
                      Totals
                    </td>
                    <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums">
                      {formatQsOverviewCell("production", totals.production)}
                    </td>
                    <td className="border border-zinc-200 px-3 py-3" />
                    <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums">
                      {formatQsOverviewCell("allowableCost", totals.allowableCost)}
                    </td>
                    <td className="border border-zinc-200 px-3 py-3" />
                    <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums">
                      {formatQsOverviewCell("billCost", totals.billCost)}
                    </td>
                    <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums">
                      {formatQsOverviewCell("actualCost", totals.actualCost)}
                    </td>
                    <td className="border border-zinc-200 px-3 py-3" />
                    <td
                      className={`border border-zinc-200 px-3 py-3 text-right tabular-nums ${marginToneClass(
                        totals.actualMargin
                      )}`}
                    >
                      {formatQsOverviewCell("margin", totals.actualMargin)}
                    </td>
                    <td className="border border-zinc-200 px-3 py-3" />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-900">Material analysis</h2>
          <p className="text-sm text-zinc-500">
            Project-to-date material dashboard — requested, received, and balance left.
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
            emptyMessage="No bulk material request or material received yet."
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
            Cumulative fuel consumed dashboard — each fuel name is one line with quantity and total
            cost.
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
            <h3 className="text-base font-semibold text-zinc-900">Fuel consumed table</h3>
            <TableExportButtons
              columns={GOODS_RECEIVED_DASHBOARD_COLUMNS}
              rows={fuelLines}
              title="Project to date fuel consumed"
              projectName={projectName}
              filename="project-to-date-fuel-consumed"
            />
          </div>
          <GoodsReceivedDashboardTable
            lines={fuelLines}
            emptyMessage="No fuel consumed yet. Add entries on daily fuel consumed."
          />
        </div>
      </section>
    </div>
  )
}

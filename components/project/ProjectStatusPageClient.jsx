"use client"

import { useMemo, useRef } from "react"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import ProjectPageClientShell from "@/components/project/ProjectPageClientShell"
import SiteControlNav from "@/components/project/SiteControlNav"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { formatMaterialAmount, formatMaterialCurrencyAmount } from "@/lib/plantCostCalculations"
import { getProjectStatusRows, summarizeProjectStatusRows } from "@/lib/projectStatus"

const COLUMNS = [
  { key: "activityDescription", label: "Activity description", align: "left" },
  { key: "unit", label: "Unit", align: "left" },
  { key: "boqQuantity", label: "BOQ quantity (target)", align: "right", kind: "quantity" },
  { key: "quantityDone", label: "Quantity done to date", align: "right", kind: "quantity" },
  { key: "percentComplete", label: "% completed", align: "right", kind: "percent" },
  { key: "percentLeft", label: "% left", align: "right", kind: "percent" },
  { key: "contractSum", label: "Contract sum", align: "right", kind: "money" },
  { key: "moneyDone", label: "Money done to date", align: "right", kind: "money" },
  { key: "moneyLeft", label: "Money left to claim", align: "right", kind: "money" },
]

function formatCell(column, value) {
  if (column.kind === "money") return formatMaterialCurrencyAmount(value)
  if (column.kind === "percent") {
    if (value == null || !Number.isFinite(Number(value))) return "—"
    return `${formatMaterialAmount(value)}%`
  }
  if (column.kind === "quantity") {
    if (value == null || value === "") return "—"
    return formatMaterialAmount(value)
  }
  return String(value ?? "").trim() || "—"
}

function ProjectStatusTable({ projectId }) {
  const { version } = useProjectData()
  const hasHydrated = useHasHydrated()
  const rows = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return getProjectStatusRows(projectId)
  }, [projectId, version, hasHydrated])
  const totals = useMemo(() => summarizeProjectStatusRows(rows), [rows])

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-900">Project to date status</h2>
        <p className="max-w-3xl text-sm text-zinc-500">
          Each activity is the one on project to date valuations. BOQ quantity and contract sum
          come from the uploaded BOQ. Quantity done to date is the cumulative production. % completed
          is quantity done ÷ BOQ quantity × 100. % left is 100% minus % completed. Money done to
          date is the cumulative actual cost from the margin table. Money left to claim is the BOQ
          cost minus that cumulative cost.
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="max-h-[calc(100dvh-var(--app-header-height)-1rem)] overflow-auto overscroll-contain">
          <table className="w-full min-w-[1400px] border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-20">
              <tr>
                {COLUMNS.map((column) => (
                  <th
                    key={column.key}
                    className={`sticky top-0 z-20 border border-zinc-700 bg-zinc-900 px-3 py-3 font-semibold text-white shadow-[0_1px_0_0_#27272a] ${
                      column.align === "left" ? "text-left" : "text-right"
                    } ${column.key === "activityDescription" ? "min-w-[16rem]" : ""}`}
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
                    colSpan={COLUMNS.length}
                    className="border border-zinc-200 px-4 py-10 text-center text-zinc-500"
                  >
                    No project to date valuations yet.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className="align-top">
                    {COLUMNS.map((column) => (
                      <td
                        key={column.key}
                        className={`border border-zinc-200 px-3 py-3 text-zinc-900 ${
                          column.align === "right" ? "text-right tabular-nums" : "text-left"
                        } ${
                          column.key === "activityDescription"
                            ? "max-w-[28rem] whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                            : ""
                        }`}
                      >
                        {formatCell(column, row[column.key])}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
            {rows.length > 0 ? (
              <tfoot>
                <tr className="bg-zinc-50 font-semibold">
                  <td colSpan={6} className="border border-zinc-200 px-3 py-3 text-zinc-900">
                    Totals
                  </td>
                  <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums text-zinc-900">
                    {formatMaterialCurrencyAmount(totals.contractSum)}
                  </td>
                  <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums text-zinc-900">
                    {formatMaterialCurrencyAmount(totals.moneyDone)}
                  </td>
                  <td className="border border-zinc-200 px-3 py-3 text-right tabular-nums text-zinc-900">
                    {formatMaterialCurrencyAmount(totals.moneyLeft)}
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </div>
    </section>
  )
}

function pdfFileName(projectName) {
  const slug = String(projectName || "project")
    .trim()
    .toLowerCase()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return `${slug || "project"}-project-to-date-status.pdf`
}

export default function ProjectStatusPageClient({ projectId }) {
  const pageRef = useRef(null)

  return (
    <ProjectPageClientShell projectId={projectId}>
      {(project) => (
        <div className="app-page-frame text-zinc-900">
          <div ref={pageRef} className="app-content-shell space-y-6 bg-white">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-2">
              <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Site control</p>
              <h1
                suppressHydrationWarning
                className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
              >
                {project.name || "Project"}
              </h1>
              <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
                Project to date status from the BOQ and the project to date margin table.
              </p>
              </div>
              <ExportPdfButton
                onClick={async () => {
                  const { exportWidePageToPdf } = await import("@/lib/progressReportPdf")
                  await exportWidePageToPdf(pageRef.current, pdfFileName(project.name), {
                    mode: "download",
                  })
                }}
                onShareWhatsApp={async () => {
                  const { exportWidePageToPdf } = await import("@/lib/progressReportPdf")
                  await exportWidePageToPdf(pageRef.current, pdfFileName(project.name), {
                    mode: "whatsapp",
                  })
                }}
              />
            </header>
            <SiteControlNav projectId={projectId} active="status" />
            <ProjectStatusTable projectId={projectId} />
          </div>
        </div>
      )}
    </ProjectPageClientShell>
  )
}

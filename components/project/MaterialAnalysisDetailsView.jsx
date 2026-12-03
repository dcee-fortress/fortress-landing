"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import MaterialRegisterTable from "@/components/project/MaterialRegisterTable"
import TableExportButtons from "@/components/project/TableExportButtons"
import { useProjects } from "@/components/project/ProjectsProvider"
import {
  getMaterialAnalysisRows,
  MATERIAL_ANALYSIS_COLUMNS,
} from "@/lib/materialSiteStock"
import { getMaterialAnalysisHref } from "@/lib/projectRoutes"

export default function MaterialAnalysisDetailsView({ projectId, projectName }) {
  const { version } = useProjects()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(true)
  }, [])
  void version
  const lines = ready ? getMaterialAnalysisRows(projectId) : []

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getMaterialAnalysisHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to Material analysis
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Material analysis</p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
          Project to date. Cost spent is the material received cost. Cost remaining is cost planned
          minus cost spent.
        </p>
      </header>

      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <h2 className="text-base font-semibold text-zinc-900">Project to date</h2>
          <TableExportButtons
            columns={MATERIAL_ANALYSIS_COLUMNS}
            rows={lines}
            title="Material analysis"
            projectName={projectName}
            filename="material-analysis-details"
            showTotal={false}
          />
        </div>
        <MaterialRegisterTable
          columns={MATERIAL_ANALYSIS_COLUMNS}
          lines={lines}
          showTotal={false}
          emptyMessage="No material planned or material received yet."
        />
      </section>
    </div>
  )
}

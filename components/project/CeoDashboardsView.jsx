"use client"

import { useRef } from "react"
import Icon from "@/components/icon/icon"
import Link from "next/link"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import QsOverviewDashboardView from "@/components/project/QsOverviewDashboardView"
import SiteControlNav from "@/components/project/SiteControlNav"
import { getProjectHomeHref } from "@/lib/projectRoutes"

function pdfFileName(projectName, suffix) {
  const slug = String(projectName || "project")
    .trim()
    .toLowerCase()
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
  return `${slug || "project"}-${suffix}.pdf`
}

export default function CeoDashboardsView({ projectId, projectName }) {
  const pageRef = useRef(null)

  const exportPage = async (mode) => {
    const { exportWidePageToPdf } = await import("@/lib/progressReportPdf")
    await exportWidePageToPdf(pageRef.current, pdfFileName(projectName, "project-to-date"), { mode })
  }

  return (
    <div ref={pageRef} className="space-y-6 bg-white">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
        <Link
          href={getProjectHomeHref(projectId)}
          className="no-print inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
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
          Project to date valuations. For Chadcombe, production is the cumulative quantity and
          the actual rate is the rate build-up actual rate for that activity. Bill cost is that
          quantity times the bill rate. Allowable cost is that quantity times the allowable rate.
          A saved daily valuation adds its cost, and the actual rate becomes actual cost divided
          by production. Main contractor
          margin is bill cost minus actual cost. Subcontractor margin is allowable cost minus
          actual cost. Margin and margin % at 15% and below are red. Above 15% is green.
        </p>
        </div>
        <ExportPdfButton
          onClick={() => exportPage("download")}
          onShareWhatsApp={() => exportPage("whatsapp")}
        />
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

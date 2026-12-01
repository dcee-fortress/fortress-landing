"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import Icon from "@/components/icon/icon"
import GoodsReceivedDashboardTable, {
  GOODS_RECEIVED_DASHBOARD_COLUMNS,
} from "@/components/project/GoodsReceivedDashboardTable"
import RichTextEditor, { countPlainText } from "@/components/project/RichTextEditor"
import TableExportButtons from "@/components/project/TableExportButtons"
import WorkingHoursWeatherCard from "@/components/project/WorkingHoursWeatherCard"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { getGoodsReceivedDashboardLinesForDayIds } from "@/lib/goodsReceived"
import { formatDayLabelFromId } from "@/lib/progressReportGenerator"
import { getSiteReportsPeriodHref } from "@/lib/projectRoutes"
import {
  buildSiteReportBody,
  composeSiteReportDocument,
  exportSiteReportPdf,
  extractSiteReportNotes,
  getSiteReportDayIds,
  getSiteReportNotes,
  saveSiteReportNotes,
} from "@/lib/siteReport"

function reportHeading(period, file) {
  if (period === "weekly") return file?.label || "Weekly site report"
  if (period === "monthly") return file?.label || "Monthly site report"
  return `Daily site report — ${formatDayLabelFromId(file?.id) || file?.id || ""}`
}

export default function SiteReport({ projectName, projectId, period, file }) {
  const { getDaySummary, getWeekSummary, getMonthSummary, version } = useProjectData()
  const hasHydrated = useHasHydrated()
  const fileId = file?.id
  const [notes, setNotes] = useState("")
  const [notesReady, setNotesReady] = useState(false)
  const [storeTick, setStoreTick] = useState(0)
  const [isExportingPdf, setIsExportingPdf] = useState(false)
  const saveTimer = useRef(null)

  useEffect(() => {
    setNotesReady(false)
    setNotes(getSiteReportNotes(projectId, period, fileId))
    setNotesReady(true)
  }, [fileId, period, projectId])

  useEffect(() => {
    document.querySelectorAll("[data-site-report-pdf]").forEach((node) => {
      try {
        node.remove()
      } catch {
        // Ignore leftover export hosts from a previous failed export.
      }
    })
  }, [])

  useEffect(() => {
    const bump = () => setStoreTick((current) => current + 1)
    window.addEventListener("grove-shared-storage-change", bump)
    window.addEventListener("grove-offline-sync", bump)
    return () => {
      window.removeEventListener("grove-shared-storage-change", bump)
      window.removeEventListener("grove-offline-sync", bump)
    }
  }, [])

  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current)
    }
  }, [])

  const summary = useMemo(() => {
    if (!fileId || !hasHydrated) return null
    void version
    void storeTick
    if (period === "weekly") return getWeekSummary(fileId)
    if (period === "monthly") return getMonthSummary(fileId)
    return getDaySummary(fileId)
  }, [
    fileId,
    getDaySummary,
    getMonthSummary,
    getWeekSummary,
    hasHydrated,
    period,
    storeTick,
    version,
  ])

  const fuelLines = useMemo(() => {
    if (!hasHydrated || !fileId) return []
    void version
    void storeTick
    const dayIds = getSiteReportDayIds(projectId, period, fileId)
    return getGoodsReceivedDashboardLinesForDayIds(projectId, dayIds, { combineSimilar: true })
  }, [fileId, hasHydrated, period, projectId, storeTick, version])

  const generated = useMemo(() => {
    if (!notesReady || !hasHydrated || !fileId) return ""
    void version
    void storeTick
    return buildSiteReportBody(projectId, period, fileId, summary)
  }, [fileId, hasHydrated, notesReady, period, projectId, storeTick, summary, version])

  const documentHtml = notesReady ? composeSiteReportDocument(generated, notes) : ""
  const editorKey = `${projectId}-${period}-${fileId}-body-${generated.length}-${(
    generated.match(/<td/g) || []
  ).length}-${fuelLines.length}-${storeTick}-${version}-${generated.slice(0, 120)}`

  const handleChange = (html) => {
    const nextNotes = extractSiteReportNotes(html)
    // Never treat the full auto-generated document as notes (marker missing).
    if (nextNotes == null) return
    setNotes(nextNotes)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      saveSiteReportNotes(projectId, period, fileId, nextNotes)
    }, 400)
  }

  const handleExportPdf = async (mode = "download") => {
    if (isExportingPdf) return
    setIsExportingPdf(true)
    try {
      await exportSiteReportPdf({
        projectName,
        period,
        fileLabel: reportHeading(period, file),
        fileId,
        documentHtml,
        mode,
      })
    } catch (error) {
      window.alert(
        error instanceof Error
          ? error.message
          : "Could not export the site report PDF. Try again."
      )
    } finally {
      setIsExportingPdf(false)
    }
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={getSiteReportsPeriodHref(projectId, period)}
            className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
          >
            <Icon name="arrow-left" size={16} />
            Back to {period} site reports
          </Link>
          {notesReady && hasHydrated ? (
            <ExportPdfButton
              label="Export report"
              disabled={isExportingPdf}
              onClick={() => handleExportPdf("download")}
              onShareWhatsApp={() => handleExportPdf("whatsapp")}
            />
          ) : null}
        </div>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Site report</p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
          {reportHeading(period, file)}
        </h1>
        <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
          {projectName}. Weather is for this {period === "daily" ? "day" : period === "weekly" ? "week" : "month"}. The document below rolls valuations, materials on site, equipment in use, fuel allocated, fuel consumed, and SHEQ incidents onto one page.
        </p>
      </header>

      <WorkingHoursWeatherCard projectName={projectName} reportType={period} reportId={fileId} />

      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Fuel consumed</h2>
            <p className="mt-0.5 text-sm text-zinc-500">
              Live rollup from fuel consumed entries for this {period === "daily" ? "day" : period}.
              The same figures appear in the site report document below.
            </p>
          </div>
          <TableExportButtons
            columns={GOODS_RECEIVED_DASHBOARD_COLUMNS}
            rows={fuelLines}
            title={`Site report fuel consumed · ${period}`}
            projectName={projectName}
            filename={`site-report-fuel-${period}-${fileId || "report"}`}
          />
        </div>
        <GoodsReceivedDashboardTable
          lines={fuelLines}
          emptyMessage="No fuel consumed for this period yet. Enter quantities on daily fuel consumed, then reopen this report."
        />
      </section>

      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3 md:px-6">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Site report document</h2>
          {notesReady && hasHydrated ? (
            <ExportPdfButton
              label="Export report"
              disabled={isExportingPdf}
              onClick={() => handleExportPdf("download")}
              onShareWhatsApp={() => handleExportPdf("whatsapp")}
            />
          ) : null}
        </div>
        <div className="p-4 md:p-6">
          {notesReady && hasHydrated ? (
            <RichTextEditor
              key={editorKey}
              editorKey={editorKey}
              value={documentHtml}
              onChange={handleChange}
              placeholder="Valuations, materials, equipment, fuel allocated, and incidents appear here."
              minHeight={720}
              allowWordImport
              wordExportFileName={`${period}-site-report-${fileId}`}
            />
          ) : (
            <div className="h-[720px] animate-pulse rounded-xl bg-zinc-100" />
          )}
          <p className="no-print mt-2 text-xs text-zinc-500">
            {countPlainText(documentHtml)} words. Tables refresh from the site entries. Writing after Notes stays on this report.
          </p>
        </div>
      </section>
    </div>
  )
}

"use client"

import dynamic from "next/dynamic"
import { startTransition, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import Icon from "@/components/icon/icon"
import GoodsReceivedDashboardTable, {
  GOODS_RECEIVED_DASHBOARD_COLUMNS,
} from "@/components/project/GoodsReceivedDashboardTable"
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

const RichTextEditor = dynamic(
  () => import("@/components/project/RichTextEditor").then((mod) => mod.default),
  {
    ssr: false,
    loading: () => <div className="h-[720px] animate-pulse rounded-xl bg-zinc-100" />,
  }
)

function reportHeading(period, file) {
  if (period === "weekly") return file?.label || "Weekly site report"
  if (period === "monthly") return file?.label || "Monthly site report"
  return `Daily site report — ${formatDayLabelFromId(file?.id) || file?.id || ""}`
}

function scheduleIdle(run) {
  if (typeof window === "undefined") return () => {}
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 700 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 40)
  return () => window.clearTimeout(id)
}

export default function SiteReport({ projectName, projectId, period, file }) {
  const { getDaySummary, getWeekSummary, getMonthSummary, version } = useProjectData()
  const hasHydrated = useHasHydrated()
  const fileId = file?.id
  const [notes, setNotes] = useState("")
  const [notesReady, setNotesReady] = useState(false)
  const [storeTick, setStoreTick] = useState(0)
  const [generated, setGenerated] = useState("")
  const [bodyReady, setBodyReady] = useState(false)
  const [isExportingPdf, setIsExportingPdf] = useState(false)
  const saveTimer = useRef(null)
  const buildGenRef = useRef(0)
  // Stable key — remounting the editor on every grove tick made open feel frozen.
  const editorKey = `${projectId}-${period}-${fileId}`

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
    let timer = 0
    const bump = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        setStoreTick((current) => current + 1)
      }, 450)
    }
    window.addEventListener("grove-shared-storage-change", bump)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener("grove-shared-storage-change", bump)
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

  // Paint chrome first; build the heavy multi-table HTML off the critical path.
  useEffect(() => {
    if (!notesReady || !hasHydrated || !fileId) {
      setBodyReady(false)
      setGenerated("")
      return undefined
    }

    setBodyReady(false)
    const buildId = ++buildGenRef.current
    const cancelIdle = scheduleIdle(() => {
      startTransition(() => {
        if (buildGenRef.current !== buildId) return
        const next = buildSiteReportBody(projectId, period, fileId, summary, {
          fuelLines,
        })
        if (buildGenRef.current !== buildId) return
        setGenerated(next)
        setBodyReady(true)
      })
    })
    return cancelIdle
  }, [fileId, fuelLines, hasHydrated, notesReady, period, projectId, summary, storeTick, version])

  const documentHtml = notesReady ? composeSiteReportDocument(generated, notes) : ""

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
    if (!bodyReady) {
      window.alert("Site report tables are still loading. Try export again in a moment.")
      return
    }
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
          {notesReady && hasHydrated && bodyReady ? (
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
          {notesReady && hasHydrated && bodyReady ? (
            <ExportPdfButton
              label="Export report"
              disabled={isExportingPdf}
              onClick={() => handleExportPdf("download")}
              onShareWhatsApp={() => handleExportPdf("whatsapp")}
            />
          ) : null}
        </div>
        <div className="p-4 md:p-6">
          {notesReady && hasHydrated && bodyReady ? (
            <RichTextEditor
              editorKey={editorKey}
              value={documentHtml}
              onChange={handleChange}
              placeholder="Valuations, materials, equipment, fuel allocated, and incidents appear here."
              minHeight={720}
              allowWordImport
              wordExportFileName={`${period}-site-report-${fileId}`}
            />
          ) : (
            <div className="flex h-[720px] flex-col justify-center gap-3 rounded-xl bg-zinc-100 px-6">
              <div className="h-4 w-40 animate-pulse rounded bg-zinc-200" />
              <div className="h-3 w-full max-w-xl animate-pulse rounded bg-zinc-200" />
              <div className="h-3 w-full max-w-lg animate-pulse rounded bg-zinc-200" />
              <p className="mt-4 text-sm text-zinc-500">Opening site report tables…</p>
            </div>
          )}
          {bodyReady ? (
            <p className="no-print mt-2 text-xs text-zinc-500">
              Tables refresh from site entries. Writing after Notes stays on this report.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  )
}

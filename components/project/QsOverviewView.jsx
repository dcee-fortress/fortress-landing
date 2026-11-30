"use client"

import { useMemo } from "react"
import Link from "next/link"
import ChoiceCard from "@/components/project/ChoiceCard"
import Icon from "@/components/icon/icon"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { getQsOverviewBackHref, getQsOverviewHref } from "@/lib/qsOverview"
import { getRateAnalysisHubHref } from "@/lib/rateAnalysis"
import {
  getVariationReviewHref,
  listPendingValuationVariations,
} from "@/lib/valuationVariations"

export default function QsOverviewView({ projectId, projectName }) {
  const { version } = useProjectData()

  const pending = useMemo(() => {
    void version
    return listPendingValuationVariations(projectId)
  }, [projectId, version])

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getQsOverviewBackHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to Quantity Survey
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Head QS Overview</p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl">
          {projectName}
        </h1>
        <p className="max-w-2xl text-sm text-zinc-500 sm:text-base">
          Open QS overview for margin tables, material analysis, and project-to-date fuel consumed.
          Rate analysis is for BOQ upload and Rate build up.
        </p>
      </header>

      {pending.length > 0 ? (
        <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
          <h2 className="text-sm font-semibold text-amber-900">Variation notifications</h2>
          <ul className="space-y-2">
            {pending.map((item) => (
              <li key={item.id}>
                <Link
                  href={getVariationReviewHref(projectId, item.id)}
                  className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white px-4 py-3 text-sm transition hover:bg-amber-50"
                >
                  <span className="font-medium text-zinc-900">
                    Variation submitted for {item.dayId}
                  </span>
                  <span className="text-amber-800">Review</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="app-choice-grid">
        <ChoiceCard
          href={`${getQsOverviewHref(projectId)}/margin-table`}
          icon="table"
          title="QS overview"
          description="QS margin table, material analysis, and project-to-date fuel consumed"
        />
        <ChoiceCard
          href={getRateAnalysisHubHref(projectId)}
          icon="chart-bar"
          title="Rate analysis"
          description="Upload a BOQ, then open Rate build up for the rates used here"
        />
      </div>
    </div>
  )
}

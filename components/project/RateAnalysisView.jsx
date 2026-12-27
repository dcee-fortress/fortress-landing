"use client"

import { useState } from "react"
import ChoiceCard from "@/components/project/ChoiceCard"
import Icon from "@/components/icon/icon"
import Link from "next/link"
import ActualCostAnalysisView from "@/components/project/ActualCostAnalysisView"
import {
  FuelAllocationView,
  LabourRatesView,
  PricingFileView,
} from "@/components/project/RatePresetTables"
import BoqUploadPanel from "@/components/project/BoqUploadPanel"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { getQsOverviewHref } from "@/lib/qsOverview"

export default function RateAnalysisView({ projectId, projectName }) {
  const { version, refresh } = useProjectData()
  const [rateBuildUpOpen, setRateBuildUpOpen] = useState(false)
  const [pricingFileOpen, setPricingFileOpen] = useState(false)
  const [fuelAllocationOpen, setFuelAllocationOpen] = useState(false)
  const [labourRatesOpen, setLabourRatesOpen] = useState(false)

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getQsOverviewHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to Head QS Overview
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Rate analysis</p>
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">{projectName}</h1>
      </header>

      <BoqUploadPanel projectId={projectId} projectName={projectName} onUploaded={refresh} version={version} />

      <div className="app-choice-grid">
        <ChoiceCard
          onClick={() => setRateBuildUpOpen(true)}
          icon="calculator"
          title="Rate build up"
          description="Pricing template"
          iconClassName="app-icon-tile--emerald"
        />
        <ChoiceCard
          onClick={() => setPricingFileOpen(true)}
          icon="file-spreadsheet"
          title="Pricing file"
          description="Material and fuel prices"
          iconClassName="app-icon-tile--amber"
        />
        <ChoiceCard
          onClick={() => setFuelAllocationOpen(true)}
          icon="fuel"
          title="Fuel allocation"
          description="Plant fuel presets"
          iconClassName="app-icon-tile--blue"
        />
        <ChoiceCard
          onClick={() => setLabourRatesOpen(true)}
          icon="users"
          title="Labour rates"
          description="Plant labour presets"
          iconClassName="app-icon-tile--violet"
        />
      </div>

      {rateBuildUpOpen ? (
        <ActualCostAnalysisView
          projectId={projectId}
          projectName={projectName}
          onClose={() => setRateBuildUpOpen(false)}
        />
      ) : null}

      {pricingFileOpen ? (
        <PricingFileView
          projectId={projectId}
          projectName={projectName}
          onClose={() => setPricingFileOpen(false)}
          onOpenFuel={() => {
            setPricingFileOpen(false)
            setFuelAllocationOpen(true)
          }}
          onOpenLabour={() => {
            setPricingFileOpen(false)
            setLabourRatesOpen(true)
          }}
        />
      ) : null}

      {fuelAllocationOpen ? (
        <FuelAllocationView
          projectId={projectId}
          projectName={projectName}
          onClose={() => setFuelAllocationOpen(false)}
        />
      ) : null}

      {labourRatesOpen ? (
        <LabourRatesView
          projectId={projectId}
          projectName={projectName}
          onClose={() => setLabourRatesOpen(false)}
        />
      ) : null}
    </div>
  )
}

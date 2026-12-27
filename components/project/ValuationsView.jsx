"use client"

import ChoiceCard from "@/components/project/ChoiceCard"
import { getDashboardHref, getValuationsProjectToDateHref } from "@/lib/projectRoutes"

const VALUATION_OPTIONS = [
  {
    view: "project-to-date",
    label: "Project to date",
    description: "From project start",
    icon: "hard-hat",
    href: getValuationsProjectToDateHref,
  },
  {
    view: "monthly-value",
    label: "Monthly valuations",
    description: "Monthly reports",
    icon: "calendar-days",
    href: (projectId) => getDashboardHref(projectId, "monthly-value"),
  },
  {
    view: "weekly-value",
    label: "Weekly valuations",
    description: "Weekly reports",
    icon: "calendar-range",
    href: (projectId) => getDashboardHref(projectId, "weekly-value"),
  },
  {
    view: "daily-value",
    label: "Daily valuations",
    description: "Daily reports",
    icon: "clock",
    href: (projectId) => getDashboardHref(projectId, "daily-value"),
  },
]

export default function ValuationsView({ projectId, projectName }) {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Valuations
        </p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName}
        </h1>
      </header>

      <div className="app-choice-grid">
        {VALUATION_OPTIONS.map((item) => (
          <ChoiceCard
            key={item.view}
            href={item.href(projectId)}
            icon={item.icon}
            title={item.label}
            description={item.description}
          />
        ))}
      </div>
    </div>
  )
}

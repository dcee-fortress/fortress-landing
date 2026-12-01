"use client"

import ChoiceCard from "@/components/project/ChoiceCard"
import Icon from "@/components/icon/icon"
import Link from "next/link"
import { getGoodsReceivedDailyHref, getQsSchedulesHref } from "@/lib/projectRoutes"

const MATERIAL_SCHEDULE_MODULES = [
  {
    key: "received",
    href: getGoodsReceivedDailyHref,
    icon: "fuel",
    title: "Fuel consumed",
    description:
      "Daily fuel consumed files — open a day to view or enter quantities. Created automatically from 26 Oct 2026",
  },
]

export default function MaterialSchedulesView({ projectId, projectName }) {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getQsSchedulesHref(projectId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to QS Schedules
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Fuel schedule
        </p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-2xl text-sm text-zinc-500 sm:text-base">
          Open fuel consumed for project to date and daily files.
        </p>
      </header>

      <div className="app-choice-grid">
        {MATERIAL_SCHEDULE_MODULES.map((item) => (
          <ChoiceCard
            key={item.key}
            href={item.href(projectId)}
            icon={item.icon}
            title={item.title}
            description={item.description}
            prefetch={false}
            hardNav
          />
        ))}
      </div>
    </div>
  )
}

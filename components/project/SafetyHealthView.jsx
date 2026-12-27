"use client"

import ChoiceCard from "@/components/project/ChoiceCard"
import {
  getPersonalProtectiveEquipmentHref,
  getPpeRegistersHref,
  getSafetyReportsHref,
} from "@/lib/projectRoutes"

const SAFETY_HEALTH_OPTIONS = [
  {
    key: "ppe-registers",
    label: "Registers",
    description: "Staff and plant files",
    icon: "list",
    href: getPpeRegistersHref,
  },
  {
    key: "ppe",
    label: "Personal protective equipment",
    description: "Received and issued",
    icon: "hard-hat",
    href: getPersonalProtectiveEquipmentHref,
  },
  {
    key: "safety-reports",
    label: "Safety reports",
    description: "Inspection and incidents",
    icon: "shield",
    href: getSafetyReportsHref,
  },
]

export default function SafetyHealthView({ projectId, projectName }) {
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Safety and Health
        </p>
        <h1
          className="text-3xl font-semibold tracking-tight text-zinc-900"
          suppressHydrationWarning
        >
          {projectName}
        </h1>
      </header>

      <div className="app-choice-grid">
        {SAFETY_HEALTH_OPTIONS.map((item) => (
          <ChoiceCard
            key={item.key}
            href={item.href(projectId)}
            icon={item.icon}
            title={item.label}
            description={item.description}
            iconClassName="app-icon-tile--blue"
          />
        ))}
      </div>
    </div>
  )
}

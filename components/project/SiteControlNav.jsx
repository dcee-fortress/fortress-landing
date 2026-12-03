"use client"

import Link from "next/link"
import {
  getCeoDashboardsHref,
  getCeoFuelHref,
  getCeoMaterialsOverviewHref,
  getCeoWorkersHref,
  getMaterialRegisterHref,
  getMaterialSiteProjectHref,
} from "@/lib/projectRoutes"

const ITEMS = [
  { key: "valuations", label: "Project to date valuations", href: getCeoDashboardsHref },
  { key: "materials", label: "Material analysis", href: getCeoMaterialsOverviewHref },
  { key: "planned", label: "Material planned", href: (projectId) => getMaterialRegisterHref(projectId, "request") },
  { key: "received", label: "Material received", href: (projectId) => getMaterialRegisterHref(projectId, "received") },
  { key: "on-site", label: "Material on site", href: getMaterialSiteProjectHref },
  { key: "workers", label: "Workers on site", href: getCeoWorkersHref },
  { key: "fuel", label: "Fuel consumed", href: getCeoFuelHref },
]

export default function SiteControlNav({ projectId, active }) {
  return (
    <nav className="no-print flex flex-wrap gap-2" aria-label="Site control">
      {ITEMS.map((item) => {
        const current = item.key === active
        return (
          <Link
            key={item.key}
            href={item.href(projectId)}
            prefetch={false}
            aria-current={current ? "page" : undefined}
            className={
              current
                ? "rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white"
                : "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
            }
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}

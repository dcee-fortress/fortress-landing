"use client"

import Link from "next/link"
import {
  getCeoDashboardsHref,
  getCeoProjectStatusHref,
  getCeoWeeklyValuationsHref,
} from "@/lib/projectRoutes"

const ITEMS = [
  { key: "valuations", label: "Project to date valuations", href: getCeoDashboardsHref },
  { key: "weekly", label: "Weekly valuations", href: getCeoWeeklyValuationsHref },
  { key: "status", label: "Project to date status", href: getCeoProjectStatusHref },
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

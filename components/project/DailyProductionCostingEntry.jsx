"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useHasHydrated } from "@/hooks/useHasHydrated"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import {
  deleteActivityDraft,
  listCostingActivities,
  listSavedCostingActivities,
  loadActivityDraft,
  saveActivityDraft,
} from "@/lib/dailyProductionCosting"
import { calculateResourceLine, sumActivityCost } from "@/lib/dailyProductionCostingMath.mjs"
import {
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
} from "@/lib/plantCostCalculations"
import { getQsOverviewFileHref } from "@/lib/qsOverview"

const COLUMNS = [
  { key: "activityDescription", label: "Activity description" },
  { key: "plantName", label: "Plant name" },
  { key: "fuelAllocated", label: "Fuel allocated (litres)" },
  { key: "fuelPrice", label: "Fuel price" },
  { key: "fuelCost", label: "Fuel cost" },
  { key: "workedHours", label: "Worked hours" },
  { key: "standingHours", label: "Standing hours" },
  { key: "plantHire", label: "Plant hire" },
  { key: "plantCost", label: "Plant cost" },
  { key: "laborCost", label: "Labour cost" },
  { key: "materialDescription", label: "Material description" },
  { key: "materialUnit", label: "Unit" },
  { key: "materialQty", label: "Material qty" },
  { key: "unitPrice", label: "Unit price" },
  { key: "materialCost", label: "Material cost" },
  { key: "totalCost", label: "Total cost" },
  { key: "unit", label: "Unit" },
  { key: "production", label: "Daily production" },
]

function money(value) {
  if (value == null || value === "") return "—"
  return formatMaterialCurrencyAmount(value)
}

function plain(value) {
  if (value == null || String(value).trim() === "") return "—"
  return String(value)
}

function NumberField({ label, value, onChange }) {
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      value={value ?? ""}
      onChange={(event) => onChange(event.target.value)}
      className="w-full min-w-[4.5rem] rounded border border-zinc-300 bg-white px-2 py-1.5 text-right text-sm tabular-nums text-zinc-900 outline-none ring-sky-500 focus:ring-2"
    />
  )
}

export default function DailyProductionCostingEntry({ projectId, dayId }) {
  const hasHydrated = useHasHydrated()
  const { version, refresh } = useProjectData()
  const [activityKey, setActivityKey] = useState("")
  const [draft, setDraft] = useState(null)
  const saveTimer = useRef(null)
  const pendingRef = useRef(null)

  function flushPending() {
    const next = pendingRef.current
    if (!next) return
    pendingRef.current = null
    saveActivityDraft(projectId, dayId, next)
    refresh()
  }

  useEffect(() => {
    return () => {
      window.clearTimeout(saveTimer.current)
      if (pendingRef.current) saveActivityDraft(projectId, dayId, pendingRef.current)
    }
  }, [projectId, dayId])

  const activities = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return listCostingActivities(projectId)
  }, [hasHydrated, projectId, version])

  const savedActivities = useMemo(() => {
    void version
    if (!hasHydrated) return []
    return listSavedCostingActivities(projectId, dayId)
  }, [hasHydrated, projectId, dayId, version])

  const lines = useMemo(
    () => (draft?.lines ?? []).map((line) => calculateResourceLine(line)),
    [draft]
  )
  const activityTotal = sumActivityCost(lines)

  function openActivity(key) {
    window.clearTimeout(saveTimer.current)
    flushPending()
    setActivityKey(key)
    setDraft(key ? loadActivityDraft(projectId, dayId, key) : null)
  }

  function persist(next) {
    setDraft(next)
    pendingRef.current = next
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(flushPending, 350)
  }

  function updateLine(lineId, field, value) {
    if (!draft) return
    persist({
      ...draft,
      lines: draft.lines.map((line) => (line.id === lineId ? { ...line, [field]: value } : line)),
    })
  }

  function updateProduction(value) {
    if (!draft) return
    persist({ ...draft, production: value })
  }

  function clearActivity() {
    if (!draft) return
    window.clearTimeout(saveTimer.current)
    pendingRef.current = null
    deleteActivityDraft(projectId, dayId, draft.key)
    setDraft(loadActivityDraft(projectId, dayId, draft.key))
    refresh()
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-300 bg-white p-4 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-zinc-900">Daily valuations entry</h2>
          <p className="max-w-3xl text-sm text-zinc-500">
            Choose the activity. Plant names, material descriptions, fuel price, plant hire, and unit
            price load from Rate build-up. Enter fuel allocated, worked and standing hours, labour,
            material quantity, and daily production once. Costs calculate automatically.
          </p>
        </div>
        <Link
          href={getQsOverviewFileHref(projectId, "daily", dayId)}
          className="text-sm font-medium text-zinc-600 underline-offset-2 hover:text-zinc-900 hover:underline"
        >
          Head QS margin table
        </Link>
      </div>

      {hasHydrated && activities.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-300 px-4 py-6 text-sm text-zinc-500">
          No Rate build-up activities yet. Build the activity rates first, then come back to enter
          this day.
        </p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <label className="block min-w-[16rem] flex-1 text-sm font-medium text-zinc-700">
            Activity description
            <select
              value={activityKey}
              onChange={(event) => openActivity(event.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900"
            >
              <option value="">Select an activity</option>
              {activities.map((activity) => (
                <option key={activity.key} value={activity.key}>
                  {activity.activityDescription}
                </option>
              ))}
            </select>
          </label>
          {draft ? (
            <button
              type="button"
              onClick={clearActivity}
              className="rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Clear this activity
            </button>
          ) : null}
        </div>
      )}

      {savedActivities.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {savedActivities.map((activity) => (
            <button
              key={activity.key}
              type="button"
              onClick={() => openActivity(activity.key)}
              className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ${
                activity.key === activityKey
                  ? "bg-zinc-900 text-white ring-zinc-900"
                  : "bg-white text-zinc-700 ring-zinc-300 hover:bg-zinc-50"
              }`}
            >
              {activity.activityDescription}
            </button>
          ))}
        </div>
      ) : null}

      {draft ? (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-lg border border-zinc-200">
            <table className="min-w-[1680px] border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-900 text-white">
                  {COLUMNS.map((column) => (
                    <th key={column.key} className="border border-zinc-700 px-2 py-2 text-left font-semibold">
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={line.id || index} className="align-top">
                    {index === 0 ? (
                      <td
                        rowSpan={lines.length}
                        className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-sm text-zinc-900"
                      >
                        {draft.activityDescription}
                      </td>
                    ) : null}
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2">{plain(line.plantName)}</td>
                    <td className="border border-zinc-200 px-1 py-1">
                      <NumberField
                        label={`Fuel allocated for ${line.plantName || "row"}`}
                        value={line.fuelAllocated}
                        onChange={(value) => updateLine(line.id, "fuelAllocated", value)}
                      />
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.fuelPrice)}
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.fuelCost)}
                    </td>
                    <td className="border border-zinc-200 px-1 py-1">
                      <NumberField
                        label={`Worked hours for ${line.plantName || "row"}`}
                        value={line.workedHours}
                        onChange={(value) => updateLine(line.id, "workedHours", value)}
                      />
                    </td>
                    <td className="border border-zinc-200 px-1 py-1">
                      <NumberField
                        label={`Standing hours for ${line.plantName || "row"}`}
                        value={line.standingHours}
                        onChange={(value) => updateLine(line.id, "standingHours", value)}
                      />
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.plantHire)}
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.plantCost)}
                    </td>
                    <td className="border border-zinc-200 px-1 py-1">
                      <NumberField
                        label={`Labour cost for ${line.plantName || line.materialDescription || "row"}`}
                        value={line.laborCost}
                        onChange={(value) => updateLine(line.id, "laborCost", value)}
                      />
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2">
                      {plain(line.materialDescription)}
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2">{plain(line.materialUnit)}</td>
                    <td className="border border-zinc-200 px-1 py-1">
                      <NumberField
                        label={`Material quantity for ${line.materialDescription || "row"}`}
                        value={line.materialQty}
                        onChange={(value) => updateLine(line.id, "materialQty", value)}
                      />
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.unitPrice)}
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right tabular-nums">
                      {money(line.materialCost)}
                    </td>
                    <td className="border border-zinc-200 bg-zinc-50 px-2 py-2 text-right font-medium tabular-nums">
                      {money(line.totalCost)}
                    </td>
                    {index === 0 ? (
                      <>
                        <td
                          rowSpan={lines.length}
                          className="border border-zinc-200 bg-zinc-50 px-2 py-2"
                        >
                          {plain(draft.unit)}
                        </td>
                        <td rowSpan={lines.length} className="border border-zinc-200 px-1 py-1">
                          <NumberField
                            label="Daily production"
                            value={draft.production}
                            onChange={updateProduction}
                          />
                        </td>
                      </>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-zinc-600">
            Activity total cost{" "}
            <span className="font-semibold tabular-nums text-zinc-900">
              {activityTotal == null ? "—" : formatMaterialCurrencyAmount(activityTotal)}
            </span>
            . Fuel cost = allocated × price. Plant cost = (worked + standing) × hire. Material cost =
            qty × price. Daily production is{" "}
            {draft.production === "" ? "not entered" : formatMaterialAmount(Number(draft.production) || 0)}.
          </p>
        </div>
      ) : null}
    </section>
  )
}

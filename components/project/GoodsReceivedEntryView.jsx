"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import CellHoverCard, { useCellHoverCard } from "@/components/project/CellHoverCard"
import EntryUndoButton from "@/components/project/EntryUndoButton"
import FormulaAmountInput from "@/components/project/FormulaAmountInput"
import TableExportButtons from "@/components/project/TableExportButtons"
import MemoryTextInput from "@/components/project/MemoryTextInput"
import { useEntryUndo } from "@/lib/useEntryUndo"
import { buildCellHistory, searchCellHistory } from "@/lib/cellHistory"
import {
  GOODS_RECEIVED_COLUMNS,
  createGoodsReceivedRow,
  getGoodsReceivedHistoryRows,
  getGoodsReceivedRows,
  withGoodsReceivedTotals,
  getGoodsReceivedDailyFile,
  saveGoodsReceivedRows,
} from "@/lib/goodsReceived"
import { getGoodsAcquiredHistoryRows } from "@/lib/goodsAcquired"
import {
  formatMaterialUnitPriceAmount,
  parsePlantCostAmount,
} from "@/lib/plantCostCalculations"
import { extractFuelName, FUEL_NAMES } from "@/lib/fuelNames"
import { getGoodsReceivedDailyFileHref } from "@/lib/projectRoutes"
import { useProjects } from "@/components/project/ProjectsProvider"

function formatUnitPriceInput(value) {
  if (value === "" || value === null || value === undefined) return ""
  const text = String(value)
  if (/^-?\d*\.?\d*$/.test(text)) return text
  const parsed = parsePlantCostAmount(text)
  return parsed === null ? text : String(parsed)
}

const HOVER_LABELS = GOODS_RECEIVED_COLUMNS.map((column) =>
  column.key === "description" ? null : column.label
)

const GOODS_MEMORY_KEYS = ["description", "unit", "quantity", "unitPrice"]

export default function GoodsReceivedEntryView({ projectId, projectName, dayId }) {
  const { version } = useProjects()
  const file = getGoodsReceivedDailyFile(projectId, dayId)
  const dayLabel = file?.label || dayId
  const [rows, setRows] = useState([])
  const [saveState, setSaveState] = useState("saved")
  const saveTimerRef = useRef(0)
  const rowsRef = useRef([])
  const hover = useCellHoverCard()
  const { canUndo, trackBeforeChange, undo, clear: clearUndo } = useEntryUndo()

  const savedHistoryRows = useMemo(() => {
    void version
    return [
      ...getGoodsReceivedHistoryRows(projectId, dayId),
      ...getGoodsAcquiredHistoryRows(projectId),
    ]
  }, [dayId, projectId, version])

  const history = useMemo(
    () => buildCellHistory([...savedHistoryRows, ...rows], GOODS_MEMORY_KEYS),
    [rows, savedHistoryRows]
  )

  const suggestFor = (row, key) => (query) =>
    searchCellHistory(history, key, {
      query,
      description: key === "description" ? "" : row.description,
    })

  const loadRows = useCallback(() => {
    clearUndo()
    setRows(getGoodsReceivedRows(projectId, dayId))
  }, [dayId, projectId, clearUndo])

  useEffect(() => {
    loadRows()
  }, [loadRows])

  useEffect(() => {
    rowsRef.current = rows
  }, [rows])

  const persist = useCallback(
    async (nextRows) => {
      setSaveState("saving")
      try {
        await saveGoodsReceivedRows(projectId, dayId, nextRows)
        setSaveState("saved")
      } catch {
        setSaveState("error")
      }
    },
    [dayId, projectId]
  )

  const schedulePersist = useCallback(
    (nextRows) => {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = window.setTimeout(() => {
        void persist(nextRows)
      }, 450)
    },
    [persist]
  )

  useEffect(() => {
    const flush = () => {
      window.clearTimeout(saveTimerRef.current)
      void saveGoodsReceivedRows(projectId, dayId, rowsRef.current)
    }
    window.addEventListener("pagehide", flush)
    window.addEventListener("beforeunload", flush)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush()
    })
    return () => {
      window.clearTimeout(saveTimerRef.current)
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("beforeunload", flush)
    }
  }, [dayId, projectId])

  function commitRows(updater, { immediate = false, sessionKey = null } = {}) {
    setRows((current) => {
      trackBeforeChange(current, sessionKey)
      const draft = typeof updater === "function" ? updater(current) : updater
      const next = withGoodsReceivedTotals(draft)
      if (immediate) {
        void persist(next)
      } else {
        schedulePersist(next)
      }
      return next
    })
    setSaveState(immediate ? "saving" : "pending")
  }

  function updateRowFields(rowId, patch) {
    const sessionKey = `${rowId}:${Object.keys(patch).sort().join(",")}`
    commitRows(
      (current) => current.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
      { sessionKey }
    )
  }

  function updateRow(rowId, key, value) {
    updateRowFields(rowId, { [key]: value })
  }

  function addRow() {
    commitRows((current) => [...current, createGoodsReceivedRow()], { immediate: true })
  }

  function deleteRow(rowId) {
    commitRows((current) => {
      const next = current.filter((row) => row.id !== rowId)
      return next.length > 0 ? next : [createGoodsReceivedRow()]
    }, { immediate: true })
  }

  function handleUndo() {
    const previous = undo()
    if (!previous) return
    const next = withGoodsReceivedTotals(previous)
    setRows(next)
    void persist(next)
  }

  const dayTotal =
    rows.reduce((sum, row) => sum + (Number(row.totalCost) || 0), 0)

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link
          href={getGoodsReceivedDailyFileHref(projectId, dayId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to daily dashboard
        </Link>
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
          Fuel consumed entry
        </p>
        <h1
          suppressHydrationWarning
          className="text-2xl font-semibold tracking-tight text-zinc-900 sm:text-3xl lg:text-4xl"
        >
          {projectName || "Project"}
        </h1>
        <p className="max-w-3xl text-sm text-zinc-500 sm:text-base">
          {dayLabel} · Fuel name is Blend, Petrol, or Diesel. Total cost = quantity
          of fuel consumed × unit price.
        </p>
      </header>

      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Fuel consumed entry table</h2>
            <p className="text-sm text-zinc-500">
              Day total {formatMaterialUnitPriceAmount(dayTotal)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <EntryUndoButton canUndo={canUndo} onUndo={handleUndo} />
            <TableExportButtons
              columns={GOODS_RECEIVED_COLUMNS}
              rows={rows}
              title={`Fuel consumed entry · ${dayLabel}`}
              projectName={projectName}
              filename={`fuel-consumed-entry-${dayId}`}
            />
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">
              {saveState === "saving"
                ? "Saving…"
                : saveState === "pending"
                  ? "Editing…"
                  : saveState === "error"
                    ? "Save failed"
                    : "Saved"}
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full border-collapse text-sm">
            <thead>
              <tr className="bg-zinc-50 text-left text-xs font-semibold uppercase tracking-wide text-zinc-500">
                {GOODS_RECEIVED_COLUMNS.map((column) => (
                  <th
                    key={column.key}
                    className={`border-b border-zinc-200 px-3 py-3 ${
                      column.align === "right" ? "text-right" : "text-left"
                    }`}
                  >
                    {column.label}
                  </th>
                ))}
                <th className="border-b border-zinc-200 px-3 py-3 text-right"> </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-zinc-100 align-top"
                  {...hover.bindRow(row.description, HOVER_LABELS)}
                >
                  <td className="px-3 py-2">
                    <select
                      aria-label="Fuel name"
                      value={extractFuelName(row.description)}
                      onChange={(event) => updateRow(row.id, "description", event.target.value)}
                      className="w-full min-w-[14rem] rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-500/15"
                    >
                      <option value="">
                        {String(row.description || "").trim() && !extractFuelName(row.description)
                          ? `${String(row.description).trim()} — choose Blend, Petrol, or Diesel`
                          : "Select fuel"}
                      </option>
                      {FUEL_NAMES.map((fuel) => (
                        <option key={fuel.key} value={fuel.label}>
                          {fuel.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <MemoryTextInput
                      value={row.unit}
                      suggest={suggestFor(row, "unit")}
                      onChange={(value) => updateRow(row.id, "unit", value)}
                      placeholder="Unit"
                      className="w-full min-w-[5rem] rounded-md border border-zinc-200 px-2 py-1.5 text-sm outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-500/15"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <FormulaAmountInput
                      ariaLabel="Quantity of fuel consumed"
                      value={row.quantity}
                      formula={row.quantityFormula}
                      minWidthClass="min-w-[6rem]"
                      suggest={suggestFor(row, "quantity")}
                      onChange={(value, formula) =>
                        updateRowFields(row.id, { quantity: value, quantityFormula: formula })
                      }
                    />
                  </td>
                  <td className="px-3 py-2">
                    <MemoryTextInput
                      inputMode="decimal"
                      value={formatUnitPriceInput(row.unitPrice)}
                      suggest={suggestFor(row, "unitPrice")}
                      onChange={(value) => updateRow(row.id, "unitPrice", value)}
                      placeholder="0"
                      className="w-full min-w-[7rem] rounded-md border border-zinc-200 px-2 py-1.5 text-right text-sm outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-500/15"
                    />
                  </td>
                  <td className="px-3 py-2 text-right font-medium text-zinc-900">
                    {formatMaterialUnitPriceAmount(row.totalCost)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      aria-label="Delete row"
                      onClick={() => deleteRow(row.id)}
                      className="inline-flex rounded-md p-1.5 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Icon name="trash-2" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-zinc-50 font-semibold text-zinc-900">
                <td className="px-3 py-3" colSpan={4}>
                  Day total cost
                </td>
                <td className="px-3 py-3 text-right">
                  {formatMaterialUnitPriceAmount(dayTotal)}
                </td>
                <td className="px-3 py-3" />
              </tr>
            </tfoot>
          </table>
          <CellHoverCard card={hover.card} onClose={hover.close} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
          >
            <Icon name="plus" size={16} />
            Add row
          </button>
          <p className="text-xs text-zinc-500">
            Entries save as you type. Quantity accepts formulas like =12*4 or =(5+3)/2. Total cost
            updates automatically.
          </p>
        </div>
      </section>
    </div>
  )
}

"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import EntryUndoButton from "@/components/project/EntryUndoButton"
import FormulaAmountInput from "@/components/project/FormulaAmountInput"
import Icon from "@/components/icon/icon"
import MemoryTextInput from "@/components/project/MemoryTextInput"
import { formatMaterialAmount, formatMaterialUnitPriceAmount } from "@/lib/plantCostCalculations"
import {
  createMaterialAnalysisRow,
  getMaterialAnalysisEntryRows,
  prepareMaterialAnalysisRow,
  saveMaterialAnalysisEntryRows,
} from "@/lib/materialAnalysisEntry"
import { useEntryUndo } from "@/lib/useEntryUndo"

const INPUT_CLASS =
  "w-full min-w-[8rem] rounded-md border border-zinc-200 px-2 py-1.5 text-sm outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-500/15"

function MoneyCell({ value }) {
  return (
    <p className="px-2 py-2 text-right text-sm font-medium tabular-nums text-zinc-900">
      {formatMaterialUnitPriceAmount(value)}
    </p>
  )
}

function QtyCell({ value }) {
  return (
    <p className="px-2 py-2 text-right text-sm font-medium tabular-nums text-zinc-900">
      {formatMaterialAmount(value)}
    </p>
  )
}

export default function MaterialAnalysisEntryView({ projectId, dayId, dayLabel }) {
  const [rows, setRows] = useState([])
  const [saveState, setSaveState] = useState("saved")
  const saveTimerRef = useRef(0)
  const rowsRef = useRef([])
  const canFlushRef = useRef(false)
  const { canUndo, trackBeforeChange, undo, clear: clearUndo } = useEntryUndo()

  const loadRows = useCallback(() => {
    canFlushRef.current = false
    clearUndo()
    setRows(getMaterialAnalysisEntryRows(projectId, dayId))
  }, [clearUndo, dayId, projectId])

  useEffect(() => {
    loadRows()
  }, [loadRows])

  useEffect(() => {
    rowsRef.current = rows
    canFlushRef.current = true
  }, [rows])

  const persist = useCallback(
    async (nextRows) => {
      setSaveState("saving")
      try {
        await saveMaterialAnalysisEntryRows(projectId, dayId, nextRows)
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
      if (!canFlushRef.current) return
      void saveMaterialAnalysisEntryRows(projectId, dayId, rowsRef.current)
    }
    window.addEventListener("pagehide", flush)
    return () => {
      flush()
      window.removeEventListener("pagehide", flush)
    }
  }, [dayId, projectId])

  function commitRows(updater, { immediate = false, sessionKey = null } = {}) {
    setRows((current) => {
      trackBeforeChange(current, sessionKey)
      const draft = typeof updater === "function" ? updater(current) : updater
      const next = draft.map((row) => prepareMaterialAnalysisRow(row))
      if (immediate) void persist(next)
      else schedulePersist(next)
      return next
    })
    setSaveState(immediate ? "saving" : "pending")
  }

  function updateRow(rowId, patch) {
    const sessionKey = `${rowId}:${Object.keys(patch).sort().join(",")}`
    commitRows(
      (current) => current.map((row) => (row.id === rowId ? { ...row, ...patch } : row)),
      { sessionKey }
    )
  }

  function handleUndo() {
    const previous = undo()
    if (!previous) return
    const next = previous.map((row) => prepareMaterialAnalysisRow(row))
    setRows(next)
    void persist(next)
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
        <div>
          <h2 className="text-base font-semibold text-zinc-900">Material analysis entry</h2>
          <p className="text-sm text-zinc-500">
            {dayLabel} · Planned cost, received cost, and used cost are quantity × unit price.
            Quantity left in the storeroom is received minus used.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <EntryUndoButton canUndo={canUndo} onUndo={handleUndo} />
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
        <table className="min-w-[1680px] border-collapse text-sm">
          <thead>
            <tr className="bg-zinc-50 text-left text-xs font-semibold uppercase tracking-wide text-zinc-500">
              <th className="border-b border-zinc-200 px-3 py-3">Description</th>
              <th className="border-b border-zinc-200 px-3 py-3">Supplier</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Quantity of material planned</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Unit price</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Planned cost</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Quantity of material received</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Cost of material received</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Quantity of material used</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Cost of material used</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Quantity of material left in storeroom</th>
              <th className="border-b border-zinc-200 px-3 py-3 text-right">Cost of material left in storeroom</th>
              <th className="border-b border-zinc-200 px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-zinc-100 align-top">
                <td className="px-3 py-2">
                  <MemoryTextInput
                    value={row.description}
                    onChange={(value) => updateRow(row.id, { description: value })}
                    placeholder="Description"
                    className={INPUT_CLASS}
                  />
                </td>
                <td className="px-3 py-2">
                  <MemoryTextInput
                    value={row.supplier}
                    onChange={(value) => updateRow(row.id, { supplier: value })}
                    placeholder="Supplier"
                    className={INPUT_CLASS}
                  />
                </td>
                <td className="px-3 py-2">
                  <FormulaAmountInput
                    ariaLabel="Quantity of material planned"
                    value={row.plannedQty}
                    formula={row.plannedQtyFormula}
                    minWidthClass="min-w-[6rem]"
                    onChange={(value, formula) =>
                      updateRow(row.id, { plannedQty: value, plannedQtyFormula: formula })
                    }
                  />
                </td>
                <td className="px-3 py-2">
                  <FormulaAmountInput
                    ariaLabel="Unit price"
                    value={row.unitPrice}
                    formula={row.unitPriceFormula}
                    minWidthClass="min-w-[6rem]"
                    onChange={(value, formula) =>
                      updateRow(row.id, { unitPrice: value, unitPriceFormula: formula })
                    }
                  />
                </td>
                <td className="px-3 py-2">
                  <MoneyCell value={row.plannedCost} />
                </td>
                <td className="px-3 py-2">
                  <FormulaAmountInput
                    ariaLabel="Quantity of material received"
                    value={row.receivedQty}
                    formula={row.receivedQtyFormula}
                    minWidthClass="min-w-[6rem]"
                    onChange={(value, formula) =>
                      updateRow(row.id, { receivedQty: value, receivedQtyFormula: formula })
                    }
                  />
                </td>
                <td className="px-3 py-2">
                  <MoneyCell value={row.receivedCost} />
                </td>
                <td className="px-3 py-2">
                  <FormulaAmountInput
                    ariaLabel="Quantity of material used"
                    value={row.usedQty}
                    formula={row.usedQtyFormula}
                    minWidthClass="min-w-[6rem]"
                    onChange={(value, formula) =>
                      updateRow(row.id, { usedQty: value, usedQtyFormula: formula })
                    }
                  />
                </td>
                <td className="px-3 py-2">
                  <MoneyCell value={row.usedCost} />
                </td>
                <td className="px-3 py-2">
                  <QtyCell value={row.leftQty} />
                </td>
                <td className="px-3 py-2">
                  <MoneyCell value={row.leftCost} />
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    aria-label="Delete row"
                    onClick={() =>
                      commitRows(
                        (current) => {
                          const next = current.filter((item) => item.id !== row.id)
                          return next.length > 0 ? next : [createMaterialAnalysisRow()]
                        },
                        { immediate: true }
                      )
                    }
                    className="inline-flex rounded-md p-1.5 text-zinc-400 transition hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Icon name="trash-2" size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="border-t border-zinc-200 px-4 py-3 sm:px-5">
        <button
          type="button"
          onClick={() =>
            commitRows((current) => [...current, createMaterialAnalysisRow()], { immediate: true })
          }
          className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800"
        >
          <Icon name="plus" size={16} />
          Add row
        </button>
      </div>
    </section>
  )
}

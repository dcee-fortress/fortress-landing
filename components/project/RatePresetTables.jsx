"use client"

import { useRef, useState } from "react"
import Icon from "@/components/icon/icon"
import MaterialScheduleFormulaCell from "@/components/project/MaterialScheduleFormulaCell"
import {
  readFuelAllocationRows,
  readLabourRateRows,
  refreshPricingFileFromRateBuildUp,
  saveFuelAllocationRows,
  saveLabourRateRows,
  savePricingFileRows,
} from "@/lib/ratePresets"
import { commitFormulaInput } from "@/lib/materialScheduleFormulas"

function emptyPricingRow() {
  return {
    id: `price-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description: "",
    price: "",
    priceFormula: "",
    kind: "material",
  }
}

function emptyFuelRow() {
  return {
    id: `fuel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    plantName: "",
    fuelAllocated: "",
    fuelAllocatedFormula: "",
  }
}

function emptyLabourRow() {
  return {
    id: `labour-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    plantName: "",
    laborCost: "",
    laborCostFormula: "",
  }
}

function PresetTable({
  projectId,
  projectName,
  title,
  hint,
  columns,
  rows,
  onChange,
  onAdd,
  onClose,
  extraActions = null,
}) {
  const [selected, setSelected] = useState(null)
  const [draft, setDraft] = useState(null)

  const selectedColumn = selected ? columns.find((column) => column.key === selected.columnKey) : null
  const selectedRow = selected ? rows[selected.rowIndex] : null
  const formulaKey = selectedColumn ? `${selectedColumn.key}Formula` : ""
  const barValue =
    draft !== null
      ? draft
      : selectedRow
        ? selectedRow[formulaKey] || selectedRow[selectedColumn.key] || ""
        : ""

  const commitBar = () => {
    if (!selected || !selectedColumn || draft === null) return
    const { value, formula } = commitFormulaInput(draft, Boolean(selectedColumn.numeric))
    onChange(selected.rowIndex, selectedColumn.key, value, formula)
    setDraft(null)
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-stretch justify-center bg-zinc-950/45 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && typeof onClose === "function") onClose()
      }}
    >
      <div className="flex h-dvh w-full max-w-[72rem] flex-col overflow-hidden rounded-none border-0 border-zinc-200 bg-white shadow-2xl sm:h-full sm:rounded-xl sm:border">
        <header className="flex shrink-0 flex-col gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2 sm:flex-row sm:items-start sm:justify-between sm:px-5 sm:py-3">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">{title}</p>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900 sm:text-2xl">{projectName}</h1>
            <p className="max-w-3xl text-sm text-zinc-500">{hint}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {extraActions}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
            >
              <Icon name="x" size={16} />
              Close
            </button>
          </div>
        </header>

        <div className="border-b border-zinc-200 bg-white px-4 py-3">
          <input
            type="text"
            value={barValue}
            onChange={(event) => {
              if (!selected) return
              setDraft(event.target.value)
            }}
            onBlur={commitBar}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                event.currentTarget.blur()
              }
            }}
            placeholder="Click a cell, then type a number or formula such as =3*4"
            className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-mono text-zinc-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
          <table className="w-full min-w-[28rem] border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-zinc-900 bg-zinc-900 text-left text-white">
                {columns.map((column) => (
                  <th
                    key={column.key}
                    className={`px-3 py-3 font-semibold ${column.align === "right" ? "text-right" : "text-left"}`}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={row.id || rowIndex} className="border-b border-zinc-200">
                  {columns.map((column) => (
                    <td key={column.key} className="px-3 py-2 align-top">
                      <MaterialScheduleFormulaCell
                        projectId={projectId}
                        description={row.description || row.plantName || title}
                        columnKey={column.key}
                        rawValue={row[column.key] ?? ""}
                        formulaValue={row[`${column.key}Formula`] ?? ""}
                        align={column.align}
                        numeric={column.numeric}
                        wrapText={!column.numeric}
                        columnLabel={column.label}
                        isSelected={selected?.rowIndex === rowIndex && selected?.columnKey === column.key}
                        onSelect={() => {
                          setSelected({ rowIndex, columnKey: column.key })
                          setDraft(null)
                        }}
                        onLiveChange={setDraft}
                        onChange={(value, formula) => onChange(rowIndex, column.key, value, formula)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50 px-4 py-3">
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            <Icon name="plus" size={16} />
            Add line
          </button>
          <p className="text-sm text-zinc-500">Every cell accepts a number or a formula.</p>
        </div>
      </div>
    </div>
  )
}

export function PricingFileView({ projectId, projectName, onClose, onOpenFuel, onOpenLabour }) {
  const [rows, setRows] = useState(() => refreshPricingFileFromRateBuildUp(projectId))
  const rowsRef = useRef(rows)

  const persist = (next) => {
    rowsRef.current = next
    setRows(next)
    savePricingFileRows(projectId, next, { apply: true })
  }

  const updateCell = (rowIndex, key, value, formula) => {
    const next = rowsRef.current.map((row, index) =>
      index === rowIndex
        ? {
            ...row,
            [key]: value,
            [`${key}Formula`]: formula || "",
            edited: key === "price" ? true : row.edited,
          }
        : row
    )
    persist(next)
  }

  return (
    <PresetTable
      projectId={projectId}
      projectName={projectName}
      title="Pricing file"
      hint="Materials and fuel come from Rate build-up. A price change here updates Rate build-up and Valuations entry, then the rates recalculate."
      columns={[
        { key: "description", label: "Material description", align: "left" },
        { key: "price", label: "Material Price", align: "right", numeric: true },
      ]}
      rows={rows}
      onChange={updateCell}
      onAdd={() => persist([...rowsRef.current, emptyPricingRow()])}
      onClose={onClose}
      extraActions={
        <>
          <button
            type="button"
            onClick={onOpenFuel}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            Fuel allocation
          </button>
          <button
            type="button"
            onClick={onOpenLabour}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-100"
          >
            Labour rates
          </button>
        </>
      }
    />
  )
}

export function FuelAllocationView({ projectId, projectName, onClose }) {
  const [rows, setRows] = useState(() => readFuelAllocationRows(projectId, { persistSeed: true }))
  const rowsRef = useRef(rows)
  const previousRef = useRef(rows)

  const persist = (next) => {
    const previous = previousRef.current
    rowsRef.current = next
    setRows(next)
    saveFuelAllocationRows(projectId, next, previous)
    previousRef.current = next
  }

  return (
    <PresetTable
      projectId={projectId}
      projectName={projectName}
      title="Fuel allocation"
      hint="These plant fuel quantities are the Fortress presets. Change them here at any time. Valuations entry can still use a different quantity for that day."
      columns={[
        { key: "plantName", label: "Plant name", align: "left" },
        { key: "fuelAllocated", label: "Fuel allocation", align: "right", numeric: true },
      ]}
      rows={rows}
      onChange={(rowIndex, key, value, formula) => {
        persist(
          rowsRef.current.map((row, index) =>
            index === rowIndex ? { ...row, [key]: value, [`${key}Formula`]: formula || "" } : row
          )
        )
      }}
      onAdd={() => persist([...rowsRef.current, emptyFuelRow()])}
      onClose={onClose}
    />
  )
}

export function LabourRatesView({ projectId, projectName, onClose }) {
  const [rows, setRows] = useState(() => readLabourRateRows(projectId, { persistSeed: true }))
  const rowsRef = useRef(rows)
  const previousRef = useRef(rows)

  const persist = (next) => {
    const previous = previousRef.current
    rowsRef.current = next
    setRows(next)
    saveLabourRateRows(projectId, next, previous)
    previousRef.current = next
  }

  return (
    <PresetTable
      projectId={projectId}
      projectName={projectName}
      title="Labour rates"
      hint="These labour rates are the presets from Rate build-up. Change them here at any time. Valuations entry can still type a different labour cost for that day."
      columns={[
        { key: "plantName", label: "Plant name", align: "left" },
        { key: "laborCost", label: "Labour rate", align: "right", numeric: true },
      ]}
      rows={rows}
      onChange={(rowIndex, key, value, formula) => {
        persist(
          rowsRef.current.map((row, index) =>
            index === rowIndex ? { ...row, [key]: value, [`${key}Formula`]: formula || "" } : row
          )
        )
      }}
      onAdd={() => persist([...rowsRef.current, emptyLabourRow()])}
      onClose={onClose}
    />
  )
}

"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import Icon from "@/components/icon/icon"
import ActivityDescriptionInput from "@/components/project/ActivityDescriptionInput"
import CellHoverCard from "@/components/project/CellHoverCard"
import EntryUndoButton from "@/components/project/EntryUndoButton"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import FormulaSuggestionMenu from "@/components/project/FormulaSuggestionMenu"
import MaterialScheduleFormulaCell from "@/components/project/MaterialScheduleFormulaCell"
import MemoryTextInput from "@/components/project/MemoryTextInput"
import { useProjectData } from "@/components/project/ProjectDataProvider"
import { buildCellHistory, searchCellHistory } from "@/lib/cellHistory"
import {
  MATERIAL_SCHEDULE_COLUMNS,
  MATERIAL_SCHEDULE_TYPES,
  getMaterialScheduleColumns,
  usesSimplifiedValuationEntry,
  copyYesterdayValuationTemplate,
  createMaterialRow,
  deleteValuationEntryRow,
  formatMaterialScheduleDisplayValue,
  formatMaterialScheduleResolvedValue,
  getHourlyDashboardHref,
  getMaterialFormulaFieldKey,
  getMaterialScheduleHistoryRows,
  getMaterialRawFieldKey,
  normalizeMaterialScheduleRows,
  readMaterialScheduleEditorRows,
  saveMaterialScheduleRows,
  writeMaterialScheduleDraftRows,
  getActivityDescriptionsForSlot,
} from "@/lib/materialSchedule"
import {
  commitFormulaInput,
  draftFormulaInput,
  getMaterialFormulaHelpText,
} from "@/lib/materialScheduleFormulas"
import {
  harvestMaterialFormulasFromRows,
  rememberMaterialFormula,
  searchMaterialFormulaSuggestions,
} from "@/lib/materialFormulaMemory"
import { listRateBuildUpResourceLines } from "@/lib/dailyProductionCosting"
import {
  defaultFuelAllocated,
  defaultLaborCost,
  fuelAllocationForPlant,
  labourRateForPlant,
  listRateBuildUpPlantNames,
} from "@/lib/ratePresets"
import { sortSlots } from "@/lib/dailySlots"
import { formatMaterialCurrencyAmount, formatMaterialAmount } from "@/lib/plantCostCalculations"
import {
  getAllBoqItemNames,
  getProjectBoqs,
  normalizeBoqDescription,
} from "@/lib/boqData"
import { useEntryUndo } from "@/lib/useEntryUndo"

const MATERIAL_MEMORY_KEYS = ["details", "plantName", "unit"]

/**
 * Local BOQ matcher defined in this file so Webpack cannot throw
 * ReferenceError: findBoqItemForDescription is not defined.
 */
function matchBoqItemForActivityDescription(projectId, description, source = null) {
  const items = getProjectBoqs(projectId).flatMap((boq) => boq.items ?? [])
  if (items.length === 0) return null

  const needle = normalizeBoqDescription(description)
  const sourceBoqItemId = source?.boqItemId ? String(source.boqItemId) : ""
  if (source?.boqId && sourceBoqItemId) {
    const byId = items.find(
      (item) =>
        String(item.boqId ?? "") === String(source.boqId) &&
        String(item.boqItemId ?? item.id ?? "") === sourceBoqItemId
    )
    if (byId && (!needle || normalizeBoqDescription(byId.itemName) === needle)) return byId
  }

  if (!needle) return null
  return items.find((item) => normalizeBoqDescription(item.itemName) === needle) ?? null
}

/** Prefer an already-resolved selection payload from ActivityDescriptionInput. */
function boqItemFromSelection(selectedBoqItem, fallbackText = "") {
  if (!selectedBoqItem || typeof selectedBoqItem !== "object") return null
  const itemName = String(
    selectedBoqItem.itemName || selectedBoqItem.value || fallbackText || ""
  ).trim()
  const boqId = String(selectedBoqItem.boqId ?? "").trim()
  const boqItemId = String(selectedBoqItem.boqItemId || selectedBoqItem.id || "").trim()
  if (!itemName) return null
  if (!boqId && !boqItemId) return null
  return {
    itemName,
    boqId,
    boqItemId,
    id: boqItemId,
    itemNo: selectedBoqItem.itemNo ?? "",
    unit: selectedBoqItem.unit ?? "",
  }
}

function rowsSnapshotEqual(left, right) {
  if (left === right) return true
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    // Circular / oversized row graphs must not blow the call stack during compare.
    return false
  }
}

/** First resource row of an activity shows the BOQ description. Later plant rows stay blank. */
function isFirstActivityRow(rows, rowIndex) {
  const row = rows[rowIndex]
  if (!row || row.isGroupTotal) return false
  if (!row.resourceGroupId) return true
  for (let index = rowIndex - 1; index >= 0; index -= 1) {
    const previous = rows[index]
    if (previous?.resourceGroupId !== row.resourceGroupId) return true
    if (!previous?.isGroupTotal) return false
  }
  return true
}

function loadMaterialScheduleRows(projectId, dayId, slotId, scheduleType) {
  return readMaterialScheduleEditorRows(projectId, dayId, slotId, scheduleType)
}

function MaterialScheduleEditor({
  projectId,
  projectName,
  dayId,
  dayLabel,
  slotId,
  slotLabel,
  scheduleType,
}) {
  const { saveSlotsForDay, getSlotsForDay, version } = useProjectData()
  const schedule = MATERIAL_SCHEDULE_TYPES[scheduleType]
  const simplifiedEntry = usesSimplifiedValuationEntry(dayId)
  const scheduleColumns = getMaterialScheduleColumns(dayId)
  const hasEditedRef = useRef(false)
  const rowsRef = useRef([])
  const [rows, setRows] = useState(() =>
    loadMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
  )
  const [savedMessage, setSavedMessage] = useState("")
  const [selectedCell, setSelectedCell] = useState(null)
  const [liveDraft, setLiveDraft] = useState(null)
  const [formulaBarMenuOpen, setFormulaBarMenuOpen] = useState(false)
  const [formulaBarDismissed, setFormulaBarDismissed] = useState(false)
  const [formulaBarActiveIndex, setFormulaBarActiveIndex] = useState(0)
  const [formulaBarRect, setFormulaBarRect] = useState(null)
  const [hoverCard, setHoverCard] = useState(null)
  const [ratesReady, setRatesReady] = useState(false)
  const closeHoverCard = useCallback(() => setHoverCard(null), [])
  const { canUndo, trackBeforeChange, endEditSession, undo } = useEntryUndo({
    storageKey: `${projectId}::${dayId}::${slotId}::${scheduleType}`,
  })
  rowsRef.current = rows

  const savedHistoryRows = useMemo(() => {
    void version
    return getMaterialScheduleHistoryRows(projectId)
  }, [projectId, version])

  const plantNames = useMemo(() => {
    void version
    return listRateBuildUpPlantNames(projectId)
  }, [projectId, version])

  const activitySuggestions = useMemo(() => {
    return [
      ...getAllBoqItemNames(projectId),
      ...getActivityDescriptionsForSlot(projectId, dayId, slotId),
      ...savedHistoryRows.map((row) => row.activityDescription),
    ]
  }, [projectId, dayId, slotId, savedHistoryRows])

  const cellHistory = useMemo(
    () => buildCellHistory([...savedHistoryRows, ...rows], MATERIAL_MEMORY_KEYS, "activityDescription"),
    [rows, savedHistoryRows]
  )

  const suggestFor = (row, key) => (query) =>
    searchCellHistory(cellHistory, key, {
      query,
      description: row.activityDescription,
      showAllWhenEmpty: true,
      limit: 200,
    })

  // Draft + publish: dashboards / site report / fuel allocated read the published store.
  const persistDraft = useCallback(
    (nextRows = rowsRef.current) => {
      writeMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType, nextRows, {
        edited: true,
      })
    },
    [projectId, dayId, slotId, scheduleType]
  )

  const publishRows = useCallback(
    (nextRows = rowsRef.current) => {
      writeMaterialScheduleDraftRows(projectId, dayId, slotId, scheduleType, nextRows, {
        edited: true,
      })
      saveMaterialScheduleRows(projectId, dayId, slotId, scheduleType, nextRows)
      try {
        saveSlotsForDay(dayId, sortSlots(getSlotsForDay(dayId)))
      } catch {
        /* slots optional — schedule rows still publish */
      }
    },
    [projectId, dayId, slotId, scheduleType, saveSlotsForDay, getSlotsForDay]
  )

  useEffect(() => {
    setRatesReady(true)
  }, [])

  useEffect(() => {
    hasEditedRef.current = false
    const loaded = loadMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
    setRows(loaded)
    setSavedMessage("")
    setSelectedCell(null)
    setFormulaBarMenuOpen(false)
    setFormulaBarDismissed(false)

    const harvest = () => {
      harvestMaterialFormulasFromRows(projectId, loaded, MATERIAL_SCHEDULE_COLUMNS)
    }
    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(harvest, { timeout: 1500 })
      return () => window.cancelIdleCallback(idleId)
    }
    const timeoutId = window.setTimeout(harvest, 0)
    return () => window.clearTimeout(timeoutId)
  }, [projectId, dayId, slotId, scheduleType])

  useEffect(() => {
    if (hasEditedRef.current) return

    const nextRows = loadMaterialScheduleRows(projectId, dayId, slotId, scheduleType)
    setRows((current) => (rowsSnapshotEqual(current, nextRows) ? current : nextRows))
  }, [version, projectId, dayId, slotId, scheduleType])

  useEffect(() => {
    if (!hasEditedRef.current) return undefined

    const timeoutId = window.setTimeout(() => {
      publishRows(rowsRef.current)
      setSavedMessage("Saved automatically — dashboards and site report updated.")
    }, 350)

    return () => window.clearTimeout(timeoutId)
  }, [publishRows, rows])

  useEffect(() => {
    const flush = () => {
      if (!hasEditedRef.current) return
      publishRows(rowsRef.current)
    }

    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush()
    }

    window.addEventListener("pagehide", flush)
    window.addEventListener("beforeunload", flush)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      flush()
      window.removeEventListener("pagehide", flush)
      window.removeEventListener("beforeunload", flush)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [publishRows])

  const markEdited = () => {
    hasEditedRef.current = true
  }

  const resolvedRows = useMemo(
    () => normalizeMaterialScheduleRows(rows, ratesReady ? projectId : null, dayId),
    [rows, projectId, dayId, ratesReady]
  )
  const grandTotal = resolvedRows.reduce((sum, row) => sum + (row.totalCost ?? 0), 0)
  const allowableCostTotal = resolvedRows.reduce((sum, row) => sum + (row.allowableCost ?? 0), 0)
  const billCostTotal = resolvedRows.reduce((sum, row) => sum + (row.billCost ?? 0), 0)
  const actualCostTotal = resolvedRows.reduce((sum, row) => sum + (row.actualCost ?? 0), 0)
  const productionTotal = resolvedRows.reduce(
    (sum, row) => sum + (row.resolvedProduction ?? 0),
    0
  )

  const updateRow = useCallback((rowIndex, field, value, formula = "", selectedBoqItem = null) => {
    hasEditedRef.current = true
    setSavedMessage("")
    let nextValue = value
    let boqLink = null

    if (field === "activityDescription") {
      // Valuations entry: only persist descriptions that exist on the uploaded BOQ.
      const cleared = !String(value ?? "").trim()
      if (cleared) {
        nextValue = ""
        boqLink = {
          boqId: undefined,
          boqItemId: undefined,
          billNo: "",
          unit: "",
        }
      } else {
        const fromSelection = boqItemFromSelection(selectedBoqItem, value)
        const fromLookup =
          fromSelection ||
          matchBoqItemForActivityDescription(
            projectId,
            value,
            selectedBoqItem ?? rowsRef.current[rowIndex]
          )
        if (!fromLookup) return
        nextValue = fromLookup.itemName
        boqLink = {
          boqId: fromLookup.boqId,
          boqItemId: fromLookup.boqItemId || fromLookup.id,
          billNo: String(fromLookup.itemNo ?? "").trim(),
          // Unit always comes from the matched BOQ line.
          unit: String(fromLookup.unit ?? "").trim(),
        }
      }
    }

    const formulaField = getMaterialFormulaFieldKey(field)
    // Track undo BEFORE setRows so setDepth is never nested inside the updater.
    trackBeforeChange(rowsRef.current, `${rowIndex}:${field}`)

    if (field === "activityDescription" && simplifiedEntry) {
      const currentRow = rowsRef.current[rowIndex]
      const groupId = currentRow?.resourceGroupId || currentRow?.id
      if (!String(nextValue).trim()) {
        setRows((current) => {
          const next = current
            .filter((row, index) => index === rowIndex || row.resourceGroupId !== groupId)
            .map((row) =>
              row.id === currentRow?.id
                ? {
                    ...row,
                    activityDescription: "",
                    boqId: "",
                    boqItemId: "",
                    billNo: "",
                    unit: "",
                    plantName: "",
                    materialDescription: "",
                    materialUnit: "",
                    unitPrice: "",
                    plantHire: "",
                    resourceGroupId: "",
                  }
                : row
            )
          rowsRef.current = next
          return next
        })
        return
      }

      const lines = listRateBuildUpResourceLines(projectId, nextValue).filter(
        (line) => String(line.plantName || "").trim() || String(line.materialDescription || "").trim()
      )
      const sourceLines = lines.length
        ? lines
        : [{ plantName: "", fuelPrice: "", plantHire: "", materialDescription: "", materialUnit: "", unitPrice: "", activityUnit: "" }]
      const leaderId = currentRow?.id || `mat-${Date.now()}`
      const activityUnit = String(sourceLines[0]?.activityUnit || boqLink?.unit || "").trim()
      const seeds = sourceLines.map((line, index) => ({
        ...createMaterialRow(nextValue, dayId),
        id: index === 0 ? leaderId : `mat-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
        resourceGroupId: leaderId,
        sourceRowId: line.sourceRowId || "",
        isGroupTotal: false,
        activityDescription: nextValue,
        ...(boqLink || {}),
        plantName: line.plantName || "",
        fuelPrice: line.fuelPrice != null && String(line.fuelPrice).trim() !== "" ? String(line.fuelPrice) : "",
        plantHire: line.plantHire != null && String(line.plantHire).trim() !== "" ? String(line.plantHire) : "",
        materialDescription: line.materialDescription || "",
        materialUnit: line.materialUnit || "",
        unitPrice: line.unitPrice != null && String(line.unitPrice).trim() !== "" ? String(line.unitPrice) : "",
        fuelAllocated: defaultFuelAllocated(
          projectId,
          line.plantName,
          line.fuelAllocated,
          line.fuelAllocatedFormula
        ).value,
        fuelAllocatedFormula: defaultFuelAllocated(
          projectId,
          line.plantName,
          line.fuelAllocated,
          line.fuelAllocatedFormula
        ).formula,
        laborCost: defaultLaborCost(projectId, line.plantName, line.laborCost, line.laborCostFormula)
          .value,
        laborCostFormula: defaultLaborCost(
          projectId,
          line.plantName,
          line.laborCost,
          line.laborCostFormula
        ).formula,
        materialQty: "",
        production: "",
        unit: "",
      }))
      seeds.push({
        ...createMaterialRow(nextValue, dayId),
        id: `${leaderId}-total`,
        resourceGroupId: leaderId,
        isGroupTotal: true,
        activityDescription: nextValue,
        ...(boqLink || {}),
        unit: activityUnit,
        production: currentRow?.production || "",
        plantName: "",
        fuelAllocated: "",
        fuelPrice: "",
        plantHire: "",
        laborCost: "",
        materialDescription: "",
        materialUnit: "",
        materialQty: "",
        unitPrice: "",
      })

      setRows((current) => {
        let insertAt = current.length
        const kept = []
        current.forEach((row, index) => {
          const inGroup = index === rowIndex || (groupId && row.resourceGroupId === groupId)
          if (inGroup) {
            if (insertAt === current.length) insertAt = kept.length
            return
          }
          kept.push(row)
        })
        const next = [...kept.slice(0, insertAt), ...seeds, ...kept.slice(insertAt)]
        rowsRef.current = next
        return next
      })
      return
    }

    setRows((current) => {
      const next = current.map((row, index) => {
        if (index !== rowIndex) return row
        const updated = {
          ...row,
          ...(boqLink || null),
          [field]: nextValue,
          [formulaField]: formula,
        }
        if (field !== "plantName" || !simplifiedEntry) return updated
        const previousPlant = String(row.plantName ?? "").trim()
        const previousFuel = fuelAllocationForPlant(projectId, previousPlant)
        const previousLabour = labourRateForPlant(projectId, previousPlant)
        const nextFuel = defaultFuelAllocated(projectId, nextValue, "", "")
        const nextLabour = defaultLaborCost(projectId, nextValue, "", "")
        const fuelText = String(row.fuelAllocatedFormula || row.fuelAllocated || "").trim()
        const labourText = String(row.laborCostFormula || row.laborCost || "").trim()
        const fuelWasPreset =
          !fuelText ||
          fuelText === String(previousFuel.formula || previousFuel.value || "").trim()
        const labourWasPreset =
          !labourText ||
          labourText === String(previousLabour.formula || previousLabour.value || "").trim()
        return {
          ...updated,
          fuelAllocated: fuelWasPreset ? nextFuel.value : row.fuelAllocated,
          fuelAllocatedFormula: fuelWasPreset ? nextFuel.formula : row.fuelAllocatedFormula,
          laborCost: labourWasPreset ? nextLabour.value : row.laborCost,
          laborCostFormula: labourWasPreset ? nextLabour.formula : row.laborCostFormula,
        }
      })
      rowsRef.current = next
      return next
    })
  }, [projectId, dayId, simplifiedEntry, trackBeforeChange])

  const addRow = () => {
    markEdited()
    setSavedMessage("")
    trackBeforeChange(rowsRef.current)
    setRows((current) => {
      const next = [...current, createMaterialRow("", dayId)]
      rowsRef.current = next
      return next
    })
  }

  const deleteRow = (rowId) => {
    markEdited()
    setSavedMessage("")
    trackBeforeChange(rowsRef.current)
    setRows((current) => {
      const next = deleteValuationEntryRow(current, rowId)
      rowsRef.current = next
      return next
    })
    setSelectedCell(null)
    setLiveDraft(null)
  }

  const handleUndo = useCallback(() => {
    const previous = undo()
    if (!previous) return
    hasEditedRef.current = true
    setSavedMessage("")
    endEditSession()
    rowsRef.current = previous
    setRows(previous)
    setSelectedCell(null)
    setLiveDraft(null)
  }, [undo, endEditSession])

  const handleCopyYesterday = () => {
    const copied = copyYesterdayValuationTemplate(projectId, dayId, slotId, scheduleType)
    if (!copied.length) {
      setSavedMessage("No valuations from yesterday to copy.")
      return
    }
    trackBeforeChange(rowsRef.current)
    hasEditedRef.current = false
    rowsRef.current = copied
    setRows(copied)
    setSelectedCell(null)
    setLiveDraft(null)
    setSavedMessage("Yesterday’s template is on this page. Save to use it as today’s valuations.")
  }

  const handleSave = async () => {
    try {
      await Promise.all([
        Promise.resolve(saveMaterialScheduleRows(projectId, dayId, slotId, scheduleType, rows)),
        Promise.resolve(saveSlotsForDay(dayId, sortSlots(getSlotsForDay(dayId)))),
      ])
      hasEditedRef.current = false
      setSavedMessage(
        `${schedule.label} saved. Dashboards and site report now include this day.`
      )
    } catch (error) {
      setSavedMessage(
        error instanceof Error ? error.message : "Could not save to Postgres. Cache was not updated."
      )
    }
  }

  const exportToPdf = async (mode = "download") => {
    const { exportMaterialSchedulePdf } = await import("@/lib/materialSchedulePdf")
    await exportMaterialSchedulePdf({
      projectName,
      dayLabel,
      slotLabel,
      scheduleLabel: schedule.label,
      dayId,
      slotId,
      rows: resolvedRows,
      grandTotal,
      productionTotal,
      mode,
    })
  }

  const selectedColumnLabel = selectedCell
    ? scheduleColumns.find((column) => column.key === selectedCell.columnKey)?.label ?? ""
    : ""

  const selectedFieldKey = selectedCell ? getMaterialRawFieldKey(selectedCell.columnKey) : ""
  const selectedFormulaKey = selectedCell ? getMaterialFormulaFieldKey(selectedFieldKey) : ""

  const selectedFormulaValue =
    selectedCell && rows[selectedCell.rowIndex]
      ? rows[selectedCell.rowIndex][selectedFormulaKey] ?? ""
      : ""

  const selectedRawValue =
    selectedCell && rows[selectedCell.rowIndex]
      ? rows[selectedCell.rowIndex][selectedFieldKey] ?? ""
      : ""

  const formulaBarValue =
    liveDraft !== null
      ? liveDraft
      : selectedFormulaValue || selectedRawValue

  const commitFormulaBar = () => {
    if (!selectedCell || liveDraft === null) return
    const column = scheduleColumns.find((item) => item.key === selectedCell.columnKey)
    if (!column || column.key === "activityDescription" || column.key === "details") {
      updateRow(selectedCell.rowIndex, getMaterialRawFieldKey(selectedCell.columnKey), liveDraft, "")
      setLiveDraft(null)
      return
    }

    const fieldKey = getMaterialRawFieldKey(selectedCell.columnKey)
    const { value, formula } = commitFormulaInput(liveDraft, Boolean(column.numeric))
    updateRow(selectedCell.rowIndex, fieldKey, value, formula)
    rememberMaterialFormula({
      projectId,
      description: rowsRef.current[selectedCell.rowIndex]?.activityDescription ?? "",
      columnKey: column.key,
      columnLabel: column.label,
      formula: formula || liveDraft,
    })
    setLiveDraft(null)
    setFormulaBarMenuOpen(false)
  }

  const selectedColumn = selectedCell
    ? scheduleColumns.find((column) => column.key === selectedCell.columnKey)
    : null

  const selectedRowDescription = selectedCell
    ? String(rows[selectedCell.rowIndex]?.activityDescription ?? "")
    : ""

  const formulaBarSuggestions = useMemo(() => {
    if (
      formulaBarDismissed ||
      !formulaBarMenuOpen ||
      !selectedCell ||
      !selectedColumn ||
      selectedColumn.key === "activityDescription" ||
      selectedColumn.key === "details"
    ) {
      return []
    }

    return searchMaterialFormulaSuggestions({
      projectId,
      description: selectedRowDescription,
      columnKey: selectedColumn.key,
      query: String(formulaBarValue ?? ""),
      limit: 8,
    })
  }, [
    formulaBarDismissed,
    formulaBarMenuOpen,
    formulaBarValue,
    projectId,
    selectedCell,
    selectedColumn,
    selectedRowDescription,
  ])

  const formulaBarHighlightedIndex = Math.min(
    formulaBarActiveIndex,
    Math.max(0, formulaBarSuggestions.length - 1)
  )

  const applyFormulaBarSuggestion = (formula) => {
    if (!selectedCell || !selectedColumn) return
    const text = String(formula ?? "").trim()
    hasEditedRef.current = true
    setSavedMessage("")
    setLiveDraft(text)
    const fieldKey = getMaterialRawFieldKey(selectedColumn.key)
    const { value, formula: nextFormula } = draftFormulaInput(text)
    updateRow(selectedCell.rowIndex, fieldKey, value, nextFormula)
    rememberMaterialFormula({
      projectId,
      description: selectedRowDescription,
      columnKey: selectedColumn.key,
      columnLabel: selectedColumn.label,
      formula: text,
    })
    setFormulaBarMenuOpen(false)
    setFormulaBarDismissed(true)
  }

  const selectedResultDisplay = (() => {
    if (!selectedCell || !selectedColumn) return ""

    if (selectedFormulaValue && selectedRawValue) {
      return formatMaterialScheduleDisplayValue(selectedColumn.key, selectedRawValue)
    }

    if (selectedColumn.computed && String(selectedRawValue).trim() === "") {
      const resolvedRow = resolvedRows[selectedCell.rowIndex]
      if (resolvedRow) {
        return formatMaterialScheduleResolvedValue(resolvedRow, selectedColumn.key)
      }
    }

    return ""
  })()

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Link
          href={getHourlyDashboardHref(projectId, dayId)}
          className="inline-flex items-center gap-1 text-sm font-medium text-zinc-500 transition hover:text-zinc-800"
        >
          <Icon name="arrow-left" size={16} />
          Back to hourly dashboards
        </Link>

        <header className="space-y-1">
          <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">
            Valuations entry · {schedule.label}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-zinc-900">{projectName}</h1>
          <p className="text-sm text-zinc-500">
            {dayLabel} · {slotLabel}
            {simplifiedEntry
              ? " · Plant rows and material rows roll in from Rate build-up. The Total row holds total cost, unit and daily production. That total cost is the actual cost. Actual rate = total cost ÷ production. Production 0 and cost 0 is 0. Production 0 and cost above 0 is N/A in red."
              : " · Enter numbers or formulas with figures only, such as =3*4. The answer appears in the cell and is used in rate analysis and the hourly dashboard."}
          </p>
        </header>
      </div>

      <section className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-sm">
        <div className="sticky top-[var(--app-header-height)] z-30 flex flex-wrap items-start justify-between gap-3 border-b border-zinc-200 bg-zinc-50 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">{schedule.label} Valuations entry</h2>
            <p className="mt-1 text-sm text-zinc-500">
              {simplifiedEntry
                ? "Each activity brings in its plant and material rows from Rate build-up, including material description and unit. Enter quantities on those rows. Total cost, unit and daily production are on the Total row."
                : getMaterialFormulaHelpText()}
            </p>
          </div>
          <EntryUndoButton canUndo={canUndo} onUndo={handleUndo} />
        </div>

        <div className="border-b border-zinc-200 bg-white px-6 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-md bg-zinc-900 px-2 py-1 text-xs font-semibold text-white">
              {selectedCell
                ? `${selectedColumnLabel} · Row ${selectedCell.rowIndex + 1}`
                : "Formula"}
            </span>
            <div className="relative min-w-[16rem] flex-1">
            <input
              type="text"
              inputMode="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="enter"
              value={formulaBarValue}
              onFocus={(event) => {
                const text = String(formulaBarValue ?? "")
                setFormulaBarRect(event.currentTarget.getBoundingClientRect())
                setFormulaBarDismissed(false)
                setFormulaBarMenuOpen(text.trim().startsWith("="))
              }}
              onChange={(event) => {
                if (!selectedCell) return
                const text = event.target.value
                setFormulaBarRect(event.currentTarget.getBoundingClientRect())
                hasEditedRef.current = true
                setLiveDraft(text)
                setSavedMessage("")
                setFormulaBarDismissed(false)
                setFormulaBarMenuOpen(text.trim().startsWith("="))
                setFormulaBarActiveIndex(0)
                const column = scheduleColumns.find(
                  (item) => item.key === selectedCell.columnKey
                )
                if (!column) return
                const fieldKey = getMaterialRawFieldKey(column.key)
                if (column.key === "activityDescription" || column.key === "details") {
                  updateRow(selectedCell.rowIndex, fieldKey, text, "")
                  return
                }
                const { value, formula } = draftFormulaInput(text)
                updateRow(selectedCell.rowIndex, fieldKey, value, formula)
              }}
              onBlur={commitFormulaBar}
              onKeyDown={(event) => {
                if (formulaBarMenuOpen && formulaBarSuggestions.length > 0) {
                  if (event.key === "ArrowDown") {
                    event.preventDefault()
                    setFormulaBarActiveIndex((current) =>
                      Math.min(current + 1, formulaBarSuggestions.length - 1)
                    )
                    return
                  }

                  if (event.key === "ArrowUp") {
                    event.preventDefault()
                    setFormulaBarActiveIndex((current) => Math.max(current - 1, 0))
                    return
                  }

                  if (event.key === "Tab" && formulaBarSuggestions[formulaBarHighlightedIndex]) {
                    event.preventDefault()
                    applyFormulaBarSuggestion(formulaBarSuggestions[formulaBarHighlightedIndex].formula)
                    return
                  }

                  if (event.key === "x" || event.key === "X") {
                    event.preventDefault()
                    setFormulaBarMenuOpen(false)
                    setFormulaBarDismissed(true)
                    return
                  }

                  if (event.key === "Escape") {
                    event.preventDefault()
                    setFormulaBarMenuOpen(false)
                    setFormulaBarDismissed(true)
                    return
                  }
                }

                if (event.key === "Enter") {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
              }}
              placeholder="Click a cell, then type a number or formula such as =3*4"
              className="w-full rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-mono text-zinc-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
            {formulaBarMenuOpen ? (
              <FormulaSuggestionMenu
                rect={formulaBarRect}
                suggestions={formulaBarSuggestions}
                activeIndex={formulaBarHighlightedIndex}
                onHover={setFormulaBarActiveIndex}
                onSelect={applyFormulaBarSuggestion}
                onDismiss={() => {
                  setFormulaBarMenuOpen(false)
                  setFormulaBarDismissed(true)
                }}
              />
            ) : null}
            </div>
            {selectedResultDisplay ? (
              <span className="text-sm font-bold tabular-nums text-zinc-900">
                Result: {selectedResultDisplay}
              </span>
            ) : null}
          </div>
        </div>

        <div className="overflow-x-auto px-6 py-6">
          <table
            className={`w-full border-collapse text-sm ${
              simplifiedEntry ? "min-w-[1800px]" : "min-w-[1400px]"
            }`}
          >
            <thead>
              <tr className="border-b-2 border-zinc-900 bg-zinc-900 text-left text-white">
                {scheduleColumns.map((column) => (
                  <th
                    key={column.key}
                    className={`px-3 py-3 font-semibold ${
                      column.align === "left" ? "text-left" : "text-right"
                    }`}
                  >
                    {column.label}
                  </th>
                ))}
                <th className="px-3 py-3 text-right font-semibold"> </th>
              </tr>
            </thead>
            <tbody>
              {rows.length > 0 ? (
                rows.map((row, rowIndex) => {
                  const resolvedRow = resolvedRows[rowIndex]
                  return (
                  <tr key={`${row.id}-${rowIndex}`} className="border-b border-zinc-200 align-top">
                    {scheduleColumns.map((column) => {
                      const fieldKey = getMaterialRawFieldKey(column.key)
                      const formulaKey = getMaterialFormulaFieldKey(fieldKey)
                      const rawValue = row[fieldKey] ?? ""
                      const formulaValue = row[formulaKey] ?? ""
                      const resolvedDisplay = resolvedRow
                        ? formatMaterialScheduleResolvedValue(resolvedRow, column.key)
                        : ""
                      const hasMeaningfulAutoValue =
                        Boolean(resolvedDisplay) &&
                        resolvedDisplay !== "—" &&
                        resolvedDisplay !== "$0.00" &&
                        resolvedDisplay !== "0.00"
                      const showAutoValue =
                        column.computed &&
                        String(rawValue).trim() === "" &&
                        hasMeaningfulAutoValue

                      const showsHoverCard =
                        column.key !== "date" && column.key !== "activityDescription"

                      return (
                        <td
                          key={column.key}
                          onMouseEnter={
                            showsHoverCard
                              ? (event) =>
                                  setHoverCard({
                                    rect: event.currentTarget.getBoundingClientRect(),
                                    description: String(row.activityDescription ?? "").trim(),
                                    columnLabel: column.label,
                                  })
                              : undefined
                          }
                          onMouseLeave={showsHoverCard ? closeHoverCard : undefined}
                          className={`px-3 py-3 align-top whitespace-normal break-words [overflow-wrap:anywhere] ${
                            column.key === "activityDescription" || column.key === "details"
                              ? "min-w-[12rem] max-w-[22rem]"
                              : column.key === "plantName" || column.key === "materialDescription"
                                ? "min-w-[10rem] max-w-[16rem]"
                                : column.key === "unit" || column.key === "materialUnit"
                                  ? "min-w-[4.5rem] max-w-[8rem]"
                                  : ""
                          }`}
                        >
                          {column.key === "billNo" ? (
                            simplifiedEntry && !row.isGroupTotal && !isFirstActivityRow(rows, rowIndex) ? (
                              <div className="px-2 py-1.5 text-sm text-zinc-400">—</div>
                            ) : (
                              <div
                                className="px-2 py-1.5 text-sm text-zinc-900"
                                title="Bill number comes from the BOQ"
                              >
                                {String(row.billNo ?? "").trim() || "—"}
                              </div>
                            )
                          ) : column.key === "activityDescription" ? (
                            simplifiedEntry && row.isGroupTotal ? (
                              <div className="px-2 py-1.5 text-sm font-semibold text-zinc-900">Total</div>
                            ) : simplifiedEntry && !isFirstActivityRow(rows, rowIndex) ? (
                              <div className="px-2 py-1.5 text-sm text-zinc-400">—</div>
                            ) : simplifiedEntry && String(rawValue).trim() ? (
                              <div
                                className="min-w-[12rem] max-w-[22rem] whitespace-pre-wrap break-words rounded bg-zinc-50 px-2 py-1.5 text-sm leading-snug text-zinc-900 [overflow-wrap:anywhere]"
                                title="Bill description comes from the BOQ"
                              >
                                {String(rawValue).trim()}
                              </div>
                            ) : (
                            <ActivityDescriptionInput
                              projectId={projectId}
                              dayId={dayId}
                              slotId={slotId}
                              value={rawValue}
                              sourceItem={row}
                              extraDescriptions={activitySuggestions}
                              boqOnly
                              onChange={(value, selectedBoqItem) =>
                                updateRow(rowIndex, fieldKey, value, "", selectedBoqItem)
                              }
                            />
                            )
                          ) : column.key === "details" ? (
                            <MemoryTextInput
                              multiline
                              rows={2}
                              inputMode="text"
                              autoCorrect="off"
                              autoCapitalize="sentences"
                              enterKeyHint="enter"
                              value={rawValue}
                              suggest={suggestFor(row, "details")}
                              suggestOnFocus
                              openBelow
                              onChange={(value) => updateRow(rowIndex, fieldKey, value)}
                              placeholder="Add row details"
                              className="w-full resize-y rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm leading-snug text-zinc-900 break-words whitespace-pre-wrap outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                            />
                          ) : simplifiedEntry &&
                            row.isGroupTotal &&
                            column.key !== "unit" &&
                            column.key !== "production" &&
                            column.key !== "totalCost" &&
                            column.key !== "actualRate" ? (
                            <div className="px-2 py-1.5 text-sm text-zinc-400">—</div>
                          ) : simplifiedEntry &&
                            !row.isGroupTotal &&
                            row.resourceGroupId &&
                            (column.key === "totalCost" ||
                              column.key === "unit" ||
                              column.key === "production" ||
                              column.key === "actualRate") ? (
                            <div className="px-2 py-1.5 text-right text-sm text-zinc-400">—</div>
                          ) : simplifiedEntry && column.key === "plantName" ? (
                            <div className="min-w-[10rem]">
                              <input
                                list={`valuation-plants-${projectId}`}
                                value={rawValue}
                                onChange={(event) =>
                                  updateRow(rowIndex, fieldKey, event.target.value, "")
                                }
                                placeholder="Plant name"
                                className="w-full rounded-md border border-zinc-200 bg-white px-2 py-1.5 text-sm text-zinc-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                              />
                            </div>
                          ) : simplifiedEntry &&
                            (column.key === "materialDescription" ||
                              column.key === "materialUnit") ? (
                            <div
                              className="min-w-[8rem] max-w-[16rem] whitespace-pre-wrap break-words rounded bg-zinc-50 px-2 py-1.5 text-sm leading-snug text-zinc-800 [overflow-wrap:anywhere]"
                              title="Rolls from Rate build-up for this activity"
                            >
                              {String(rawValue).trim() || "—"}
                            </div>
                          ) : simplifiedEntry &&
                            (column.key === "fuelPrice" || column.key === "unitPrice") ? (
                            <div
                              className="rounded bg-zinc-50 px-2 py-1.5 text-right text-sm tabular-nums text-zinc-800"
                              title="Rolls from Rate build-up for this activity"
                            >
                              {String(rawValue).trim()
                                ? formatMaterialCurrencyAmount(Number(String(rawValue).replace(/[^0-9.-]/g, "")))
                                : "—"}
                            </div>
                          ) : column.key === "unit" ? (
                            <div
                              className="max-w-[8rem] whitespace-pre-wrap break-words px-2 py-1.5 text-sm leading-snug text-zinc-900 [overflow-wrap:anywhere]"
                              title="Unit is taken automatically from the selected BOQ description"
                            >
                              {String(row[column.key] ?? row.unit ?? "").trim() || "—"}
                            </div>
                          ) : simplifiedEntry && column.computed ? (
                            <div
                              className={`px-2 py-1.5 text-right text-sm font-medium tabular-nums ${
                                column.key === "actualRate" && resolvedDisplay === "N/A"
                                  ? "font-semibold text-red-600"
                                  : "text-zinc-900"
                              }`}
                              title={
                                column.key === "actualRate"
                                  ? "Actual rate = total cost ÷ daily production. Production 0 and cost 0 is 0. Production 0 and cost above 0 is N/A."
                                  : column.key === "totalCost"
                                    ? "This total cost is the actual cost"
                                    : "Calculated from the quantities on this row"
                              }
                            >
                              {resolvedDisplay}
                            </div>
                          ) : (
                            <MaterialScheduleFormulaCell
                              projectId={projectId}
                              description={row.activityDescription}
                              columnKey={column.key}
                              rawValue={rawValue}
                              formulaValue={formulaValue}
                              fallbackDisplay={showAutoValue ? resolvedDisplay : ""}
                              formatDisplay={
                                column.numeric
                                  ? (value) =>
                                      formatMaterialScheduleDisplayValue(column.key, value)
                                  : undefined
                              }
                              align={column.align}
                              numeric={column.numeric}
                              wrapText={!column.numeric}
                              columnLabel={column.label}
                              suggest={
                                MATERIAL_MEMORY_KEYS.includes(column.key)
                                  ? suggestFor(row, column.key)
                                  : null
                              }
                              isSelected={
                                selectedCell?.rowIndex === rowIndex &&
                                selectedCell?.columnKey === column.key
                              }
                              onSelect={() => {
                                setSelectedCell({ rowIndex, columnKey: column.key })
                                setLiveDraft(null)
                              }}
                              onLiveChange={setLiveDraft}
                              onChange={(value, formula) =>
                                updateRow(rowIndex, fieldKey, value, formula)
                              }
                            />
                          )}
                        </td>
                      )
                    })}
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                          deleteRow(row.id)
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        aria-label={row.isGroupTotal ? "Delete this activity" : "Delete this row"}
                      >
                        <Icon name="trash-2" size={14} />
                        Delete
                      </button>
                    </td>
                  </tr>
                  )
                })
              ) : (
                <tr>
                  <td
                    colSpan={scheduleColumns.length + 1}
                    className="px-4 py-10 text-center text-zinc-500"
                  >
                    No lines yet. Add a row and start typing — entries save automatically.
                  </td>
                </tr>
              )}
              <tr className="border-t-2 border-zinc-900 bg-zinc-50 font-semibold">
                {simplifiedEntry ? (
                  <>
                    <td colSpan={14} className="px-3 py-4 text-zinc-900">
                      Grand total
                    </td>
                    <td className="px-3 py-4 text-right tabular-nums text-zinc-900">
                      {formatMaterialCurrencyAmount(grandTotal)}
                    </td>
                    <td />
                    <td className="px-3 py-4 text-right tabular-nums text-zinc-900">
                      {formatMaterialAmount(productionTotal)}
                    </td>
                    <td />
                    <td />
                  </>
                ) : (
                  <>
                    <td colSpan={MATERIAL_SCHEDULE_COLUMNS.length - 2} className="px-3 py-4 text-zinc-900">
                      Grand Total ({schedule.shortLabel})
                    </td>
                    <td className="px-3 py-4 text-right tabular-nums text-zinc-900">
                      {formatMaterialCurrencyAmount(grandTotal)}
                    </td>
                    <td className="px-3 py-4 text-right tabular-nums text-zinc-900">
                      {formatMaterialAmount(productionTotal)}
                    </td>
                    <td />
                  </>
                )}
              </tr>
            </tbody>
          </table>
          <CellHoverCard below card={hoverCard} onClose={closeHoverCard} />
          <datalist id={`valuation-plants-${projectId}`}>
            {plantNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 bg-zinc-50 px-6 py-4">
          <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100"
          >
            <Icon name="plus" size={16} />
            Add line
          </button>
          {simplifiedEntry ? (
            <button
              type="button"
              onClick={handleCopyYesterday}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100"
            >
              Copy yesterday
            </button>
          ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {savedMessage ? (
              <p className="text-sm font-medium text-emerald-700">{savedMessage}</p>
            ) : (
              <p className="text-sm text-zinc-500">
                {simplifiedEntry
                  ? "Choose a BOQ activity. Plant and material rows load from Rate build-up. Enter fuel, labour, material quantity and daily production. Costs calculate automatically."
                  : "This entry rolls onto later days you have not edited. Values save automatically to dashboards and site report."}
              </p>
            )}
            <ExportPdfButton
              onClick={() => exportToPdf("download")}
              onShareWhatsApp={() => exportToPdf("whatsapp")}
            />
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-2 rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800"
            >
              <Icon name="save" size={16} />
              Save
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}

export default function MaterialScheduleView(props) {
  const { projectId, dayId, slotId, scheduleType } = props

  return (
    <MaterialScheduleEditor
      key={`${projectId}-${dayId}-${slotId}-${scheduleType}`}
      {...props}
    />
  )
}

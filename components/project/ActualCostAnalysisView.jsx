"use client"

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import ActivityBillSearch, { scrollToActivityRow } from "@/components/project/ActivityBillSearch"
import EntryUndoButton from "@/components/project/EntryUndoButton"
import ExportPdfButton from "@/components/project/ExportPdfButton"
import Icon from "@/components/icon/icon"
import MaterialScheduleFormulaCell from "@/components/project/MaterialScheduleFormulaCell"
import RateBuildUpLibraryPanel from "@/components/project/RateBuildUpLibraryPanel"
import BoqHistoryMatchPanel from "@/components/project/BoqHistoryMatchPanel"
import { FuelAllocationView, PricingFileView } from "@/components/project/RatePresetTables"
import { shouldShowBoqHistoryMatch } from "@/lib/boqHistoryMatch"
import { subscribeGroveStore } from "@/lib/groveClientStore"
import { useEntryUndo } from "@/lib/useEntryUndo"
import {
  createGrandTotalRow,
  createPlantSubRow,
  emptyActualCostAnalysisRow,
  isGrandTotalRow,
  isPlantSubRow,
  listBoqAnalysisItems,
  mergeActualCostAnalysisWithBoq,
  preserveEnteredBuildUpCells,
  parentHasPlantRows,
  PLANT_COST_COLUMN_KEYS,
  RATE_BUILD_UP_COLUMNS,
  RATE_BUILD_UP_TEXT_KEYS,
  RATE_COLUMN_KEYS,
  rateBuildUpColumnsForMode,
  readActualCostAnalysisRows,
  readRateBuildUpMode,
  saveRateBuildUpMode,
  resolveActualCostAnalysisRow,
  resolveGrandTotalRow,
  saveActualCostAnalysisRows,
  syncBoqRatesFromBuildUp,
} from "@/lib/actualCostAnalysis"
import {
  captureRateBuildUpGroup,
  pasteOntoRowGroup,
  readClipboardPayload,
  writeClipboardPayload,
} from "@/lib/rateBuildUpClipboard"
import { rememberRateBuildUpRows } from "@/lib/rateBuildUpMemory"
import {
  BOQ_STORAGE_KEY,
  getProjectBoqs,
  normalizeBoqDescription,
  updateProjectBoqItems,
} from "@/lib/boqData"
import {
  renameActivityDescriptionEverywhere,
  syncRateBuildUpDescriptionToBoq,
} from "@/lib/boqDescriptionSync"
import { isFormula } from "@/lib/materialScheduleFormulas"
import {
  formatMaterialAmount,
  formatMaterialCurrencyAmount,
  formatMaterialRate,
  parsePlantCostAmount,
} from "@/lib/plantCostCalculations"
import { getRateAnalysisHubHref } from "@/lib/rateAnalysis"
import { applyZimBuildSuggestionToRow } from "@/lib/zimBuildQs"

function computedDisplay(row, key) {
  if (
    key === "fuelCost" ||
    key === "plantCost" ||
    key === "totalCost" ||
    key === "laborCost" ||
    key === "materialCost" ||
    key === "actualCost" ||
    key === "billCost" ||
    key === "allowableCost"
  ) {
    if (row[key] === null || row[key] === undefined) {
      if (key === "laborCost" && row.resolvedLaborCost != null) {
        return formatMaterialCurrencyAmount(row.resolvedLaborCost)
      }
      if (key === "materialCost" && row.resolvedMaterialCost != null) {
        return formatMaterialCurrencyAmount(row.resolvedMaterialCost)
      }
      return "—"
    }
    return formatMaterialCurrencyAmount(row[key])
  }
  if (key === "rate" || key === "billRate" || key === "allowableRate") return formatMaterialRate(row[key])
  return "—"
}

function formatEntryDisplay(columnKey, value) {
  if (isFormula(value)) return String(value)
  const numeric = parsePlantCostAmount(value)
  if (numeric === null) return String(value ?? "")
  if (
    columnKey === "production" ||
    columnKey === "fuelAllocated" ||
    columnKey === "materialQty"
  ) {
    return formatMaterialAmount(numeric)
  }
  // unitPrice, fuelPrice, plantHire, laborCost, etc.
  return formatMaterialCurrencyAmount(numeric)
}

function acceptPercentEntry(value, formula) {
  const source = isFormula(formula) ? formula : value
  if (isFormula(source)) return { value, formula }
  const text = String(value ?? "").trim()
  if (!text) return { value: "", formula: "" }
  if (!/^\d+(\.\d+)?\s*%?$/.test(text)) return null
  return { value: text.replace("%", "").trim(), formula: "" }
}

function findParentRow(rows, row) {
  if (!row?.parentId) return null
  return rows.find((item) => item.id === row.parentId) ?? null
}

function groupCostRows(rows, parentId) {
  return rows.filter(
    (row) =>
      row.id === parentId || (isPlantSubRow(row) && row.parentId === parentId)
  )
}

function shouldShowColumn(row, columnKey, rows) {
  if (row?.isBoqHeading) {
    return columnKey === "billNo" || columnKey === "activityDescription"
  }
  if (columnKey === "activityDescription") return true
  // Every activity keeps its bill number, including after plant rows are added.
  if (columnKey === "billNo") return !isPlantSubRow(row) && !isGrandTotalRow(row)

  if (isGrandTotalRow(row)) {
    return (
      columnKey === "plantCost" ||
      columnKey === "laborCost" ||
      columnKey === "materialCost" ||
      columnKey === "totalCost" ||
      RATE_COLUMN_KEYS.has(columnKey)
    )
  }

  const parentId = isPlantSubRow(row) ? row.parentId : row.id
  const inPlantMode = parentHasPlantRows(rows, parentId)

  if (isPlantSubRow(row)) {
    return PLANT_COST_COLUMN_KEYS.has(columnKey)
  }

  if (inPlantMode && !isPlantSubRow(row)) {
    // Unit, production, and rates stay on the Grand total once plant rows exist.
    return columnKey === "plantName" || PLANT_COST_COLUMN_KEYS.has(columnKey)
  }

  return true
}

const RateBuildUpTableRow = memo(
function RateBuildUpTableRow({
  row,
  rowIndex,
  resolved,
  active,
  columns,
  renderCell,
  onDelete,
  onContextMenu,
}) {
    const plantSub = isPlantSubRow(row)
    const grand = isGrandTotalRow(row)
    return (
      <tr
        data-row-id={row.id}
        onContextMenu={(event) => {
          if (grand || row.isBoqHeading) return
          event.preventDefault()
          onContextMenu(rowIndex, event.clientX, event.clientY)
        }}
        className={`border-b border-zinc-200 align-top [content-visibility:auto] [contain-intrinsic-size:auto_4.5rem] ${
          active
            ? "bg-emerald-50 ring-2 ring-inset ring-emerald-500"
            : grand
              ? "bg-amber-50/70"
              : row.isBoqHeading
                ? "bg-zinc-100"
                : plantSub
                  ? "bg-zinc-50/80"
                  : "bg-white"
        }`}
      >
        {(columns ?? RATE_BUILD_UP_COLUMNS).map((column) => (
          <td
            key={column.key}
            className={`px-3 py-3 align-top whitespace-normal break-words [overflow-wrap:anywhere] ${
              column.key === "activityDescription"
                ? "min-w-[16rem] w-[24rem] max-w-[28rem]"
                : column.key === "plantName" || column.key === "materialDescription"
                  ? "min-w-[10rem] max-w-[16rem]"
                  : column.key === "billNo" || column.key === "unit" || column.key === "materialUnit"
                    ? "min-w-[5.5rem] max-w-[8rem]"
                    : ""
            }`}
          >
            {renderCell(row, rowIndex, column, resolved)}
          </td>
        ))}
        <td className="no-print px-3 py-3 text-right align-top">
          {grand || row.isBoqHeading ? null : (
            <button
              type="button"
              onClick={() => onDelete?.(rowIndex)}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-50"
            >
              <Icon name="trash-2" size={13} />
              Delete
            </button>
          )}
        </td>
      </tr>
    )
},
(prev, next) =>
  prev.row === next.row &&
  prev.resolved === next.resolved &&
  prev.active === next.active &&
  prev.columns === next.columns &&
  prev.rowIndex === next.rowIndex
)

export default function ActualCostAnalysisView({ projectId, projectName, onClose }) {
  const [rows, setRows] = useState([])
  const [contractMode, setContractMode] = useState("main")
  const [pendingMode, setPendingMode] = useState(null)
  const columns = useMemo(() => rateBuildUpColumnsForMode(contractMode), [contractMode])
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [historyMatchOpen, setHistoryMatchOpen] = useState(false)
  const [pricingFileOpen, setPricingFileOpen] = useState(false)
  const [fuelAllocationOpen, setFuelAllocationOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState(null)
  const [tableEpoch, setTableEpoch] = useState(0)
  const [savedMessage, setSavedMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [exportingExcel, setExportingExcel] = useState(false)
  const [exportingProduction, setExportingProduction] = useState(false)
  const [activeRowId, setActiveRowId] = useState("")
  const [visibleRowCount, setVisibleRowCount] = useState(24)
  const tableScrollRef = useRef(null)
  const { canUndo, canRedo, trackBeforeChange, endEditSession, undo, redo, clear: clearUndo } = useEntryUndo()
  const exitHref = getRateAnalysisHubHref(projectId)
  const persistTimerRef = useRef(0)
  const syncBoqTimerRef = useRef(0)
  const descriptionRenameRef = useRef({ timer: 0, meta: null })
  const ignoreBoqEchoRef = useRef(false)
  const boqEchoTokenRef = useRef(0)
  const rowsRef = useRef(rows)
  const captureUndoState = useCallback(
    () => ({
      rows: rowsRef.current,
      boqs: getProjectBoqs(projectId).map((boq) => ({
        id: boq.id,
        items: Array.isArray(boq.items) ? boq.items : [],
      })),
    }),
    [projectId]
  )
  const pendingEditRef = useRef(false)
  const editGenerationRef = useRef(0)
  const rowsEpochRef = useRef(0)
  const paintedEpochRef = useRef(0)
  // Copy saved rows into the ref only when the user is not mid-edit.
  // A render of the previous rows must not wipe the figure just typed.
  useLayoutEffect(() => {
    if (pendingEditRef.current) return
    if (paintedEpochRef.current !== rowsEpochRef.current) return
    rowsRef.current = rows
  }, [rows])

  const flushPersist = useCallback((next, { syncBoq = false, remember = true } = {}) => {
    saveActualCostAnalysisRows(projectId, next, { remember, syncBoq })
  }, [projectId])

  const persistRows = useCallback((next, { immediate = false } = {}) => {
    setSavedMessage("")
    window.clearTimeout(persistTimerRef.current)
    window.clearTimeout(syncBoqTimerRef.current)
    rowsRef.current = next
    if (immediate) {
      flushPersist(next, { syncBoq: true, remember: true })
      pendingEditRef.current = false
      return
    }
    // Let the typed letter paint before the sheet is written. Memory and BOQ
    // rates wait until Save or close, so a pause in typing does not freeze the grid.
    const generation = editGenerationRef.current
    persistTimerRef.current = window.setTimeout(() => {
      flushPersist(rowsRef.current, { syncBoq: false, remember: false })
      if (editGenerationRef.current === generation) pendingEditRef.current = false
    }, 400)
  }, [flushPersist])

  const flushThenOpenPreset = useCallback((open) => {
    window.clearTimeout(persistTimerRef.current)
    window.clearTimeout(syncBoqTimerRef.current)
    if (rowsRef.current.length > 0) {
      flushPersist(rowsRef.current, { syncBoq: false, remember: false })
    }
    pendingEditRef.current = false
    open()
  }, [flushPersist])

  const reloadRateBuildUpFromStore = useCallback(() => {
    if (pendingEditRef.current && rowsRef.current.length > 0) return
    const stored = readActualCostAnalysisRows(projectId)
    if (listBoqAnalysisItems(projectId).length === 0) {
      rowsRef.current = stored
      setRows(stored)
      return
    }
    const merged = preserveEnteredBuildUpCells(
      stored,
      mergeActualCostAnalysisWithBoq(projectId, stored)
    )
    rowsRef.current = merged
    setRows(merged)
  }, [projectId])

  const flushDescriptionRename = useCallback((immediate = false) => {
    const pending = descriptionRenameRef.current
    window.clearTimeout(pending.timer)
    pending.timer = 0
    const meta = pending.meta
    pending.meta = null
    if (!meta) return
    const to = String(meta.latest ?? "").trim()
    if (!to) return
    ignoreBoqEchoRef.current = true
    try {
      syncRateBuildUpDescriptionToBoq(projectId, {
        boqId: meta.boqId,
        boqItemId: meta.boqItemId,
        billNo: meta.billNo,
        oldDescription: meta.from,
        description: to,
      })
      renameActivityDescriptionEverywhere(projectId, {
        oldDescription: meta.from || to,
        newDescription: to,
        boqId: meta.boqId,
        boqItemId: meta.boqItemId,
        billNo: meta.billNo,
        skipRateBuildUp: true,
        skipBoq: true,
        quiet: true,
      })
    } finally {
      ignoreBoqEchoRef.current = false
    }
    if (!meta.from || meta.from === to) return
    const copyEverywhereElse = () => {
      renameActivityDescriptionEverywhere(projectId, {
        oldDescription: meta.from,
        newDescription: to,
        boqId: meta.boqId,
        boqItemId: meta.boqItemId,
        billNo: meta.billNo,
        skipRateBuildUp: true,
        skipBoq: true,
        quiet: true,
      })
    }
    if (immediate) {
      copyEverywhereElse()
      return
    }
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(copyEverywhereElse, { timeout: 1500 })
    } else {
      window.setTimeout(copyEverywhereElse, 250)
    }
  }, [projectId])

  const scheduleDescriptionRename = useCallback((row, nextText) => {
    const pending = descriptionRenameRef.current
    if (!pending.meta || pending.meta.id !== row.id) {
      if (pending.meta) flushDescriptionRename()
      pending.meta = {
        id: row.id,
        from: String(row.activityDescription ?? "").trim(),
        boqId: row.boqId || "",
        boqItemId: row.boqItemId || "",
        billNo: String(row.billNo ?? "").trim(),
        latest: nextText,
      }
    } else {
      pending.meta.latest = nextText
    }
    window.clearTimeout(pending.timer)
    pending.timer = window.setTimeout(flushDescriptionRename, 500)
  }, [flushDescriptionRename])

  const handleSave = useCallback(async () => {
    setSaving(true)
    setSavedMessage("")
    try {
      const current = rowsRef.current
      await saveActualCostAnalysisRows(projectId, current, { remember: true, syncBoq: true })
      const { saveGroveKey } = await import("@/lib/saveToPostgres")
      const { ACTUAL_COST_ANALYSIS_STORAGE_KEY } = await import("@/lib/actualCostAnalysis")
      const { RATE_BUILD_UP_MEMORY_KEY } = await import("@/lib/rateBuildUpMemory")
      const { getGroveItem } = await import("@/lib/groveClientStore")
      const raw = getGroveItem(ACTUAL_COST_ANALYSIS_STORAGE_KEY)
      await saveGroveKey(ACTUAL_COST_ANALYSIS_STORAGE_KEY, raw ?? JSON.stringify({}), {
        awaitFlush: true,
        replace: true,
      })
      const memoryRaw = getGroveItem(RATE_BUILD_UP_MEMORY_KEY)
      if (typeof memoryRaw === "string") {
        await saveGroveKey(RATE_BUILD_UP_MEMORY_KEY, memoryRaw, {
          awaitFlush: true,
          replace: true,
        })
      }
      setSavedMessage("Saved — Rate build up kept on this device and synced live.")
    } catch (error) {
      setSavedMessage(
        error instanceof Error
          ? `Saved on this device. Live sync pending: ${error.message}`
          : "Saved on this device. Live sync will retry."
      )
    } finally {
      setSaving(false)
    }
  }, [projectId])

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    const previousHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = "hidden"
    document.documentElement.style.overflow = "hidden"
    const siteHeader = document.querySelector(".app-site-header")
    const previousHeaderZ = siteHeader instanceof HTMLElement ? siteHeader.style.zIndex : ""
    if (siteHeader instanceof HTMLElement) siteHeader.style.zIndex = "0"
    return () => {
      document.body.style.overflow = previousOverflow
      document.documentElement.style.overflow = previousHtmlOverflow
      if (siteHeader instanceof HTMLElement) siteHeader.style.zIndex = previousHeaderZ
      // Flush pending saves — never drop the last edit on close.
      window.clearTimeout(persistTimerRef.current)
      window.clearTimeout(syncBoqTimerRef.current)
      flushDescriptionRename(true)
      if (rowsRef.current?.length) {
        flushPersist(rowsRef.current, { syncBoq: true, remember: true })
      }
    }
  }, [flushPersist, flushDescriptionRename])

  useEffect(() => {
    const flush = () => {
      flushDescriptionRename(true)
      if (!rowsRef.current?.length) return
      flushPersist(rowsRef.current, { syncBoq: true, remember: true })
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
  }, [flushPersist, flushDescriptionRename])

  useEffect(() => {
    clearUndo()
    setContractMode(readRateBuildUpMode(projectId))
    const load = ({ fromBoq = false } = {}) => {
      // A reload from storage still has the previous figure until the debounced save lands.
      if (pendingEditRef.current && rowsRef.current.length > 0) return
      const stored = readActualCostAnalysisRows(projectId)
      if (listBoqAnalysisItems(projectId).length === 0) {
        // Keep any saved build-up rows — never wipe entered data when BOQ is empty.
        rowsRef.current = stored
        setRows(stored)
        return
      }
      // Prefer in-memory rows when BOQ changes so typed cells are not wiped mid-edit.
      const current = fromBoq && rowsRef.current.length > 0 ? rowsRef.current : stored
      const merged = preserveEnteredBuildUpCells(
        current,
        mergeActualCostAnalysisWithBoq(projectId, current)
      )
      rowsRef.current = merged
      setRows(merged)
      // Do not write the sheet on open. That save uploads the whole build-up and the page sticks.
    }

    load({ fromBoq: false })
    setHistoryMatchOpen(shouldShowBoqHistoryMatch(projectId))
    return subscribeGroveStore((key) => {
      if (key !== BOQ_STORAGE_KEY || ignoreBoqEchoRef.current) return
      const active = document.activeElement
      const typing =
        active instanceof HTMLElement &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)
      if (typing) return
      load({ fromBoq: true })
    })
  }, [projectId, clearUndo])

  useEffect(() => {
    const onKeyDown = async (event) => {
      const mod = event.ctrlKey || event.metaKey
      if (!mod) return
      const target = event.target
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      if (typing && event.key.toLowerCase() !== "c" && event.key.toLowerCase() !== "v") return

      if (event.key.toLowerCase() === "c" && contextMenu?.rowIndex != null) {
        const payload = captureRateBuildUpGroup(rowsRef.current, contextMenu.rowIndex)
        if (!payload) return
        event.preventDefault()
        await writeClipboardPayload(payload)
        return
      }

      if (event.key.toLowerCase() === "v" && contextMenu?.rowIndex != null && !typing) {
        const payload = await readClipboardPayload()
        if (!payload) return
        event.preventDefault()
        trackBeforeChange(captureUndoState())
        endEditSession()
        const next = pasteOntoRowGroup(rowsRef.current, contextMenu.rowIndex, payload)
        rowsRef.current = next
        setRows(next)
        setTableEpoch((value) => value + 1)
        persistRows(next, { immediate: true })
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [contextMenu, trackBeforeChange, endEditSession, persistRows, captureUndoState])

  const searchableActivities = useMemo(
    () =>
      rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => !isPlantSubRow(row) && !isGrandTotalRow(row))
        .map(({ row, index }) => ({
          id: row.id,
          index,
          billNo: String(row.billNo ?? "").trim(),
          description: String(row.activityDescription ?? "").trim(),
        }))
        .filter((item) => item.description),
    [rows]
  )

  useEffect(() => {
    // Only collapse the sheet when the template opens. Typing changes rows on
    // every letter, and resetting the visible count unmounts the cell being edited.
    setVisibleRowCount(24)
  }, [projectId])

  useEffect(() => {
    if (visibleRowCount >= rows.length) return
    const id = window.requestAnimationFrame(() => {
      setVisibleRowCount((count) => Math.min(rows.length, count + 36))
    })
    return () => window.cancelAnimationFrame(id)
  }, [visibleRowCount, rows.length])

  const openSearchedActivity = useCallback((item) => {
    if (!item?.id) return
    setActiveRowId(item.id)
    setVisibleRowCount(rowsRef.current.length)
    window.setTimeout(() => {
      scrollToActivityRow(tableScrollRef.current, "data-row-id", item.id)
    }, 60)
  }, [])

  const syncBillNumber = (rowIndex, value) => {
    const row = rowsRef.current[rowIndex]
    if (!row || isPlantSubRow(row) || isGrandTotalRow(row)) return
    const billNo = String(value ?? "").trim()
    const boqs = getProjectBoqs(projectId)
    const boq = (row.boqId && boqs.find((item) => item.id === row.boqId)) || boqs[0]
    if (!boq) return
    let changed = false
    const items = (boq.items ?? []).map((item) => {
      const sameId = row.boqItemId && item.id === row.boqItemId
      const sameDescription =
        !row.boqItemId &&
        normalizeBoqDescription(item.itemName) === normalizeBoqDescription(row.activityDescription)
      if (!sameId && !sameDescription) return item
      if (String(item.itemNo ?? "").trim() === billNo) return item
      changed = true
      return { ...item, itemNo: billNo }
    })
    if (changed) updateProjectBoqItems(projectId, boq.id, items)
  }

  const resolvedCacheRef = useRef(new Map())
  const resolvedRows = useMemo(() => {
    const cache = resolvedCacheRef.current
    return rows.map((row) => {
      if (isGrandTotalRow(row)) {
        const group = groupCostRows(rows, row.parentId)
        // Production, overheads, profit and allowable % are typed on the grand total.
        // They have to be part of the signature or the rates stay on the last cached answer.
        const signature = [
          row.production,
          row.productionFormula,
          row.overheads,
          row.overheadsFormula,
          row.profit,
          row.profitFormula,
          row.allowablePercentage,
          row.allowablePercentageFormula,
          row.unit,
          group
            .map(
              (item) =>
                `${item.id}:${item.fuelAllocated}:${item.fuelAllocatedFormula}:${item.fuelPrice}:${item.fuelPriceFormula}:${item.plantHire}:${item.plantHireFormula}:${item.laborCost}:${item.laborCostFormula}:${item.materialQty}:${item.materialQtyFormula}:${item.unitPrice}:${item.unitPriceFormula}:${item.production}:${item.productionFormula}:${item.overheads}:${item.overheadsFormula}:${item.profit}:${item.profitFormula}:${item.allowablePercentage}:${item.allowablePercentageFormula}`
            )
            .join("|"),
          contractMode,
        ].join("||")
        const cached = cache.get(row.id)
        if (cached?.signature === signature) return cached.resolved
        const resolved = resolveGrandTotalRow(row, group, contractMode)
        cache.set(row.id, { signature, resolved })
        return resolved
      }
      const cached = cache.get(row.id)
      if (cached?.row === row && cached?.mode === contractMode) return cached.resolved
      const resolved = resolveActualCostAnalysisRow(row, contractMode)
      cache.set(row.id, { row, mode: contractMode, resolved })
      return resolved
    })
  }, [rows, contractMode])

  const templateCaptureRef = useRef(null)

  const exportToPdf = async (mode = "download") => {
    const {
      exportRateBuildUpPdf,
      filterFilledRateBuildUpRows,
      getFilledRateBuildUpRowIds,
    } = await import("@/lib/rateBuildUpPdf")
    const source = rowsRef.current.length ? rowsRef.current : rows
    // Resolve answers the same way the live grid does, then capture the live template WYSIWYG.
    const resolvedSource = source.map((row) => {
      if (isGrandTotalRow(row)) {
        return { ...row, ...resolveGrandTotalRow(row, groupCostRows(source, row.parentId), contractMode) }
      }
      return { ...row, ...resolveActualCostAnalysisRow(row, contractMode) }
    })
    const filledRowIds = getFilledRateBuildUpRowIds(resolvedSource)
    if (!filledRowIds.size || !filterFilledRateBuildUpRows(resolvedSource).length) {
      window.alert("No filled Rate build up rows to export yet. Enter costs on at least one activity first.")
      return
    }
    await exportRateBuildUpPdf({
      projectName,
      rows: resolvedSource,
      mode,
      columns,
      templateElement: templateCaptureRef.current,
      filledRowIds,
    })
  }

  const exportToExcel = async () => {
    if (exportingExcel) return
    setExportingExcel(true)
    try {
      const { exportRateBuildUpExcel } = await import("@/lib/rateBuildUpExcel")
      const source = rowsRef.current.length ? rowsRef.current : rows
      await exportRateBuildUpExcel({ projectName, rows: source, columns })
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not export this rate build up.")
    } finally {
      setExportingExcel(false)
    }
  }

  const exportProductionReport = async () => {
    if (exportingProduction) return
    setExportingProduction(true)
    try {
      const { exportProductionExcelReport } = await import("@/lib/rateBuildUpExcel")
      const source = rowsRef.current.length ? rowsRef.current : rows
      await exportProductionExcelReport({ projectName, rows: source })
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not export the production report.")
    } finally {
      setExportingProduction(false)
    }
  }

  const updateRow = (rowIndex, field, value, formula = "", percentOnly = false, rowId = "") => {
    const located = rowId
      ? rowsRef.current.findIndex((item) => item?.id === rowId)
      : -1
    const targetIndex = located >= 0 ? located : rowIndex
    const row = rowsRef.current[targetIndex]
    const entry = percentOnly ? acceptPercentEntry(value, formula) : { value, formula }
    if (!entry) return

    if (field === "activityDescription") {
      const nextText = String(entry.value ?? "")
      if (String(row?.activityDescription ?? "") === nextText) return
      pendingEditRef.current = true
      editGenerationRef.current += 1
      trackBeforeChange(captureUndoState(), `${targetIndex}:${field}`)
      // Rename the BOQ and valuations after the letter is on screen, not on every key.
      scheduleDescriptionRename(row, nextText)
      const parentId = row?.id
      const sourceDescription =
        String(row?.boqSourceDescription ?? "").trim() ||
        String(row?.activityDescription ?? "").trim()
      const next = rowsRef.current.map((item, itemIndex) => {
        if (itemIndex === targetIndex) {
          return {
            ...item,
            activityDescription: nextText,
            boqSourceDescription: sourceDescription,
          }
        }
        if (
          parentId &&
          (isPlantSubRow(item) || isGrandTotalRow(item)) &&
          item.parentId === parentId
        ) {
          return {
            ...item,
            activityDescription: isGrandTotalRow(item) ? "Grand total" : nextText,
          }
        }
        return item
      })
      rowsEpochRef.current += 1
      paintedEpochRef.current = rowsEpochRef.current
      rowsRef.current = next
      setRows(next)
      persistRows(next)
      return
    }

    pendingEditRef.current = true
    editGenerationRef.current += 1
    trackBeforeChange(captureUndoState(), `${targetIndex}:${field}`)
    const next = rowsRef.current.map((item, itemIndex) =>
      itemIndex === targetIndex
        ? { ...item, [field]: entry.value, [`${field}Formula`]: entry.formula ?? "" }
        : item
    )
    rowsEpochRef.current += 1
    paintedEpochRef.current = rowsEpochRef.current
    rowsRef.current = next
    // Rates use this same row set, so the new formula's result paints with the keystroke.
    setRows(next)
    persistRows(next)
  }

  const addActivityRow = () => {
    trackBeforeChange(captureUndoState())
    endEditSession()
    const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    const boqItemId = `boq-user-${stamp}`
    const target = getProjectBoqs(projectId)[0]
    const description = "New activity"
    const row = {
      ...emptyActualCostAnalysisRow({
        id: `aca-user-${stamp}`,
        itemName: description,
        boqId: target?.id,
        boqItemId,
      }),
      activityDescription: description,
      userAdded: true,
      boqItemId,
      parentId: undefined,
      isPlantSubRow: false,
      isGrandTotal: false,
    }
    const next = [...rowsRef.current, row]
    rowsRef.current = next
    setRows(next)
    setTableEpoch((value) => value + 1)
    persistRows(next, { immediate: true })

    if (target) {
      updateProjectBoqItems(projectId, target.id, [
        ...(target.items ?? []),
        { id: boqItemId, itemName: description, userAdded: true },
      ])
    }
  }

  const addPlantSubRow = (anchorIndex) => {
    const current = rowsRef.current
    const anchor = current[anchorIndex]
    if (!anchor || isGrandTotalRow(anchor)) return

    const parent = isPlantSubRow(anchor) ? findParentRow(current, anchor) : anchor
    if (!parent || isPlantSubRow(parent) || isGrandTotalRow(parent)) return

    trackBeforeChange(captureUndoState())
    endEditSession()
    const plant = createPlantSubRow(parent)
    const parentIndex = current.findIndex((row) => row.id === parent.id)
    if (parentIndex < 0) return

    let insertAt = parentIndex + 1
    while (
      insertAt < current.length &&
      isPlantSubRow(current[insertAt]) &&
      current[insertAt].parentId === parent.id
    ) {
      insertAt += 1
    }

    const alreadyHasGrand = current.some(
      (row) => isGrandTotalRow(row) && row.parentId === parent.id
    )
    const next = [...current]
    next.splice(insertAt, 0, plant)

    if (!alreadyHasGrand) {
      const liveParent = next[parentIndex]
      // Copy rates onto Grand total but keep main-row values as backup — never delete entered data.
      const grand = createGrandTotalRow(liveParent)
      next[parentIndex] = {
        ...liveParent,
        unit: String(liveParent.unit ?? "").trim(),
      }
      let grandAt = parentIndex + 1
      while (
        grandAt < next.length &&
        isPlantSubRow(next[grandAt]) &&
        next[grandAt].parentId === parent.id
      ) {
        grandAt += 1
      }
      next.splice(grandAt, 0, grand)
    }

    rowsRef.current = next
    setRows(next)
    persistRows(next)
  }

  const removePlantSubRow = (rowIndex) => {
    const current = rowsRef.current
    const target = current[rowIndex]
    if (!target || !isPlantSubRow(target)) return
    trackBeforeChange(captureUndoState())
    endEditSession()
    const parentId = target.parentId
    let next = current.filter((_, index) => index !== rowIndex)
    const remainingPlants = next.filter(
      (row) => isPlantSubRow(row) && row.parentId === parentId
    )

    if (remainingPlants.length === 0) {
      const grand = next.find((row) => isGrandTotalRow(row) && row.parentId === parentId)
      next = next
        .map((row) => {
          if (row.id !== parentId) return row
          return {
            ...row,
            unit: String(grand?.unit ?? row.unit ?? "").trim(),
            production: String(grand?.production ?? "").trim(),
            productionFormula: grand?.productionFormula ?? "",
            overheads: String(grand?.overheads ?? "").trim(),
            overheadsFormula: grand?.overheadsFormula ?? "",
            profit: String(grand?.profit ?? "").trim(),
            profitFormula: grand?.profitFormula ?? "",
            allowablePercentage: String(grand?.allowablePercentage ?? "").trim(),
            allowablePercentageFormula: grand?.allowablePercentageFormula ?? "",
          }
        })
        .filter((row) => !(isGrandTotalRow(row) && row.parentId === parentId))
    }

    rowsRef.current = next
    setRows(next)
    window.clearTimeout(persistTimerRef.current)
    flushPersist(next, { syncBoq: false, remember: false })
  }

  const deleteRow = (rowIndex) => {
    const target = rowsRef.current[rowIndex]
    if (!target || isGrandTotalRow(target)) return

    if (isPlantSubRow(target)) {
      const label = String(target.plantName ?? "").trim() || "this plant row"
      if (!window.confirm(`Delete plant row "${label}"?`)) return
      removePlantSubRow(rowIndex)
      return
    }

    const label = String(target.activityDescription ?? "").trim() || "this row"
    const confirmed = window.confirm(
      `Delete "${label}" from Rate build up?\n\nIt will also be removed from its BOQ.`
    )
    if (!confirmed) return

    trackBeforeChange(captureUndoState())
    endEditSession()
    // Remember this project's build-up before wipe so re-adding the same BOQ restores it.
    const removedGroup = rowsRef.current.filter(
      (row) => row.id === target.id || row.parentId === target.id
    )
    Promise.resolve(rememberRateBuildUpRows(projectId, removedGroup)).catch(() => {})
    const next = rowsRef.current.filter(
      (row) => row.id !== target.id && row.parentId !== target.id
    )
    rowsRef.current = next
    setRows(next)
    window.clearTimeout(persistTimerRef.current)
    flushPersist(next, { syncBoq: false, remember: false })

    let targetBoq = target.boqId
      ? getProjectBoqs(projectId).find((boq) => boq.id === target.boqId)
      : null
    const needle = normalizeBoqDescription(target.activityDescription)
    if (!targetBoq && needle) {
      const matches = getProjectBoqs(projectId).filter((boq) =>
        (boq.items ?? []).some(
          (item) =>
            normalizeBoqDescription(item.itemName) === needle &&
            (!target.billNo || String(item.itemNo ?? "").trim() === String(target.billNo).trim())
        )
      )
      if (matches.length === 1) targetBoq = matches[0]
    }
    if (targetBoq) {
      const items = (targetBoq.items ?? []).filter((item) =>
        target.boqItemId
          ? item.id !== target.boqItemId
          : !(
              normalizeBoqDescription(item.itemName) === needle &&
              (!target.billNo || String(item.itemNo ?? "").trim() === String(target.billNo).trim())
            )
      )
      if (items.length !== targetBoq.items.length) {
        // This delete already removed the sheet rows. Reloading the whole
        // build-up from the BOQ write remounts every cell and the template sticks.
        const echoToken = boqEchoTokenRef.current + 1
        boqEchoTokenRef.current = echoToken
        ignoreBoqEchoRef.current = true
        try {
          updateProjectBoqItems(projectId, targetBoq.id, items)
        } finally {
          // The BOQ write emits again after the save module loads. Keep ignoring
          // that echo so the sheet is not rebuilt while the deleted row is leaving.
          window.setTimeout(() => {
            if (boqEchoTokenRef.current === echoToken) ignoreBoqEchoRef.current = false
          }, 2500)
        }
      }
    }
  }

  const applyZimBuild = (rowIndex) => {
    trackBeforeChange(captureUndoState())
    endEditSession()
    setRows((current) => {
      const next = current.map((row, index) => {
        if (index !== rowIndex) return row
        return applyZimBuildSuggestionToRow(row, row.zimBuildSuggestion)
      })
      rowsRef.current = next
      persistRows(next)
      return next
    })
    setTableEpoch((value) => value + 1)
  }

  const applyHistorySnapshot = useCallback((snapshot) => {
    const previousRows = Array.isArray(snapshot) ? snapshot : snapshot?.rows
    if (!Array.isArray(previousRows)) return
    endEditSession()
    window.clearTimeout(persistTimerRef.current)
    window.clearTimeout(syncBoqTimerRef.current)
    window.clearTimeout(descriptionRenameRef.current.timer)
    descriptionRenameRef.current.timer = 0
    descriptionRenameRef.current.meta = null
    const boqs = Array.isArray(snapshot?.boqs) ? snapshot.boqs : null
    if (boqs) {
      const currentBoqs = getProjectBoqs(projectId)
      const changed = boqs.filter((boq) => {
        if (!boq?.id) return false
        const current = currentBoqs.find((item) => item.id === boq.id)
        return JSON.stringify(current?.items ?? []) !== JSON.stringify(boq.items ?? [])
      })
      if (changed.length > 0) {
        const echoToken = boqEchoTokenRef.current + 1
        boqEchoTokenRef.current = echoToken
        ignoreBoqEchoRef.current = true
        try {
          for (const boq of changed) {
            updateProjectBoqItems(projectId, boq.id, Array.isArray(boq.items) ? boq.items : [])
          }
        } finally {
          window.setTimeout(() => {
            if (boqEchoTokenRef.current === echoToken) ignoreBoqEchoRef.current = false
          }, 2500)
        }
      }
    }
    pendingEditRef.current = false
    rowsRef.current = previousRows
    setRows(previousRows)
    // Keep the restored sheet. A full BOQ rate rewrite here remounts the wait and the page sticks.
    flushPersist(previousRows, { syncBoq: false, remember: true })
  }, [endEditSession, flushPersist, projectId])

  const commitFocusedCell = () => {
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)
    ) {
      active.blur()
    }
  }

  const handleUndo = useCallback(() => {
    commitFocusedCell()
    const previous = undo(captureUndoState())
    if (!previous) return
    applyHistorySnapshot(previous)
  }, [undo, captureUndoState, applyHistorySnapshot])

  const handleRedo = useCallback(() => {
    commitFocusedCell()
    const next = redo(captureUndoState())
    if (!next) return
    applyHistorySnapshot(next)
  }, [redo, captureUndoState, applyHistorySnapshot])

  const copyRowGroup = async (rowIndex) => {
    const payload = captureRateBuildUpGroup(rowsRef.current, rowIndex)
    if (!payload) return
    await writeClipboardPayload(payload)
    setContextMenu(null)
  }

  const replaceRowGroup = async (rowIndex) => {
    const payload = await readClipboardPayload()
    if (!payload) {
      window.alert("Nothing copied yet. Open the library or copy a build-up row first.")
      setContextMenu(null)
      return
    }
    trackBeforeChange(captureUndoState())
    endEditSession()
    const next = pasteOntoRowGroup(rowsRef.current, rowIndex, payload)
    rowsRef.current = next
    setRows(next)
    setTableEpoch((value) => value + 1)
    persistRows(next, { immediate: true })
    setContextMenu(null)
  }

  const exitControl =
    typeof onClose === "function" ? (
      <button
        type="button"
        onClick={onClose}
        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
      >
        <Icon name="x" size={15} />
        Exit template
      </button>
    ) : (
      <Link
        href={exitHref}
        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
      >
        <Icon name="x" size={15} />
        Exit template
      </Link>
    )

  const renderCell = (row, rowIndex, column, resolved) => {
    const visible = shouldShowColumn(row, column.key, rows)
    if (!visible) {
      return <div className="px-2 py-1.5 text-zinc-300">—</div>
    }

    const grand = isGrandTotalRow(row)
    const plantSub = isPlantSubRow(row)

    if (column.key === "activityDescription") {
      if (grand) {
        return (
          <p className="px-1 text-sm font-semibold text-zinc-900">Grand total</p>
        )
      }
      if (plantSub) {
        return <span className="block px-1 text-xs text-zinc-400">└ plant</span>
      }
      if (row.isBoqHeading) {
        return (
          <p className="px-1 text-sm font-semibold text-zinc-900">{row.activityDescription}</p>
        )
      }
      const zim = row.zimBuildSuggestion
      return (
        <div className="group relative space-y-2">
          <MaterialScheduleFormulaCell
            projectId={projectId}
            description={row.activityDescription}
            columnKey="activityDescription"
            rawValue={row.activityDescription ?? ""}
            formulaValue=""
            align="left"
            numeric={false}
            wrapText
            columnLabel="Activity description"
            onChange={(value) => updateRow(rowIndex, "activityDescription", value, "", false, row.id)}
          />
          {zim ? (
            <div className="pointer-events-none invisible absolute left-0 top-full z-30 mt-1 w-[min(22rem,calc(100vw-2rem))] rounded-md border border-zinc-200 bg-white px-2.5 py-2 text-xs text-zinc-600 opacity-0 shadow-lg transition group-hover:pointer-events-auto group-hover:visible group-hover:opacity-100">
              <p className="font-medium text-zinc-700">ZimBuild QS suggestion</p>
              <p>
                Daily cost {formatMaterialCurrencyAmount(zim.dailyCost)} · Daily production{" "}
                {formatMaterialAmount(zim.dailyProduction)}
                {zim.unit ? ` ${zim.unit}` : ""}
              </p>
              <button
                type="button"
                onClick={() => applyZimBuild(rowIndex)}
                className="mt-1 font-medium text-zinc-800 underline-offset-2 hover:underline"
              >
                Apply suggestion
              </button>
            </div>
          ) : null}
        </div>
      )
    }

    if (column.key === "billNo") {
      if (grand || plantSub) {
        return <span className="block px-2 py-1.5 text-sm text-zinc-300">—</span>
      }
      if (row.isBoqHeading) {
        return (
          <p className="px-2 py-1.5 text-sm font-semibold text-zinc-900">{row.billNo}</p>
        )
      }
      return (
        <textarea
          rows={1}
          wrap="soft"
          value={String(row.billNo ?? "")}
          ref={(element) => {
            if (!element) return
            element.style.height = "auto"
            element.style.height = `${Math.max(element.scrollHeight, 44) + 2}px`
          }}
          onChange={(event) => updateRow(rowIndex, "billNo", event.target.value, "", false)}
          onBlur={(event) => syncBillNumber(rowIndex, event.target.value)}
          placeholder="Bill no."
          aria-label="Bill number"
          className="box-border block w-full min-h-[2.75rem] resize-none overflow-hidden whitespace-pre-wrap break-words rounded border border-zinc-200 bg-white px-2 py-1.5 text-base font-medium leading-snug text-zinc-900 outline-none [overflow-wrap:anywhere] ring-emerald-600/20 focus:border-emerald-400 focus:ring-2 sm:text-sm"
        />
      )
    }

    if (column.key === "plantName" && !grand) {
      return (
        <div className="relative pb-7">
          <MaterialScheduleFormulaCell
            projectId={projectId}
            description={row.activityDescription}
            columnKey={column.key}
            rawValue={row[column.key] ?? ""}
            formulaValue={row[`${column.key}Formula`] ?? ""}
            align={column.align}
            numeric={false}
            wrapText
            columnLabel={column.label}
            showFormulaOnFocus
            onChange={(value, formula) => updateRow(rowIndex, column.key, value, formula, false, row.id)}
          />
          <button
            type="button"
            onClick={() => addPlantSubRow(rowIndex)}
            title="Add plant row"
            className="no-print absolute bottom-0 right-0 inline-flex h-6 w-6 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-700 shadow-sm transition hover:border-zinc-400 hover:bg-zinc-50"
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      )
    }

    if (grand) {
      if (
        column.key === "plantCost" ||
        column.key === "laborCost" ||
        column.key === "materialCost" ||
        column.key === "totalCost" ||
        column.key === "rate" ||
        column.key === "actualCost" ||
        column.key === "billRate" ||
        column.key === "billCost" ||
        column.key === "allowableRate" ||
        column.key === "allowableCost"
      ) {
        return (
          <div
            className={`px-2 py-1.5 text-right tabular-nums ${
              resolved?.[column.key] === "N/A"
                ? "text-sm font-semibold text-red-600"
                : column.key === "billRate"
                ? "text-base font-bold text-zinc-950"
                : "text-sm font-semibold text-zinc-900"
            }`}
          >
            {computedDisplay(resolved, column.key)}
          </div>
        )
      }
    }

    if (column.computed || column.key === "materialCost") {
      return (
        <div
          className={`px-2 py-1.5 text-right tabular-nums ${
            resolved?.[column.key] === "N/A"
              ? "text-sm font-semibold text-red-600"
              : column.key === "billRate"
              ? "text-base font-bold text-zinc-950"
              : "text-sm font-medium text-zinc-900"
          }`}
        >
          {computedDisplay(resolved, column.key)}
        </div>
      )
    }

    const parentForGrand = grand
      ? rows.find((item) => item.id === row.parentId && !isPlantSubRow(item) && !isGrandTotalRow(item))
      : null
    const ownRaw = row[column.key]
    const ownFormula = row[`${column.key}Formula`]
    const grandInherits =
      grand &&
      RATE_COLUMN_KEYS.has(column.key) &&
      String(ownRaw ?? "").trim() === ""
    return (
      <MaterialScheduleFormulaCell
        projectId={projectId}
        description={row.activityDescription}
        columnKey={column.key}
        rawValue={grandInherits ? parentForGrand?.[column.key] ?? "" : ownRaw ?? ""}
        formulaValue={
          grandInherits && String(ownFormula ?? "").trim() === ""
            ? parentForGrand?.[`${column.key}Formula`] ?? ""
            : ownFormula ?? ""
        }
        align={column.align}
        numeric={Boolean(column.numeric)}
        wrapText={RATE_BUILD_UP_TEXT_KEYS.has(column.key) || !column.numeric}
        columnLabel={column.label}
        showFormulaOnFocus
        formatDisplay={
          column.percent
            ? (value) =>
                String(value ?? "").trim() === ""
                  ? ""
                  : `${String(value).replace("%", "").trim()}%`
            : column.numeric
              ? (value) => formatEntryDisplay(column.key, value)
              : undefined
        }
        onChange={(value, formula) =>
          updateRow(rowIndex, column.key, value, formula, Boolean(column.percent), row.id)
        }
      />
    )
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-stretch justify-center bg-zinc-950/45 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Rate build up template"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && typeof onClose === "function") onClose()
      }}
    >
      <div className="flex h-dvh w-full max-w-[96rem] flex-col overflow-hidden rounded-none border-0 border-zinc-200 bg-white shadow-2xl sm:h-full sm:rounded-xl sm:border">
        <header className="flex shrink-0 flex-col gap-2 border-b border-zinc-200 bg-zinc-50 px-3 py-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-3 sm:px-5 sm:py-3">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Rate build up template</p>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-900 sm:text-2xl">
              {projectName}
            </h1>
            <p className="hidden max-w-3xl text-sm text-zinc-500 sm:block">
              Edit descriptions and costs here. Description changes update the BOQ and every
              valuations page using that activity. Export to Excel writes each cell formula.
              Export PDF includes Share to WhatsApp.
            </p>
          </div>
          <div className="flex w-full items-center gap-2 overflow-x-auto pb-1 [&>*]:shrink-0 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0">
            <button
              type="button"
              onClick={() => setPendingMode(contractMode === "sub" ? "main" : "sub")}
              title={
                contractMode === "sub"
                  ? "Subcontractor mode. Head QS margin = allowable cost − actual cost. Click to ask before changing to main contractor mode."
                  : "Main contractor mode. Head QS margin = bill cost − actual cost. Click to ask before changing to subcontractor mode."
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${
                contractMode === "sub"
                  ? "border-amber-700 bg-amber-50 text-amber-950 hover:bg-amber-100"
                  : "border-emerald-800 bg-emerald-50 text-emerald-950 hover:bg-emerald-100"
              }`}
            >
              {contractMode === "sub" ? "Subcontractor mode" : "Main contractor mode"}
            </button>
            <button
              type="button"
              onClick={() => flushThenOpenPreset(() => setPricingFileOpen(true))}
              title="Open the pricing file"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
            >
              <Icon name="file-spreadsheet" size={15} />
              Pricing file
            </button>
            <button
              type="button"
              onClick={() => flushThenOpenPreset(() => setFuelAllocationOpen(true))}
              title="Open fuel allocation"
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
            >
              <Icon name="fuel" size={15} />
              Fuel allocation
            </button>
            {rows.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={addActivityRow}
                  title="Add activity row"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
                >
                  <Icon name="plus" size={15} />
                  Add row
                </button>
                <button
                  type="button"
                  onClick={() => setLibraryOpen(true)}
                  title="Copy build-up rates"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50"
                >
                  <Icon name="clipboard-list" size={15} />
                  Copy / paste
                </button>
                <EntryUndoButton
                  canUndo={canUndo}
                  onUndo={handleUndo}
                  canRedo={canRedo}
                  onRedo={handleRedo}
                />
                <button
                  type="button"
                  onClick={() => void exportToExcel()}
                  disabled={exportingExcel}
                  title="Export the rate build up to Excel with each cell formula"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 disabled:opacity-60"
                >
                  <Icon name="file-spreadsheet" size={15} />
                  {exportingExcel ? "Exporting…" : "Export to Excel"}
                </button>
                <button
                  type="button"
                  onClick={() => void exportProductionReport()}
                  disabled={exportingProduction}
                  title="Export every activity description with blank actual cost and production cells"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 disabled:opacity-60"
                >
                  <Icon name="file-spreadsheet" size={15} />
                  {exportingProduction ? "Exporting…" : "Production excel report"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  title="Save Rate build up to this device and live sync"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-900 bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-60"
                >
                  <Icon name="save" size={15} />
                  {saving ? "Saving…" : "Save"}
                </button>
                <ExportPdfButton
                  className="z-[60]"
                  onClick={() => void exportToPdf("download")}
                  onShareWhatsApp={() => void exportToPdf("whatsapp")}
                />
              </>
            ) : (
              <ExportPdfButton
                className="z-[60]"
                disabled
                onClick={() => {}}
              />
            )}
            {exitControl}
          </div>
          {savedMessage ? (
            <p className="basis-full text-sm font-medium text-emerald-700">{savedMessage}</p>
          ) : null}
        </header>

        {historyMatchOpen ? (
          <BoqHistoryMatchPanel
            projectId={projectId}
            onDone={() => {
              setHistoryMatchOpen(false)
              const stored = readActualCostAnalysisRows(projectId)
              const merged = preserveEnteredBuildUpCells(
                stored,
                mergeActualCostAnalysisWithBoq(projectId, stored)
              )
              rowsRef.current = merged
              setRows(merged)
            }}
          />
        ) : null}

        {!historyMatchOpen && rows.length > 0 ? (
          <div className="shrink-0 border-b border-zinc-200 bg-white px-3 py-2 sm:px-5 sm:py-3">
            <ActivityBillSearch
              inputId="rate-build-up-search"
              activities={searchableActivities}
              onSelect={openSearchedActivity}
            />
          </div>
        ) : null}

        <div
          ref={tableScrollRef}
          className={`rate-build-up-scroll min-h-0 flex-1 overflow-auto overscroll-contain px-2 py-2 touch-pan-x touch-pan-y sm:px-5 sm:py-4 ${
            historyMatchOpen ? "hidden" : ""
          }`}
        >
          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-6 py-12 text-center">
              <p className="text-sm font-medium text-zinc-700">No BOQ uploaded yet</p>
              <p className="mt-1 text-sm text-zinc-500">
                Exit this template and upload a Client BOQ on Rate analysis first.
              </p>
            </div>
          ) : (
            <div ref={templateCaptureRef} className="rate-build-up-pdf-capture bg-white">
            <table className="w-full min-w-[2100px] border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-20">
                <tr className="border-b-2 border-zinc-900 bg-zinc-900 text-left text-white">
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      className={`bg-zinc-900 px-3 py-3 font-semibold ${column.align === "left" ? "text-left" : "text-right"}`}
                    >
                      {column.label}
                    </th>
                  ))}
                  <th className="no-print w-24 bg-zinc-900 px-3 py-3 text-right font-semibold">
                    Delete
                  </th>
                </tr>
              </thead>
              <tbody key={tableEpoch}>
                {rows.slice(0, visibleRowCount).map((row, rowIndex) => (
                  <RateBuildUpTableRow
                    key={row.id}
                    row={row}
                    rowIndex={rowIndex}
                    resolved={resolvedRows[rowIndex]}
                    active={row.id === activeRowId}
                    columns={columns}
                    renderCell={renderCell}
                    onDelete={deleteRow}
                    onContextMenu={(index, x, y) => setContextMenu({ rowIndex: index, x, y })}
                  />
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>

        <p className="hidden shrink-0 border-t border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-600 sm:block sm:px-5">
          Plant cost = fuel cost + plant hire. Material cost = material qty × unit price. Total cost =
          labour + plant + material.
          {contractMode === "sub"
            ? " Direct cost is that total. Allowable rate = (direct rate × overheads %) + direct rate. Allowable cost = allowable rate × daily production. Bill rate = (allowable rate × profit %) + allowable rate. Bill cost = bill rate × daily production."
            : " Actual cost is that total. Bill cost = bill rate × daily production. Main contractor margin = bill cost − actual cost. Allowable columns stay hidden in this mode."}{" "}
          Use + for plant rows; rates sit on Grand total.
        </p>
      </div>

      <RateBuildUpLibraryPanel
        projectId={projectId}
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onCopied={() => {}}
      />

      {contextMenu ? (
        <div
          className="fixed z-[150] min-w-[11rem] rounded-lg border border-zinc-200 bg-white py-1 shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onMouseLeave={() => setContextMenu(null)}
        >
          <button
            type="button"
            className="block w-full px-3 py-2 text-left text-sm text-zinc-800 hover:bg-zinc-50"
            onClick={() => copyRowGroup(contextMenu.rowIndex)}
          >
            Copy row
          </button>
          <button
            type="button"
            className="block w-full px-3 py-2 text-left text-sm text-zinc-800 hover:bg-zinc-50"
            onClick={() => replaceRowGroup(contextMenu.rowIndex)}
          >
            Replace row
          </button>
        </div>
      ) : null}

      {pendingMode ? (
        <div
          className="fixed inset-0 z-[160] flex items-center justify-center bg-zinc-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm rate build-up mode"
        >
          <div className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-5 shadow-2xl">
            <h2 className="text-lg font-semibold text-zinc-900">
              Change to {pendingMode === "sub" ? "Subcontractor mode" : "Main contractor mode"}?
            </h2>
            <p className="mt-3 text-sm leading-6 text-zinc-700">
              Are you sure you want to change from{" "}
              {contractMode === "sub" ? "Subcontractor mode" : "Main contractor mode"} to{" "}
              {pendingMode === "sub" ? "Subcontractor mode" : "Main contractor mode"}?
            </p>
            <p className="mt-3 text-sm leading-6 text-zinc-800">
              {pendingMode === "sub"
                ? "Subcontractor mode: Head QS margin = allowable cost − actual cost. Margin % = (allowable cost − actual cost) / allowable cost × 100."
                : "Main contractor mode: Head QS margin = bill cost − actual cost. Margin % = (bill cost − actual cost) / bill cost × 100."}
            </p>
            <p className="mt-2 text-sm leading-6 text-zinc-600">
              {pendingMode === "sub"
                ? "This is different from Main contractor mode, which uses bill cost − actual cost."
                : "This is different from Subcontractor mode, which uses allowable cost − actual cost."}
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingMode(null)}
                className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 hover:bg-zinc-50"
              >
                No
              </button>
              <button
                type="button"
                onClick={() => {
                  saveRateBuildUpMode(projectId, pendingMode)
                  setContractMode(pendingMode)
                  syncBoqRatesFromBuildUp(projectId)
                  setPendingMode(null)
                }}
                className="rounded-lg border border-zinc-900 bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-800"
              >
                Yes, change mode
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pricingFileOpen ? (
        <PricingFileView
          projectId={projectId}
          projectName={projectName}
          onClose={() => {
            setPricingFileOpen(false)
            reloadRateBuildUpFromStore()
          }}
          onOpenFuel={() => {
            setPricingFileOpen(false)
            setFuelAllocationOpen(true)
          }}
        />
      ) : null}

      {fuelAllocationOpen ? (
        <FuelAllocationView
          projectId={projectId}
          projectName={projectName}
          onClose={() => {
            setFuelAllocationOpen(false)
            reloadRateBuildUpFromStore()
          }}
        />
      ) : null}
    </div>
  )
}

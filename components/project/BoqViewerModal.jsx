"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import ActivityBillSearch, { scrollToActivityRow } from "@/components/project/ActivityBillSearch"
import Icon from "@/components/icon/icon"
import { readRateBuildUpMode } from "@/lib/actualCostAnalysis"
import { formatBoqRate, parseBoqRateInput } from "@/lib/boqData"
import { calculateBoqBillCost } from "@/lib/boqBillCost.mjs"
import { billNumberForBoqItem } from "@/lib/boqNumberedRows"
import { isBillDisplayRow, withBillSectionTotals } from "@/lib/boqBillSections"

function GrowingTextarea({ value, onChange, ariaLabel, className }) {
  const ref = useRef(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    element.style.height = "auto"
    element.style.height = `${Math.max(element.scrollHeight, 40) + 2}px`
  }, [value])

  return (
    <textarea
      ref={ref}
      rows={1}
      wrap="soft"
      value={value}
      onChange={onChange}
      aria-label={ariaLabel}
      className={className}
    />
  )
}

function draftCost(item) {
  const rate = parseBoqRateInput(item?.billRate)
  const quantity = parseBoqRateInput(item?.quantity)
  return calculateBoqBillCost(rate, quantity) ?? ""
}

function draftActualCost(item) {
  const rate = parseBoqRateInput(item?.actualRate)
  const quantity = parseBoqRateInput(item?.quantity)
  return calculateBoqBillCost(rate, quantity) ?? ""
}

function draftAllowableCost(item) {
  const rate = parseBoqRateInput(item?.allowableRate)
  const quantity = parseBoqRateInput(item?.quantity)
  return calculateBoqBillCost(rate, quantity) ?? ""
}

function draftFromBoq(boq) {
  return (boq?.items ?? []).map((item) => ({
    id: item.id,
    itemName: item.itemName ?? "",
    unit: item.unit ?? "",
    itemNo: billNumberForBoqItem(item),
    quantity: item.quantity ?? "",
    allowableRate: item.allowableRate ?? "",
    actualRate: item.actualRate ?? "",
    billRate: item.billRate ?? "",
    rate: item.billRate ?? "",
    cost: draftCost(item),
  }))
}

function boqDraftKey(boq) {
  return `${boq.id}-${(boq.items ?? [])
    .map((item) => `${item.id}:${item.itemName}:${item.unit ?? ""}:${item.quantity ?? ""}:${item.actualRate ?? ""}:${item.allowableRate ?? ""}:${item.billRate ?? ""}:${item.cost ?? ""}`)
    .join("|")}`
}

function normalizeDraftItems(draftItems) {
  return draftItems
    .map((item) => {
      const quantity = parseBoqRateInput(item.quantity)
      const billRate = parseBoqRateInput(item.billRate)
      const allowableRate = parseBoqRateInput(item.allowableRate)
      const rate = billRate
      const cost = calculateBoqBillCost(billRate, quantity)
      return {
        id: item.id,
        itemName: String(item.itemName ?? "").trim(),
        unit: String(item.unit ?? "").trim(),
        itemNo: String(item.itemNo ?? "").trim(),
        quantity,
        allowableRate,
        actualRate: item.actualRate === "N/A" ? "N/A" : parseBoqRateInput(item.actualRate),
        billRate,
        rate,
        cost,
      }
    })
    .filter((item) => {
      if (!item.itemName) return false
      return (
        Boolean(item.itemNo) ||
        parseBoqRateInput(item.billRate) !== null ||
        parseBoqRateInput(item.allowableRate) !== null ||
        parseBoqRateInput(item.quantity) !== null
      )
    })
}

function BoqViewerModalContent({
  boq,
  projectId = "",
  editable = true,
  onClose,
  onSave,
  onViewPdf,
  initialItemId = "",
}) {
  const [draftItems, setDraftItems] = useState(() => draftFromBoq(boq))
  const [saveError, setSaveError] = useState("")
  const [activeItemId, setActiveItemId] = useState("")
  const [contractMode, setContractMode] = useState(() =>
    readRateBuildUpMode(projectId || boq?.projectId)
  )
  const tableScrollRef = useRef(null)
  const subcontractor = contractMode === "sub"
  useEffect(() => {
    const ownerId = projectId || boq?.projectId
    const onMode = (event) => {
      if (event.detail?.projectId && ownerId && event.detail.projectId !== ownerId) return
      setContractMode(event.detail?.mode === "sub" ? "sub" : "main")
    }
    window.addEventListener("rodcroft-rate-build-up-mode", onMode)
    return () => window.removeEventListener("rodcroft-rate-build-up-mode", onMode)
  }, [projectId, boq?.projectId])
  useEffect(() => {
    if (!initialItemId) return undefined
    setActiveItemId(initialItemId)
    const timer = window.setTimeout(() => {
      scrollToActivityRow(tableScrollRef.current, "data-boq-item-id", initialItemId)
    }, 80)
    return () => window.clearTimeout(timer)
  }, [initialItemId])

  const searchableActivities = useMemo(
    () =>
      draftItems
        .map((item, index) => ({
          id: item.id,
          index,
          billNo: String(item.itemNo ?? "").trim(),
          description: String(item.itemName ?? "").trim(),
        }))
        .filter((item) => item.description),
    [draftItems]
  )
  const displayItems = useMemo(
    () =>
      withBillSectionTotals(draftItems, {
        billOf: (item) => item.itemNo,
        costOf: (item) => ({
          billCost: draftCost(item),
          allowableCost: draftAllowableCost(item),
          actualCost: draftActualCost(item),
          directCost: draftActualCost(item),
        }),
      }),
    [draftItems]
  )

  const updateItem = (itemId, field, value) => {
    setDraftItems((current) =>
      current.map((item) => (item.id === itemId ? { ...item, [field]: value } : item))
    )
    setSaveError("")
  }

  const persistItems = (items, { allowEmpty = false } = {}) => {
    const normalized = normalizeDraftItems(items)
    if (!allowEmpty && normalized.length === 0) {
      setSaveError("Add at least one BOQ row with a description (and item number or quantity/rate).")
      return false
    }
    onSave?.(normalized)
    setSaveError("")
    return true
  }

  const handleSave = () => {
    persistItems(draftItems)
  }

  const handleDeleteRow = (item) => {
    const label = String(item.itemName ?? "").trim() || "this row"
    const confirmed = window.confirm(
      `Delete "${label}" from this BOQ?\n\nIt will also be removed from Rate build up and every page that uses this BOQ.`
    )
    if (!confirmed) return

    const next = draftItems.filter((row) => row.id !== item.id)
    setDraftItems(next)
    persistItems(next, { allowEmpty: true })
  }

  const hasChanges =
    JSON.stringify(draftItems) !==
    JSON.stringify(
      (boq.items ?? []).map((item) => ({
        id: item.id,
        itemName: item.itemName ?? "",
        unit: item.unit ?? "",
        itemNo: item.itemNo ?? "",
        quantity: item.quantity ?? "",
        allowableRate: item.allowableRate ?? "",
        billRate: item.billRate ?? "",
        rate: item.billRate ?? "",
        cost: draftCost(item),
      }))
    )

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="boq-viewer-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-zinc-200 bg-zinc-50 px-6 py-4">
          <div className="min-w-0">
            <h2 id="boq-viewer-title" className="text-xl font-semibold text-zinc-900">
              {boq.name}
            </h2>
            <p className="mt-1 text-sm text-zinc-500">
              {boq.fileName ? `${boq.fileName} · ` : ""}
              {draftItems.length} item{draftItems.length === 1 ? "" : "s"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close BOQ viewer"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-600 transition hover:bg-zinc-100"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        {draftItems.length > 0 ? (
          <div className="shrink-0 border-b border-zinc-200 bg-white px-6 py-3">
            <ActivityBillSearch
              inputId="view-boq-search"
              activities={searchableActivities}
              onSelect={(item) => {
                if (!item?.id) return
                setActiveItemId(item.id)
                window.setTimeout(() => {
                  scrollToActivityRow(tableScrollRef.current, "data-boq-item-id", item.id)
                }, 40)
              }}
            />
          </div>
        ) : null}

        <div ref={tableScrollRef} className="min-h-0 flex-1 overflow-auto">
          <table className="min-w-full border-separate border-spacing-0 text-sm">
            <thead className="sticky top-0 z-30">
              <tr>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-left font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)] w-24">
                  Bill No.
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-left font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)] min-w-[18rem] w-[40%]">
                  Description
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-left font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  Unit
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  BOQ quantity
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  Direct rate
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  Direct costs
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  Bill rate
                </th>
                <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                  Bill cost
                </th>
                {subcontractor ? (
                  <>
                    <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                      Allowable rate
                    </th>
                    <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)]">
                      Allowable cost
                    </th>
                  </>
                ) : null}
                {editable && onSave ? (
                  <th className="sticky top-0 z-30 border border-zinc-200 bg-zinc-100 px-3 py-2 text-right font-semibold text-zinc-800 shadow-[0_1px_0_0_rgb(228,228,231)] w-24">
                    Delete
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {displayItems.map((item) => (
                <tr
                  key={item.id}
                  data-boq-item-id={item.id}
                  className={`align-top ${
                    isBillDisplayRow(item)
                      ? "bg-zinc-100 font-semibold"
                      : item.id === activeItemId
                        ? "bg-emerald-50 ring-2 ring-inset ring-emerald-500"
                        : "bg-white"
                  }`}
                >
                  {isBillDisplayRow(item) ? (
                    <>
                      <td className="border border-zinc-200 px-2 py-1.5" />
                      <td className="border border-zinc-200 px-2 py-1.5" colSpan={2}>
                        {item.itemName}
                      </td>
                      <td className="border border-zinc-200 px-2 py-1.5" />
                      <td className="border border-zinc-200 px-2 py-1.5" />
                      <td className="border border-zinc-200 px-2 py-1.5 text-right tabular-nums">
                        {item.actualCost == null || item.actualCost === "" ? "" : formatBoqRate(item.actualCost)}
                      </td>
                      <td className="border border-zinc-200 px-2 py-1.5" />
                      <td className="border border-zinc-200 px-2 py-1.5 text-right tabular-nums">
                        {item.billCost == null || item.billCost === "" ? "" : formatBoqRate(item.billCost)}
                      </td>
                      {subcontractor ? (
                        <>
                          <td className="border border-zinc-200 px-2 py-1.5" />
                          <td className="border border-zinc-200 px-2 py-1.5 text-right tabular-nums">
                            {item.allowableCost == null || item.allowableCost === ""
                              ? ""
                              : formatBoqRate(item.allowableCost)}
                          </td>
                        </>
                      ) : null}
                      {editable && onSave ? <td className="border border-zinc-200 px-2 py-1.5" /> : null}
                    </>
                  ) : (
                  <>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top w-24 max-w-[7rem] whitespace-normal break-words [overflow-wrap:anywhere]">
                    {editable ? (
                      <GrowingTextarea
                        value={item.itemNo || ""}
                        onChange={(event) => {
                          const raw = event.target.value.trim()
                          const stored = String(item.itemNo ?? "")
                          const parentMatch = stored.match(/^(\d+(?:\.\d+)*)([a-z])$/i)
                          if (parentMatch && /^[a-z]$/i.test(raw)) {
                            updateItem(item.id, "itemNo", `${parentMatch[1]}${raw.toLowerCase()}`)
                            return
                          }
                          updateItem(item.id, "itemNo", raw)
                        }}
                        ariaLabel="Bill number"
                        className="box-border block w-full min-h-[2.5rem] resize-none overflow-hidden whitespace-pre-wrap break-words rounded border border-zinc-200 bg-white px-2 py-1.5 text-sm font-medium leading-snug text-zinc-900 outline-none [overflow-wrap:anywhere] ring-emerald-600/20 focus:border-emerald-400 focus:ring-2"
                      />
                    ) : (
                      <span className="block whitespace-pre-wrap break-words px-1 text-sm font-medium leading-snug text-zinc-900 [overflow-wrap:anywhere]">
                        {item.itemNo || "—"}
                      </span>
                    )}
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top min-w-[18rem] max-w-[28rem] whitespace-normal break-words [overflow-wrap:anywhere]">
                    {editable ? (
                      <GrowingTextarea
                        value={item.itemName}
                        onChange={(event) => updateItem(item.id, "itemName", event.target.value)}
                        ariaLabel="Activity description"
                        className="box-border block w-full min-h-[2.5rem] resize-none overflow-hidden whitespace-pre-wrap break-words rounded border border-zinc-200 bg-white px-2 py-1.5 text-sm leading-snug text-zinc-900 outline-none [overflow-wrap:anywhere] ring-emerald-600/20 focus:border-emerald-400 focus:ring-2"
                      />
                    ) : (
                      <span className="block whitespace-pre-wrap break-words px-1 text-sm leading-snug text-zinc-900 [overflow-wrap:anywhere]">
                        {item.itemName}
                      </span>
                    )}
                  </td>
                  <td className="max-w-[8rem] border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words [overflow-wrap:anywhere]">
                    {editable ? (
                      <GrowingTextarea
                        value={item.unit ?? ""}
                        onChange={(event) => updateItem(item.id, "unit", event.target.value)}
                        ariaLabel="Unit"
                        className="box-border block w-full min-h-[2.5rem] resize-none overflow-hidden whitespace-pre-wrap break-words rounded border border-zinc-200 bg-white px-2 py-1.5 text-sm leading-snug text-zinc-900 outline-none [overflow-wrap:anywhere] ring-emerald-600/20 focus:border-emerald-400 focus:ring-2"
                      />
                    ) : (
                      <span className="block whitespace-pre-wrap break-words px-1 text-zinc-900 [overflow-wrap:anywhere]">{item.unit || "—"}</span>
                    )}
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5">
                    {editable ? (
                      <input
                        type="text"
                        inputMode="decimal"
                        value={item.quantity ?? ""}
                        onChange={(event) => updateItem(item.id, "quantity", event.target.value)}
                        className="w-24 rounded border border-zinc-200 bg-white px-2 py-1.5 text-right text-sm tabular-nums text-zinc-900 outline-none ring-emerald-600/20 focus:border-emerald-400 focus:ring-2"
                      />
                    ) : (
                      <span className="block px-1 text-right tabular-nums text-zinc-900">
                        {item.quantity === "" || item.quantity == null ? "—" : item.quantity}
                      </span>
                    )}
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                    <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                      {formatBoqRate(item.actualRate)}
                    </span>
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                    <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                      {(() => {
                        const liveCost = draftActualCost(item)
                        return liveCost === "" || liveCost == null ? "—" : formatBoqRate(liveCost)
                      })()}
                    </span>
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                    <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                      {formatBoqRate(item.billRate)}
                    </span>
                  </td>
                  <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                    <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                      {(() => {
                        const liveCost = draftCost(item)
                        return liveCost === "" || liveCost == null ? "—" : formatBoqRate(liveCost)
                      })()}
                    </span>
                  </td>
                  {subcontractor ? (
                    <>
                      <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                        <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                          {formatBoqRate(item.allowableRate)}
                        </span>
                      </td>
                      <td className="border border-zinc-200 px-2 py-1.5 align-top whitespace-normal break-words">
                        <span className="block whitespace-pre-wrap break-words px-1 text-right tabular-nums text-zinc-900">
                          {(() => {
                            const liveCost = draftAllowableCost(item)
                            return liveCost === "" || liveCost == null ? "—" : formatBoqRate(liveCost)
                          })()}
                        </span>
                      </td>
                    </>
                  ) : null}
                  {editable && onSave ? (
                    <td className="border border-zinc-200 px-2 py-1.5 align-top text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteRow(item)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-50"
                        aria-label={`Delete ${item.itemName || "row"}`}
                      >
                        <Icon name="trash-2" size={14} />
                        Delete
                      </button>
                    </td>
                  ) : null}
                  </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 border-t border-zinc-200 bg-zinc-50 px-6 py-3">
          {saveError ? <p className="mb-2 text-sm text-red-600">{saveError}</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-600">
              Delete removes the row from this BOQ.
            </p>
            {editable && onSave ? (
              <div className="flex shrink-0 gap-2">
                {onViewPdf ? (
                  <button
                    type="button"
                    onClick={() => onViewPdf(boq)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100"
                  >
                    <Icon name="file-down" size={15} />
                    View BOQ PDF
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={!hasChanges}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Save changes
                </button>
              </div>
            ) : (
              <div className="flex shrink-0 gap-2">
                {onViewPdf ? (
                  <button
                    type="button"
                    onClick={() => onViewPdf(boq)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100"
                  >
                    <Icon name="file-down" size={15} />
                    View BOQ PDF
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-800"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function BoqViewerModal({
  boq,
  projectId = "",
  editable = true,
  onClose,
  onSave,
  onViewPdf,
  initialItemId = "",
}) {
  if (!boq) return null

  return (
    <BoqViewerModalContent
      key={boqDraftKey(boq)}
      boq={boq}
      projectId={projectId}
      editable={editable}
      onClose={onClose}
      onSave={onSave}
      onViewPdf={onViewPdf}
      initialItemId={initialItemId}
    />
  )
}

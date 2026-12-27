"use client"

import { useMemo, useState } from "react"
import {
  applyApprovedHistoryMatches,
  buildBoqHistoryMatchRows,
  historyDescriptionExists,
  skipBoqHistoryMatch,
  suggestHistoryDescriptions,
} from "@/lib/boqHistoryMatch"

export default function BoqHistoryMatchPanel({ projectId, onDone }) {
  const initialRows = useMemo(() => buildBoqHistoryMatchRows(projectId), [projectId])
  const [rows, setRows] = useState(initialRows)
  const [activeHistoryId, setActiveHistoryId] = useState("")
  const [historyDraft, setHistoryDraft] = useState("")

  const suggestions = useMemo(() => {
    if (!activeHistoryId) return []
    return suggestHistoryDescriptions(projectId, historyDraft, 8)
  }, [activeHistoryId, historyDraft, projectId])

  const updateRow = (id, patch) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const commitHistoryDescription = (row, typed) => {
    const next = String(typed ?? "").trim()
    if (historyDescriptionExists(projectId, next)) {
      updateRow(row.id, { historyDescription: next, historySourceDescription: next })
      return
    }
    const suggestion = suggestHistoryDescriptions(projectId, next, 1)[0]
    if (suggestion) {
      updateRow(row.id, { historyDescription: suggestion, historySourceDescription: suggestion })
      return
    }
    updateRow(row.id, { historyDescription: row.historyDescription })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
      <div className="shrink-0 border-b border-zinc-200 px-3 py-3 sm:px-5">
        <h2 className="text-lg font-semibold text-zinc-900">Match previous BOQ descriptions</h2>
        <p className="mt-1 text-sm text-zinc-600">
          Tick a row to copy that Fortress history rate build up onto the currently uploaded item.
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 py-3 sm:px-5">
        <table className="w-full min-w-[52rem] border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky top-0 border border-zinc-700 bg-zinc-900 px-3 py-2 text-left font-semibold text-white">
                Bill
              </th>
              <th className="sticky top-0 border border-zinc-700 bg-zinc-900 px-3 py-2 text-left font-semibold text-white">
                Fortress History description
              </th>
              <th className="sticky top-0 border border-zinc-700 bg-zinc-900 px-3 py-2 text-left font-semibold text-white">
                Currently uploaded description
              </th>
              <th className="sticky top-0 border border-zinc-700 bg-zinc-900 px-3 py-2 text-center font-semibold text-white">
                Approve
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="border border-zinc-200 px-3 py-2 align-top text-zinc-700">{row.billNo || "—"}</td>
                <td className="border border-zinc-200 px-2 py-2 align-top">
                  <textarea
                    value={activeHistoryId === row.id ? historyDraft : row.historyDescription}
                    onFocus={() => {
                      setActiveHistoryId(row.id)
                      setHistoryDraft(row.historyDescription)
                    }}
                    onChange={(event) => {
                      setActiveHistoryId(row.id)
                      setHistoryDraft(event.target.value)
                      updateRow(row.id, { historyDescription: event.target.value })
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Tab") return
                      event.preventDefault()
                      const suggestion = suggestions[0]
                      if (suggestion) {
                        setHistoryDraft(suggestion)
                        updateRow(row.id, {
                          historyDescription: suggestion,
                          historySourceDescription: suggestion,
                        })
                      } else {
                        commitHistoryDescription(row, historyDraft)
                        setHistoryDraft(row.historyDescription)
                      }
                    }}
                    onBlur={() => {
                      commitHistoryDescription(row, historyDraft || row.historyDescription)
                      setActiveHistoryId("")
                    }}
                    rows={3}
                    className="w-full resize-y rounded-md border border-zinc-300 px-2 py-1.5 text-sm text-zinc-900"
                  />
                  {activeHistoryId === row.id && suggestions.length > 0 ? (
                    <div className="mt-1 rounded-md border border-zinc-200 bg-zinc-50 p-1">
                      {suggestions.map((text) => (
                        <button
                          key={text}
                          type="button"
                          className="block w-full rounded px-2 py-1 text-left text-xs text-zinc-700 hover:bg-white"
                          onMouseDown={(event) => {
                            event.preventDefault()
                            setHistoryDraft(text)
                            updateRow(row.id, {
                              historyDescription: text,
                              historySourceDescription: text,
                            })
                          }}
                        >
                          {text}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </td>
                <td className="border border-zinc-200 px-2 py-2 align-top">
                  <textarea
                    value={row.uploadedDescription}
                    onChange={(event) => updateRow(row.id, { uploadedDescription: event.target.value })}
                    rows={3}
                    className="w-full resize-y rounded-md border border-zinc-300 px-2 py-1.5 text-sm text-zinc-900"
                  />
                </td>
                <td className="border border-zinc-200 px-3 py-2 text-center align-top">
                  <input
                    type="checkbox"
                    checked={Boolean(row.approved && row.historyDescription)}
                    disabled={!row.historyDescription}
                    onChange={(event) => updateRow(row.id, { approved: event.target.checked })}
                    aria-label={`Approve match for bill ${row.billNo || row.uploadedDescription}`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 border-t border-zinc-200 px-3 py-3 sm:px-5">
        <button
          type="button"
          className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white"
          onClick={() => {
            applyApprovedHistoryMatches(projectId, rows)
            onDone?.()
          }}
        >
          Use approved matches
        </button>
        <button
          type="button"
          className="rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-800"
          onClick={() => {
            skipBoqHistoryMatch(projectId)
            onDone?.()
          }}
        >
          Continue without matching
        </button>
      </div>
    </div>
  )
}

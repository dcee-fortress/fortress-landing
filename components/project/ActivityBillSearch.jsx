"use client"

import { useEffect, useMemo, useRef, useState } from "react"

export default function ActivityBillSearch({ activities, onSelect, inputId = "activity-bill-search" }) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const boxRef = useRef(null)

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return []
    return activities
      .filter((item) => {
        const description = String(item.description ?? "").toLowerCase()
        const billNo = String(item.billNo ?? "").toLowerCase()
        return description.includes(needle) || (billNo && billNo.includes(needle))
      })
      .slice(0, 8)
  }, [activities, query])

  useEffect(() => {
    const onPointerDown = (event) => {
      if (!boxRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [])

  const choose = (item) => {
    setQuery(item.description)
    setOpen(false)
    onSelect?.(item)
  }

  return (
    <div ref={boxRef} className="relative w-full max-w-xl">
      <label className="sr-only" htmlFor={inputId}>
        Search activity description
      </label>
      <input
        id={inputId}
        type="search"
        value={query}
        placeholder="Search an activity description"
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && matches[0]) {
            event.preventDefault()
            choose(matches[0])
          }
          if (event.key === "Escape") setOpen(false)
        }}
        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 outline-none ring-emerald-600/20 placeholder:text-zinc-400 focus:border-emerald-500 focus:ring-2"
      />
      {open && query.trim() ? (
        <ul className="absolute z-40 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg">
          {matches.length === 0 ? (
            <li className="px-3 py-2 text-sm text-zinc-500">No activity matches that description.</li>
          ) : (
            matches.map((item) => (
              <li key={`${item.id}-${item.index}`}>
                <button
                  type="button"
                  onClick={() => choose(item)}
                  className="flex w-full items-start gap-3 px-3 py-2 text-left text-sm hover:bg-emerald-50"
                >
                  <span className="w-16 shrink-0 tabular-nums font-semibold text-zinc-900">
                    {item.billNo || "—"}
                  </span>
                  <span className="min-w-0 text-zinc-700">{item.description}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  )
}

export function scrollToActivityRow(root, attribute, id) {
  if (!root || !id) return
  const rowEl = [...root.querySelectorAll(`[${attribute}]`)].find(
    (element) => element.getAttribute(attribute) === id
  )
  if (!rowEl) return
  rowEl.scrollIntoView({ block: "center", behavior: "smooth" })
  const field = rowEl.querySelector("textarea") || rowEl.querySelector("input")
  field?.focus()
}

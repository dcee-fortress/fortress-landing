"use client"

import { useEffect } from "react"
import Icon from "@/components/icon/icon"

const buttonClass =
  "inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-medium text-zinc-800 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"

export default function EntryUndoButton({
  canUndo,
  onUndo,
  canRedo = false,
  onRedo,
  className = "",
}) {
  useEffect(() => {
    const onKeyDown = (event) => {
      const key = String(event.key || "").toLowerCase()
      const mod = event.ctrlKey || event.metaKey
      if (!mod) return
      const isUndo = key === "z" && !event.shiftKey
      const isRedo = key === "y" || (key === "z" && event.shiftKey)
      if (isUndo && canUndo) {
        event.preventDefault()
        onUndo?.()
        return
      }
      if (isRedo && onRedo && canRedo) {
        event.preventDefault()
        onRedo?.()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [canUndo, canRedo, onUndo, onRedo])

  return (
    <>
      <button
        type="button"
        onClick={() => onUndo?.()}
        disabled={!canUndo}
        title="Undo last change (Ctrl+Z)"
        className={`${buttonClass} ${className}`.trim()}
      >
        <Icon name="undo" size={15} />
        Undo
      </button>
      {onRedo ? (
        <button
          type="button"
          onClick={() => onRedo?.()}
          disabled={!canRedo}
          title="Redo last undone change (Ctrl+Y)"
          className={`${buttonClass} ${className}`.trim()}
        >
          <Icon name="redo" size={15} />
          Redo
        </button>
      ) : null}
    </>
  )
}

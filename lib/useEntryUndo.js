"use client"

import { useCallback, useEffect, useRef, useState } from "react"

const rememberedStacks = new Map()

function stackFor(storageKey) {
  if (!storageKey) return null
  let stack = rememberedStacks.get(storageKey)
  if (!stack) {
    stack = []
    rememberedStacks.set(storageKey, stack)
    if (rememberedStacks.size > 12) {
      const oldest = rememberedStacks.keys().next().value
      rememberedStacks.delete(oldest)
    }
  }
  return stack
}

function cloneRows(rows) {
  const list = Array.isArray(rows) ? rows : []
  try {
    if (typeof structuredClone === "function") return structuredClone(list)
  } catch {
    // Fall through to JSON clone.
  }
  try {
    return JSON.parse(JSON.stringify(list))
  } catch {
    // Circular / oversized rows — shallow copy so undo still works for plain cells.
    return list.map((row) => (row && typeof row === "object" ? { ...row } : row))
  }
}

/**
 * Office-style undo for entry tables. Call `trackBeforeChange(currentRows)` before
 * applying an edit (optionally with a sessionKey so keystrokes in one cell share
 * one undo step), then `undo()` returns the previous rows to restore.
 */
export function useEntryUndo({ limit = 40, storageKey = "", shallow = false } = {}) {
  const stackRef = useRef(storageKey ? stackFor(storageKey) : [])
  const sessionRef = useRef(null)
  const [depth, setDepth] = useState(() => stackRef.current.length)

  useEffect(() => {
    if (!storageKey) return
    const stack = stackFor(storageKey)
    stackRef.current = stack
    setDepth(stack.length)
  }, [storageKey])

  const trackBeforeChange = useCallback(
    (currentRows, sessionKey = null) => {
      if (sessionKey != null) {
        if (sessionRef.current === sessionKey) return
        sessionRef.current = sessionKey
      } else {
        sessionRef.current = null
      }
      const wasEmpty = stackRef.current.length === 0
      const snapshot = shallow
        ? (Array.isArray(currentRows) ? currentRows : []).map((row) =>
            row && typeof row === "object" ? { ...row } : row
          )
        : cloneRows(currentRows)
      stackRef.current.push(snapshot)
      if (stackRef.current.length > limit) {
        stackRef.current.splice(0, stackRef.current.length - limit)
      }
      if (wasEmpty) setDepth(stackRef.current.length)
    },
    [limit, shallow]
  )

  const endEditSession = useCallback(() => {
    sessionRef.current = null
  }, [])

  const undo = useCallback(() => {
    if (stackRef.current.length === 0) return null
    const restored = stackRef.current.pop()
    sessionRef.current = null
    setDepth(stackRef.current.length)
    return restored
  }, [])

  const clear = useCallback(() => {
    stackRef.current.splice(0, stackRef.current.length)
    sessionRef.current = null
    setDepth(0)
  }, [])

  return {
    canUndo: depth > 0,
    trackBeforeChange,
    endEditSession,
    undo,
    clear,
  }
}

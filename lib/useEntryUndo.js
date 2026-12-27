"use client"

import { useCallback, useEffect, useRef, useState } from "react"

const rememberedStacks = new Map()

function stackFor(storageKey) {
  if (!storageKey) return null
  let stack = rememberedStacks.get(storageKey)
  if (!stack) {
    stack = { undo: [], redo: [] }
    rememberedStacks.set(storageKey, stack)
    if (rememberedStacks.size > 12) {
      const oldest = rememberedStacks.keys().next().value
      rememberedStacks.delete(oldest)
    }
  }
  if (Array.isArray(stack)) {
    stack = { undo: stack, redo: [] }
    rememberedStacks.set(storageKey, stack)
  }
  if (!Array.isArray(stack.undo)) stack.undo = []
  if (!Array.isArray(stack.redo)) stack.redo = []
  return stack
}

function cloneSnapshot(value) {
  try {
    if (typeof structuredClone === "function") return structuredClone(value)
  } catch {
    // Fall through to JSON clone.
  }
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    // Circular / oversized rows — shallow copy so undo still works for plain cells.
    if (Array.isArray(value)) {
      return value.map((row) => (row && typeof row === "object" ? { ...row } : row))
    }
    return value && typeof value === "object" ? { ...value } : value
  }
}

function freshStacks() {
  return { undo: [], redo: [] }
}

/**
 * Office-style undo for entry tables. Call `trackBeforeChange(currentRows)` before
 * applying an edit (optionally with a sessionKey so keystrokes in one cell share
 * one undo step), then `undo(currentRows)` returns the previous rows to restore.
 * `redo(currentRows)` returns the state that undo stepped back from.
 */
export function useEntryUndo({ limit = 40, storageKey = "", shallow = false } = {}) {
  const stackRef = useRef(storageKey ? stackFor(storageKey) : freshStacks())
  const sessionRef = useRef(null)
  const [depth, setDepth] = useState(() => stackRef.current.undo.length)
  const [redoDepth, setRedoDepth] = useState(() => stackRef.current.redo.length)

  useEffect(() => {
    if (!storageKey) return
    const stack = stackFor(storageKey)
    stackRef.current = stack
    setDepth(stack.undo.length)
    setRedoDepth(stack.redo.length)
  }, [storageKey])

  const snapshotOf = useCallback(
    (currentRows) =>
      shallow
        ? (Array.isArray(currentRows) ? currentRows : []).map((row) =>
            row && typeof row === "object" ? { ...row } : row
          )
        : cloneSnapshot(currentRows),
    [shallow]
  )

  const trackBeforeChange = useCallback(
    (currentRows, sessionKey = null) => {
      if (sessionKey != null) {
        if (sessionRef.current === sessionKey) return
        sessionRef.current = sessionKey
      } else {
        sessionRef.current = null
      }
      const stacks = stackRef.current
      const wasEmpty = stacks.undo.length === 0
      stacks.undo.push(snapshotOf(currentRows))
      if (stacks.undo.length > limit) {
        stacks.undo.splice(0, stacks.undo.length - limit)
      }
      if (stacks.redo.length > 0) {
        stacks.redo.splice(0, stacks.redo.length)
        setRedoDepth(0)
      }
      if (wasEmpty) setDepth(stacks.undo.length)
    },
    [limit, snapshotOf]
  )

  const endEditSession = useCallback(() => {
    sessionRef.current = null
  }, [])

  const undo = useCallback(
    (currentRows) => {
      const stacks = stackRef.current
      if (stacks.undo.length === 0) return null
      const restored = stacks.undo.pop()
      if (currentRows !== undefined) {
        stacks.redo.push(snapshotOf(currentRows))
        if (stacks.redo.length > limit) {
          stacks.redo.splice(0, stacks.redo.length - limit)
        }
        setRedoDepth(stacks.redo.length)
      }
      sessionRef.current = null
      setDepth(stacks.undo.length)
      return restored
    },
    [limit, snapshotOf]
  )

  const redo = useCallback(
    (currentRows) => {
      const stacks = stackRef.current
      if (stacks.redo.length === 0) return null
      const restored = stacks.redo.pop()
      if (currentRows !== undefined) {
        stacks.undo.push(snapshotOf(currentRows))
        if (stacks.undo.length > limit) {
          stacks.undo.splice(0, stacks.undo.length - limit)
        }
        setDepth(stacks.undo.length)
      }
      sessionRef.current = null
      setRedoDepth(stacks.redo.length)
      return restored
    },
    [limit, snapshotOf]
  )

  const clear = useCallback(() => {
    const stacks = stackRef.current
    stacks.undo.splice(0, stacks.undo.length)
    stacks.redo.splice(0, stacks.redo.length)
    sessionRef.current = null
    setDepth(0)
    setRedoDepth(0)
  }, [])

  return {
    canUndo: depth > 0,
    canRedo: redoDepth > 0,
    trackBeforeChange,
    endEditSession,
    undo,
    redo,
    clear,
  }
}

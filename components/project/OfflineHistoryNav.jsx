"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import Icon from "@/components/icon/icon"

const STACK_KEY = "rodcroft-history-stack-v1"
const INDEX_KEY = "rodcroft-history-index-v1"

const buttonClass =
  "inline-flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"

function readStack() {
  try {
    const raw = window.sessionStorage.getItem(STACK_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : []
  } catch {
    return []
  }
}

function readIndex() {
  try {
    const value = Number(window.sessionStorage.getItem(INDEX_KEY))
    return Number.isFinite(value) ? value : -1
  } catch {
    return -1
  }
}

function writeHistory(stack, index) {
  try {
    window.sessionStorage.setItem(STACK_KEY, JSON.stringify(stack))
    window.sessionStorage.setItem(INDEX_KEY, String(index))
  } catch {
    /* quota */
  }
}

/**
 * App-level back / forward controls for the Rodcroft installable shell
 * (browser chrome is hidden in standalone / Capacitor).
 */
export default function OfflineHistoryNav() {
  const pathname = usePathname()
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)
  const [navigating, setNavigating] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined" || !pathname) return
    if (navigating) {
      setNavigating(false)
      const stack = readStack()
      const index = readIndex()
      setCanBack(index > 0)
      setCanForward(index >= 0 && index < stack.length - 1)
      return
    }

    const stack = readStack()
    let index = readIndex()
    const nextPath = `${pathname}${window.location.search || ""}`

    if (stack.length === 0) {
      writeHistory([nextPath], 0)
      setCanBack(false)
      setCanForward(false)
      return
    }

    if (index < 0 || index >= stack.length) {
      index = stack.length - 1
    }

    if (stack[index] === nextPath) {
      writeHistory(stack, index)
      setCanBack(index > 0)
      setCanForward(index < stack.length - 1)
      return
    }

    const trimmed = stack.slice(0, index + 1)
    trimmed.push(nextPath)
    const nextIndex = trimmed.length - 1
    writeHistory(trimmed.slice(-40), Math.min(nextIndex, 39))
    setCanBack(nextIndex > 0)
    setCanForward(false)
  }, [pathname, navigating])

  const go = (delta) => {
    const stack = readStack()
    const index = readIndex()
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= stack.length) return
    const target = stack[nextIndex]
    writeHistory(stack, nextIndex)
    setNavigating(true)
    setCanBack(nextIndex > 0)
    setCanForward(nextIndex < stack.length - 1)
    // Hard navigation so the service worker can serve cached HTML offline.
    window.location.assign(target)
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        aria-label="Go back"
        title="Back"
        disabled={!canBack}
        onClick={() => go(-1)}
        className={buttonClass}
      >
        <Icon name="arrow-left" size={20} />
      </button>
      <button
        type="button"
        aria-label="Go forward"
        title="Forward"
        disabled={!canForward}
        onClick={() => go(1)}
        className={buttonClass}
      >
        <Icon name="arrow-right" size={20} />
      </button>
    </div>
  )
}

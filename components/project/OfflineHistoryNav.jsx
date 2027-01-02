"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import Icon from "@/components/icon/icon"
import { needsHardOfflineNavigation } from "@/components/fortress/offline"

const STACK_KEY = "rodcroft-history-stack-v2"
const INDEX_KEY = "rodcroft-history-index-v2"
const PENDING_KEY = "rodcroft-history-pending-v2"
const MAX_STACK = 80

const buttonClass =
  "inline-flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-50 active:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"

function normalizePath(path) {
  const raw = String(path || "").trim()
  if (!raw) return "/"
  try {
    const url = new URL(raw, window.location.origin)
    let pathname = url.pathname || "/"
    if (pathname.length > 1 && pathname.endsWith("/")) {
      pathname = pathname.slice(0, -1)
    }
    return `${pathname}${url.search || ""}`
  } catch {
    const bare = raw.split("#")[0] || "/"
    if (bare.length > 1 && bare.endsWith("/")) return bare.slice(0, -1)
    return bare
  }
}

function readStack() {
  try {
    const raw = window.sessionStorage.getItem(STACK_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item) => typeof item === "string" && item)
      .map((item) => normalizePath(item))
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
    const safeStack = stack.slice(-MAX_STACK)
    const safeIndex = Math.max(0, Math.min(index, safeStack.length - 1))
    window.sessionStorage.setItem(STACK_KEY, JSON.stringify(safeStack))
    window.sessionStorage.setItem(INDEX_KEY, String(safeIndex))
  } catch {
    /* quota */
  }
}

function readPending() {
  try {
    return window.sessionStorage.getItem(PENDING_KEY) === "1"
  } catch {
    return false
  }
}

function writePending(active) {
  try {
    if (active) window.sessionStorage.setItem(PENDING_KEY, "1")
    else window.sessionStorage.removeItem(PENDING_KEY)
  } catch {
    /* quota */
  }
}

function syncButtons(stack, index) {
  return {
    canBack: index > 0,
    canForward: index >= 0 && index < stack.length - 1,
  }
}

/**
 * App-level back / forward for the Rodcroft shell.
 * Pending flag lives in sessionStorage so hard navigations (location.assign)
 * do not remount and collapse the stack to two entries.
 */
export default function OfflineHistoryNav() {
  const pathname = usePathname()
  const router = useRouter()
  const [canBack, setCanBack] = useState(false)
  const [canForward, setCanForward] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined" || !pathname) return

    const nextPath = normalizePath(`${pathname}${window.location.search || ""}`)
    let stack = readStack()
    let index = readIndex()
    const pending = readPending()

    if (pending) {
      writePending(false)
      if (stack.length === 0) {
        writeHistory([nextPath], 0)
        setCanBack(false)
        setCanForward(false)
        return
      }
      if (index < 0 || index >= stack.length) index = stack.length - 1

      if (stack[index] !== nextPath) {
        // Back/forward landed on a redirect — keep forward history intact.
        const nearby = stack.findIndex((item, i) => i >= Math.max(0, index - 1) && item === nextPath)
        if (nearby >= 0) {
          index = nearby
        } else {
          stack = [...stack]
          stack[index] = nextPath
        }
        writeHistory(stack, index)
      } else {
        writeHistory(stack, index)
      }

      const buttons = syncButtons(stack, index)
      setCanBack(buttons.canBack)
      setCanForward(buttons.canForward)
      return
    }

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
      const buttons = syncButtons(stack, index)
      setCanBack(buttons.canBack)
      setCanForward(buttons.canForward)
      return
    }

    // Same path already in the stack ahead/behind — jump index instead of cloning.
    const existing = stack.lastIndexOf(nextPath)
    if (existing >= 0 && existing <= index) {
      // Navigated to an earlier page without using our buttons (e.g. in-app link).
      // Truncate forward from that point only when it's a genuine new branch from mid-stack.
    }

    const trimmed = stack.slice(0, index + 1)
    if (trimmed[trimmed.length - 1] === nextPath) {
      writeHistory(trimmed, trimmed.length - 1)
      const buttons = syncButtons(trimmed, trimmed.length - 1)
      setCanBack(buttons.canBack)
      setCanForward(buttons.canForward)
      return
    }

    trimmed.push(nextPath)
    const nextIndex = trimmed.length - 1
    const stored = trimmed.slice(-MAX_STACK)
    const storedIndex = Math.min(nextIndex, stored.length - 1)
    writeHistory(stored, storedIndex)
    setCanBack(storedIndex > 0)
    setCanForward(false)
  }, [pathname])

  const go = (delta) => {
    const stack = readStack()
    let index = readIndex()
    if (index < 0 || index >= stack.length) index = stack.length - 1
    const nextIndex = index + delta
    if (nextIndex < 0 || nextIndex >= stack.length) return
    const target = stack[nextIndex]
    if (!target) return

    writeHistory(stack, nextIndex)
    writePending(true)
    const buttons = syncButtons(stack, nextIndex)
    setCanBack(buttons.canBack)
    setCanForward(buttons.canForward)
    // Soft nav keeps the open UI alive; hard-assign only when no saved screen can open in-app.
    window.dispatchEvent(new Event("rodcroft-route-pending"))
    if (!needsHardOfflineNavigation()) {
      router.push(target)
      return
    }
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

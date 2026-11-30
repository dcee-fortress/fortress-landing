"use client"

import { useCallback, useEffect, useState } from "react"
import Icon from "@/components/icon/icon"
import {
  describePendingSyncEntries,
  getOfflinePendingCount,
  manualRefreshSync,
} from "@/lib/offlineSync"
import { SYNC_STATUS_EVENT } from "@/lib/syncStatus"
import { readOnline } from "@/components/fortress/offline"

const headerButtonClass =
  "inline-flex h-11 w-11 shrink-0 touch-manipulation items-center justify-center rounded-xl border border-zinc-300 bg-white text-zinc-700 transition hover:border-zinc-400 hover:bg-zinc-50 active:bg-zinc-100 lg:h-11 lg:w-auto lg:gap-2 lg:px-3"

/**
 * Standalone PWA has no browser refresh — this is the manual Sync / Refresh control
 * plus a Pending Sync badge for phone-only edits.
 */
export default function OfflineSyncHeaderControls() {
  const [pendingCount, setPendingCount] = useState(0)
  const [pendingLabels, setPendingLabels] = useState([])
  const [syncing, setSyncing] = useState(false)
  const [online, setOnline] = useState(true)

  const refreshPending = useCallback(() => {
    setPendingCount(getOfflinePendingCount())
    setPendingLabels(describePendingSyncEntries())
    setOnline(readOnline())
  }, [])

  useEffect(() => {
    refreshPending()
    const onAny = () => refreshPending()
    const onStatus = (event) => {
      const state = event?.detail?.state
      // Background/silent sync must not lock the Sync button or feel like a hang.
      if (event?.detail?.silent === true) {
        if (state === "synced" || state === "offline") refreshPending()
        return
      }
      setSyncing(state === "syncing")
      refreshPending()
    }
    window.addEventListener("online", onAny)
    window.addEventListener("offline", onAny)
    window.addEventListener("grove-offline-sync", onAny)
    window.addEventListener(SYNC_STATUS_EVENT, onStatus)
    return () => {
      window.removeEventListener("online", onAny)
      window.removeEventListener("offline", onAny)
      window.removeEventListener("grove-offline-sync", onAny)
      window.removeEventListener(SYNC_STATUS_EVENT, onStatus)
    }
  }, [refreshPending])

  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    // Hard cap so Sync never stays disabled forever on a hanging connection.
    const watchdog = window.setTimeout(() => {
      setSyncing(false)
      refreshPending()
    }, 12_000)
    try {
      await manualRefreshSync()
    } finally {
      window.clearTimeout(watchdog)
      refreshPending()
      setSyncing(false)
    }
  }

  const pendingTitle =
    pendingCount > 0
      ? `Pending sync (${pendingCount}): ${pendingLabels.slice(0, 6).join(", ")}`
      : online
        ? "Refresh / Sync live data"
        : "Offline — tap to check when back online"

  return (
    <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
      {pendingCount > 0 ? (
        <span
          className="hidden max-w-[9.5rem] truncate rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-amber-900 sm:inline-flex"
          title={pendingTitle}
          role="status"
        >
          Pending Sync · {pendingCount}
        </span>
      ) : null}

      {pendingCount > 0 ? (
        <span
          className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white sm:hidden"
          title={pendingTitle}
          aria-label={`Pending sync ${pendingCount}`}
        >
          {pendingCount > 99 ? "99+" : pendingCount}
        </span>
      ) : null}

      <button
        type="button"
        aria-label={syncing ? "Syncing" : "Refresh / Sync"}
        title={pendingTitle}
        disabled={syncing}
        onClick={() => void handleSync()}
        className={`${headerButtonClass} disabled:opacity-60`}
      >
        <Icon
          name="refresh-cw"
          size={22}
          className={syncing ? "animate-spin" : undefined}
        />
        <span className="hidden text-sm font-medium lg:inline">
          {syncing ? "Syncing…" : "Sync"}
        </span>
      </button>
    </div>
  )
}

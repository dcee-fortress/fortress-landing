"use client"

import { useEffect, useState } from "react"
import { initCapacitorShell, isCapacitorNative } from "@/lib/capacitorApp"
import { applyPendingUpdateWhenOnline, readOnline } from "@/components/fortress/offline"
import {
  hydrateGroveStoreFromIndexedDb,
  hydrateGroveStoreFromSession,
  getGroveItem,
  setGroveItem,
} from "@/lib/groveClientStore"
import { SYNC_STATUS_EVENT } from "@/lib/syncStatus"
import { isRodcroftHost } from "@/lib/hostApps"
import { DASHBOARD_VIEWS, PROJECT_HOME_HUBS } from "@/lib/projectRoutes"
import {
  getOfflinePendingCount,
  hasOfflineQueue,
  hydrateOfflineQueueFromIndexedDb,
  syncOfflineEditsWhenOnline,
} from "@/lib/offlineSync"

/**
 * Registers the offline service worker, Capacitor shell, and Add-to-Home-Screen prompt
 * so Rodcroft can be installed from a link and used fully without signal.
 */
export default function OfflineAppBootstrap() {
  const [installEvent, setInstallEvent] = useState(null)
  const [showInstall, setShowInstall] = useState(false)
  const [offline, setOffline] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [pendingOffline, setPendingOffline] = useState(false)
  const [pendingCount, setPendingCount] = useState(0)

  useEffect(() => {
    const refresh = () => {
      setOffline(!readOnline())
      setPendingOffline(hasOfflineQueue())
      setPendingCount(getOfflinePendingCount())
    }
    const rememberPath = () => {
      try {
        if (window.location.pathname.startsWith("/project/")) {
          window.sessionStorage.setItem("rodcroft-last-path", window.location.pathname)
        }
      } catch {
        /* ignore */
      }
    }
    const syncIfOnline = () => {
      refresh()
      if (typeof navigator !== "undefined" && navigator.onLine === false) return
      syncOfflineEditsWhenOnline()
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") syncIfOnline()
    }
    refresh()
    rememberPath()
    syncIfOnline()
    window.addEventListener("online", syncIfOnline)
    window.addEventListener("offline", refresh)
    window.addEventListener("grove-offline-sync", refresh)
    window.addEventListener("popstate", rememberPath)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.removeEventListener("online", syncIfOnline)
      window.removeEventListener("offline", refresh)
      window.removeEventListener("grove-offline-sync", refresh)
      window.removeEventListener("popstate", rememberPath)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  useEffect(() => {
    const onStatus = (event) => {
      const state = event?.detail?.state
      // Background sync stays silent so the UI is not covered on weak links.
      setSyncing(state === "syncing" && event?.detail?.silent !== true)
      if (state === "synced" || state === "offline") {
        setSyncing(false)
        setPendingOffline(hasOfflineQueue())
        setPendingCount(getOfflinePendingCount())
      }
    }
    window.addEventListener(SYNC_STATUS_EVENT, onStatus)
    return () => window.removeEventListener(SYNC_STATUS_EVENT, onStatus)
  }, [])

  useEffect(() => {
    // Paint from last synced local data before any network work.
    hydrateGroveStoreFromSession()
    void hydrateGroveStoreFromIndexedDb({ onlyMissing: true })
    void hydrateOfflineQueueFromIndexedDb().then(() => {
      setPendingOffline(hasOfflineQueue())
      setPendingCount(getOfflinePendingCount())
      if (readOnline()) syncOfflineEditsWhenOnline()
    })
    // Migrate legacy site-report notes into the synced grove key once.
    try {
      if (!getGroveItem("grove-site-report-notes")) {
        const legacy = window.localStorage.getItem("grove-site-report-notes")
        if (legacy) {
          setGroveItem("grove-site-report-notes", legacy)
          void import("@/lib/saveToPostgres").then(({ saveGroveKey }) =>
            saveGroveKey("grove-site-report-notes", legacy)
          )
        }
      }
    } catch {
      /* ignore */
    }
    void initCapacitorShell()
  }, [])

  useEffect(() => {
    if (isCapacitorNative()) return undefined
    if (!("serviceWorker" in navigator)) return undefined

    let registration
    let updateSW = null
    let cancelled = false

    const onControllerChange = () => {
      // A new live version is ready. Load it now when the phone is online.
      // Offline keeps the saved copy until the network is back.
      if (!readOnline()) return
      window.location.reload()
    }

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange)

    /** Save the installed Rodcroft screens on this phone while a connection is available. */
    const prefetchShell = () => {
      if (!readOnline() || cancelled) return
      const paths = new Set([
        window.location.pathname,
        window.location.pathname.replace(/\/$/, "") || "/",
        "/~offline",
      ])
      try {
        const last = window.sessionStorage.getItem("rodcroft-last-path")
        if (last && last.startsWith("/project/")) paths.add(last)
      } catch {
        /* ignore */
      }
      const match = window.location.pathname.match(/^(\/project\/[^/]+)/)
      if (match) {
        const root = match[1]
        paths.add(root)
        for (const hub of PROJECT_HOME_HUBS) paths.add(`${root}/dashboard/${hub.view}`)
        for (const view of Object.keys(DASHBOARD_VIEWS)) paths.add(`${root}/dashboard/${view}`)
        ;[
          `${root}/dashboard/qs-overview/daily`,
          `${root}/dashboard/qs-overview/weekly`,
          `${root}/dashboard/qs-overview/monthly`,
          `${root}/dashboard/qs-overview/project-to-date`,
          `${root}/dashboard/rate-analysis/actual-cost`,
          `${root}/dashboard/fuel-schedule/daily`,
          `${root}/dashboard/fuel-schedule/weekly`,
          `${root}/dashboard/fuel-schedule/monthly`,
          `${root}/dashboard/fuel-schedule/project-to-date`,
          `${root}/dashboard/fuel-schedule/fuel-received/daily`,
          `${root}/dashboard/material-schedule/on-site/daily`,
          `${root}/dashboard/material-schedule/material-received/daily`,
          `${root}/dashboard/material-schedule/bulk-material-request/daily`,
          `${root}/dashboard/site-reports/daily`,
          `${root}/dashboard/site-reports/weekly`,
          `${root}/dashboard/site-reports/monthly`,
        ].forEach((path) => paths.add(path))
      }
      const list = [...paths]
      let index = 0
      const next = () => {
        if (cancelled || !readOnline() || index >= list.length) return
        const path = list[index]
        index += 1
        void fetch(path, {
          credentials: "same-origin",
          cache: "no-cache",
          headers: { Accept: "text/html" },
        })
          .catch(() => {})
          .finally(() => {
            window.setTimeout(next, 200)
          })
      }
      next()
    }

    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        registration = reg
        updateSW = () => {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: "SKIP_WAITING" })
          }
        }
        const tryUpdate = () => applyPendingUpdateWhenOnline(updateSW)
        window.addEventListener("online", tryUpdate)
        window.addEventListener("online", prefetchShell)
        if (reg.waiting && readOnline()) tryUpdate()
        // Warm page cache soon so the next online open matches airplane-mode speed.
        window.setTimeout(prefetchShell, 2_500)
      })
      .catch(() => {
        /* SW missing until production build generates public/sw.js */
      })

    return () => {
      cancelled = true
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange)
      window.removeEventListener("online", prefetchShell)
      if (registration) {
        /* keep SW registered */
      }
    }
  }, [])

  useEffect(() => {
    if (!isRodcroftHost(window.location.hostname)) return undefined
    if (isCapacitorNative()) return undefined
    if (window.matchMedia("(display-mode: standalone)").matches) return undefined
    if (window.navigator.standalone) return undefined

    const onBeforeInstall = (event) => {
      event.preventDefault()
      setInstallEvent(event)
      setShowInstall(true)
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall)

    // iOS Safari has no beforeinstallprompt — show Share → Add to Home Screen tip once.
    const isIos =
      /iphone|ipad|ipod/i.test(window.navigator.userAgent) &&
      !window.MSStream
    if (isIos && !window.sessionStorage.getItem("rodcroft-ios-install-tip")) {
      window.sessionStorage.setItem("rodcroft-ios-install-tip", "1")
      setShowInstall(true)
    }

    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall)
  }, [])

  const handleInstall = async () => {
    if (!installEvent) return
    installEvent.prompt()
    try {
      await installEvent.userChoice
    } catch {
      /* dismissed */
    }
    setInstallEvent(null)
    setShowInstall(false)
  }

  // Sync runs in the background and must not cover or reshape the open interface.
  // Only show connectivity banners that help the user (offline / pending upload).
  const banner =
    offline ? (
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 top-0 z-[80] bg-amber-500 px-3 py-1.5 text-center text-xs font-medium text-zinc-900"
      >
        Airplane / offline mode — full Rodcroft on this device. Changes save locally and sync when
        you reconnect.
      </div>
    ) : pendingOffline && !syncing ? (
      <div
        role="status"
        className="pointer-events-none fixed inset-x-0 top-0 z-[80] bg-emerald-600 px-3 py-1.5 text-center text-xs font-medium text-white"
      >
        {pendingCount > 0
          ? `${pendingCount} ${pendingCount === 1 ? "entry" : "entries"} saved offline — uploading now that you are online.`
          : "Uploading offline edits to the live database…"}
      </div>
    ) : null

  return (
    <>
      {banner}

      {showInstall ? (
        <div className="fixed inset-x-3 bottom-3 z-[90] mx-auto flex max-w-md flex-col gap-2 rounded-2xl border border-zinc-200 bg-white p-4 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4">
          <p className="text-sm font-semibold text-zinc-900">Install Rodcroft</p>
          <p className="text-xs text-zinc-600">
            {installEvent
              ? "Add Rodcroft to your home screen. After it opens once online, valuations and QS tools keep working in airplane mode."
              : "On iPhone: tap Share, then Add to Home Screen. Open it once online so pages are saved for offline use."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowInstall(false)}
              className="flex-1 rounded-lg border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-700"
            >
              {installEvent ? "Not now" : "Got it"}
            </button>
            {installEvent ? (
              <button
                type="button"
                onClick={() => void handleInstall()}
                className="flex-1 rounded-lg bg-zinc-900 px-3 py-2 text-sm font-medium text-white"
              >
                Install
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  )
}

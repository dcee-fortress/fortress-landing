"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import { initCapacitorShell, isCapacitorNative } from "@/lib/capacitorApp"
import {
  applyPendingUpdateWhenOnline,
  markNetworkUnusable,
  markNetworkUsable,
  readOnline,
} from "@/components/fortress/offline"
import {
  hydrateGroveStoreFromIndexedDb,
  hydrateGroveStoreFromSession,
  getGroveItem,
  setGroveItem,
} from "@/lib/groveClientStore"
import { SYNC_STATUS_EVENT } from "@/lib/syncStatus"
import { isRodcroftHost, isRodcroftProjectPath, RODCROFT_PROJECT_PATH } from "@/lib/hostApps"
import { warmInstalledRodcroftApp } from "@/lib/warmOfflineApp"
import {
  getOfflinePendingCount,
  hasOfflineQueue,
  hydrateOfflineQueueFromIndexedDb,
  readOfflineQueue,
  syncOfflineEditsWhenOnline,
} from "@/lib/offlineSync"

/**
 * Registers the offline service worker, Capacitor shell, and Add-to-Home-Screen prompt
 * so Rodcroft can be installed from a link and used fully without signal.
 */
export default function OfflineAppBootstrap() {
  const pathname = usePathname()
  const onProjectPath = isRodcroftProjectPath(pathname)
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
          window.localStorage.setItem("rodcroft-last-path", window.location.pathname)
        }
      } catch {
        /* ignore */
      }
    }
    let firstOpen = false
    const openHomeOnFirstLaunch = () => {
      try {
        firstOpen = window.sessionStorage.getItem("rodcroft-session-open") !== "1"
        window.sessionStorage.setItem("rodcroft-session-open", "1")
        if (!firstOpen) return
        const here = window.location.pathname.replace(/\/$/, "") || "/"
        const fortressHome =
          new URLSearchParams(window.location.search).get("platform") === "fortress"
        // A fresh Rodcroft open starts on the project home page.
        // Fortress stays on its own home. A deeper link still opens that screen.
        if (!fortressHome && (here === "/" || here === "/project")) {
          window.location.replace(RODCROFT_PROJECT_PATH)
        }
      } catch {
        /* stay on the page that opened */
      }
    }
    const restoreLastScreen = () => {
      try {
        if (firstOpen) return
        if (window.sessionStorage.getItem("rodcroft-restored-last") === "1") return
        const last = window.sessionStorage.getItem("rodcroft-last-path") || ""
        const here = window.location.pathname
        const hereProject = here.match(/^\/project\/([^/]+)$/)
        const lastProject = last.match(/^\/project\/([^/]+)/)
        if (!hereProject || !lastProject || hereProject[1] !== lastProject[1]) return
        if (!last.startsWith(`${here}/`)) return
        window.sessionStorage.setItem("rodcroft-restored-last", "1")
        window.location.replace(last)
      } catch {
        /* stay on the saved home */
      }
    }
    const probeNetwork = () => {
      const worker = navigator.serviceWorker?.controller
      if (!worker) return
      try {
        worker.postMessage({ type: "rodcroft-probe" })
      } catch {
        /* the worker is not ready yet */
      }
    }
    const syncIfOnline = () => {
      refresh()
      if (typeof navigator !== "undefined" && navigator.onLine === false) return
      syncOfflineEditsWhenOnline()
    }
    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      probeNetwork()
      syncIfOnline()
    }
    const onOnline = () => {
      markNetworkUsable()
      syncIfOnline()
    }
    const onOffline = () => {
      markNetworkUnusable()
      refresh()
      restoreLastScreen()
    }
    const onSwMessage = (event) => {
      const data = event?.data
      if (!data) return
      if (data.type === "rodcroft-probe-result") {
        if (data.ok) {
          markNetworkUsable()
          syncOfflineEditsWhenOnline()
        } else {
          restoreLastScreen()
        }
        refresh()
        return
      }
      if (data.type !== "rodcroft-open-cached-page") return
      const path = String(data.path || "")
      if (!path.startsWith("/")) return
      const here = `${window.location.pathname}${window.location.search}`
      if (path === here) return
      window.location.assign(path)
    }
    refresh()
    openHomeOnFirstLaunch()
    rememberPath()
    if (typeof navigator !== "undefined" && navigator.onLine === false) restoreLastScreen()
    syncIfOnline()
    const probeTimer = window.setInterval(probeNetwork, 20000)
    window.setTimeout(probeNetwork, 600)
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)
    navigator.serviceWorker?.addEventListener("message", onSwMessage)
    window.addEventListener("grove-offline-sync", refresh)
    window.addEventListener("popstate", rememberPath)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(probeTimer)
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
      navigator.serviceWorker?.removeEventListener("message", onSwMessage)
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
    void hydrateOfflineQueueFromIndexedDb().then(async () => {
      const queue = readOfflineQueue()
      const { runSystemStorageWrite } = await import("@/lib/sharedPersistence")
      runSystemStorageWrite(() => {
        for (const [key, entry] of Object.entries(queue)) {
          if (typeof entry?.value === "string") setGroveItem(key, entry.value)
        }
      })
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
    // Keep the saved app and entries after the phone or PC is switched off.
    // Without this, the browser may delete the offline copy to free space.
    const storage = navigator.storage
    if (!storage?.persist) return undefined
    storage.persist().catch(() => {})
    return undefined
  }, [])

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined

    let registration
    let updateSW = null
    let cancelled = false

    const userIsTyping = () => {
      const el = document.activeElement
      if (!el || el === document.body) return false
      const tag = el.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
      return Boolean(el.isContentEditable)
    }

    const reloadSavedScreen = () => {
      if (!readOnline() || cancelled) return
      if (userIsTyping()) {
        const el = document.activeElement
        const onDone = () => {
          el?.removeEventListener("blur", onDone)
          window.setTimeout(() => {
            if (!cancelled && readOnline()) window.location.reload()
          }, 400)
        }
        el?.addEventListener("blur", onDone)
        return
      }
      window.location.reload()
    }

    let hadController = Boolean(navigator.serviceWorker.controller)
    const onControllerChange = () => {
      // The first install takes over a page that was just downloaded. Nothing to reload.
      if (!hadController) {
        hadController = true
        return
      }
      // A published interface is ready. Load it when the phone is online and nobody is typing.
      reloadSavedScreen()
    }

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange)

    /** Save the whole Rodcroft interface on this phone while a connection is available. */
    const prefetchShell = () => {
      if (!readOnline() || cancelled) return
      void warmInstalledRodcroftApp({ isCancelled: () => cancelled || !readOnline() })
    }

    const checkForPushedUpdate = () => {
      if (cancelled || !readOnline() || !registration) return
      registration.update().catch(() => {})
      applyPendingUpdateWhenOnline(updateSW)
    }

    const checkPublishedInterface = () => {
      if (cancelled || !readOnline()) return
      const pageId = document.querySelector('meta[name="rodcroft-build"]')?.getAttribute("content") || ""
      void fetch("/api/app-build", { cache: "no-store", credentials: "same-origin" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body) => {
          if (cancelled || !readOnline()) return
          const liveId = String(body?.id || "")
          if (!liveId || liveId === "local" || pageId === liveId) return
          try {
            if (window.sessionStorage.getItem("rodcroft-refreshed-build") === liveId) return
            window.sessionStorage.setItem("rodcroft-refreshed-build", liveId)
          } catch {
            /* one reload is still attempted */
          }
          navigator.serviceWorker?.controller?.postMessage({
            type: "rodcroft-interface-published",
            id: liveId,
          })
          reloadSavedScreen()
        })
        .catch(() => {})
    }

    const onVisible = () => {
      if (document.visibilityState !== "visible") return
      checkForPushedUpdate()
      checkPublishedInterface()
    }

    window.addEventListener("online", checkForPushedUpdate)
    window.addEventListener("online", checkPublishedInterface)
    window.addEventListener("online", prefetchShell)
    document.addEventListener("visibilitychange", onVisible)

    void navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => {
        if (cancelled) return
        registration = reg
        updateSW = () => {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: "SKIP_WAITING" })
          }
        }
        if (reg.waiting && readOnline()) applyPendingUpdateWhenOnline(updateSW)
        window.setTimeout(checkForPushedUpdate, 1500)
        window.setTimeout(checkPublishedInterface, 1500)
        // Let the open page finish before saving other screens in the background.
        window.setTimeout(prefetchShell, 8000)
      })
      .catch(() => {
        /* SW missing until production build generates public/sw.js */
      })

    return () => {
      cancelled = true
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange)
      window.removeEventListener("online", checkForPushedUpdate)
      window.removeEventListener("online", checkPublishedInterface)
      window.removeEventListener("online", prefetchShell)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [])

  useEffect(() => {
    const rodcroftPage =
      isRodcroftHost(window.location.hostname) || isRodcroftProjectPath(window.location.pathname)
    if (!rodcroftPage) return undefined
    let manifest = document.head.querySelector('link[rel="manifest"]')
    if (!manifest) {
      manifest = document.createElement("link")
      manifest.rel = "manifest"
      document.head.appendChild(manifest)
    }
    if (manifest.getAttribute("href") !== "/rodcroft.webmanifest") {
      manifest.setAttribute("href", "/rodcroft.webmanifest")
    }
    if (isCapacitorNative()) return undefined
    if (window.matchMedia("(display-mode: standalone)").matches) return undefined
    if (window.navigator.standalone) return undefined

    const onBeforeInstall = (event) => {
      event.preventDefault()
      setInstallEvent(event)
      setShowInstall(true)
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall)
    if (window.__rodcroftInstall) {
      setInstallEvent(window.__rodcroftInstall)
      setShowInstall(true)
    }

    // iOS Safari has no beforeinstallprompt — show Share → Add to Home Screen tip once.
    const isIos =
      /iphone|ipad|ipod/i.test(window.navigator.userAgent) &&
      !window.MSStream
    if (isIos && !window.sessionStorage.getItem("rodcroft-ios-install-tip")) {
      window.sessionStorage.setItem("rodcroft-ios-install-tip", "1")
      setShowInstall(true)
    }

    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall)
  }, [onProjectPath])

  const handleInstall = async () => {
    if (!installEvent) return
    installEvent.prompt()
    try {
      await installEvent.userChoice
    } catch {
      /* dismissed */
    }
    window.__rodcroftInstall = null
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
        Offline — Rodcroft stays open on this phone. Entries sync when internet is back.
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
              ? "Install Rodcroft on this device. Open it once with internet so the interface is saved here. After that it opens with no signal. Internet is only for syncing entries."
              : "On iPhone: tap Share, then Add to Home Screen. Open it once with internet so the whole interface is saved on the phone."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                window.__rodcroftInstall = null
                setShowInstall(false)
              }}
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

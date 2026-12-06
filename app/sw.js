import { defaultCache } from "@serwist/next/worker"
import { Serwist, CacheFirst, ExpirationPlugin } from "serwist"
import { appHomeForHost, isRodcroftHost, RODCROFT_PROJECT_PATH } from "../lib/hostApps.js"

const PAGE_CACHE = "rodcroft-pages-v18"
const STATIC_CACHE = "rodcroft-static-v18"
const RSC_CACHE = "rodcroft-rsc-v18"

function homePath() {
  return appHomeForHost(self.location.hostname)
}

function offlineLabel() {
  return isRodcroftHost(self.location.hostname) ? "Opening Rodcroft…" : "Opening Fortress…"
}
/** When no cache exists, wait this long for network before falling through. */
const NETWORK_TIMEOUT_MS = 1200
const LEGACY_CACHES = [
  "rodcroft-pages",
  "rodcroft-static",
  "rodcroft-rsc",
  "rodcroft-pages-v2",
  "rodcroft-static-v2",
  "rodcroft-rsc-v2",
  "rodcroft-pages-v3",
  "rodcroft-static-v3",
  "rodcroft-rsc-v3",
  "rodcroft-pages-v4",
  "rodcroft-static-v4",
  "rodcroft-rsc-v4",
  "rodcroft-pages-v5",
  "rodcroft-static-v5",
  "rodcroft-rsc-v5",
  "rodcroft-pages-v6",
  "rodcroft-static-v6",
  "rodcroft-rsc-v6",
  "rodcroft-pages-v7",
  "rodcroft-static-v7",
  "rodcroft-rsc-v7",
  "rodcroft-pages-v8",
  "rodcroft-static-v8",
  "rodcroft-rsc-v8",
  "rodcroft-pages-v9",
  "rodcroft-static-v9",
  "rodcroft-rsc-v9",
  "rodcroft-pages-v10",
  "rodcroft-static-v10",
  "rodcroft-rsc-v10",
  "rodcroft-pages-v11",
  "rodcroft-static-v11",
  "rodcroft-rsc-v11",
  "rodcroft-pages-v12",
  "rodcroft-static-v12",
  "rodcroft-rsc-v12",
  "rodcroft-pages-v13",
  "rodcroft-static-v13",
  "rodcroft-rsc-v13",
  "rodcroft-pages-v14",
  "rodcroft-static-v14",
  "rodcroft-rsc-v14",
  "rodcroft-pages-v15",
  "rodcroft-static-v15",
  "rodcroft-rsc-v15",
  "rodcroft-pages-v16",
  "rodcroft-static-v16",
  "rodcroft-rsc-v16",
  "rodcroft-pages-v17",
  "rodcroft-static-v17",
  "rodcroft-rsc-v17",
]

function isRscRequest(request) {
  if (!request) return false
  const accept = request.headers.get("accept") || ""
  if (accept.includes("text/x-component")) return true
  try {
    const url = new URL(request.url)
    return url.searchParams.has("_rsc")
  } catch {
    return false
  }
}

function documentUrlFromRequest(request) {
  const url = new URL(request.url)
  url.searchParams.delete("_rsc")
  url.hash = ""
  return url
}

function isDeviceOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false
}

/**
 * Exact page match only. Never substitute project home / another QS page for a
 * different route — that made Head QS / fuel schedule "not open".
 */
async function matchCachedPage(pathnameWithSearch) {
  const cache = await caches.open(PAGE_CACHE)
  const direct = await cache.match(pathnameWithSearch, { ignoreSearch: false })
  if (direct) return direct

  try {
    const absolute = new URL(pathnameWithSearch, self.location.origin).href
    const byHref = await cache.match(absolute, { ignoreSearch: false })
    if (byHref) return byHref
  } catch {
    /* ignore */
  }

  return null
}

/** Last-resort shell when offline and the exact route was never cached. */
async function matchOfflineShellFallback(pathnameWithSearch) {
  const cache = await caches.open(PAGE_CACHE)
  if (!isRodcroftHost(self.location.hostname)) {
    const home = "/"
    return (
      (await cache.match(home)) ||
      (await cache.match(new URL(home, self.location.origin).href)) ||
      (await caches.match("/~offline")) ||
      null
    )
  }
  try {
    const wanted = new URL(pathnameWithSearch, self.location.origin)
    const match = wanted.pathname.match(/^\/project\/([^/]+)/)
    if (match) {
      const home = `/project/${match[1]}`
      const homeHit =
        (await cache.match(home)) ||
        (await cache.match(new URL(home, self.location.origin).href))
      if (homeHit) return homeHit
    }
  } catch {
    /* ignore */
  }
  const home = homePath()
  return (
    (await cache.match(home)) ||
    (await cache.match(new URL(home, self.location.origin).href)) ||
    (await caches.match("/~offline")) ||
    null
  )
}

async function putPageCache(pathKey, absoluteHref, response) {
  if (!response?.ok) return
  const cache = await caches.open(PAGE_CACHE)
  await Promise.all([
    cache.put(pathKey, response.clone()).catch(() => {}),
    absoluteHref ? cache.put(absoluteHref, response.clone()).catch(() => {}) : Promise.resolve(),
  ])
}

async function cacheDocumentHtml(request) {
  if (isDeviceOffline()) return
  try {
    const url = documentUrlFromRequest(request)
    const response = await fetch(url.href, {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    })
    if (!response.ok) return
    await putPageCache(url.pathname + url.search, url.href, response)
  } catch {
    /* offline or blocked */
  }
}

function fetchWithTimeout(request, timeoutMs = NETWORK_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer))
}

async function revalidateNavigation(request, pathKey, absoluteHref) {
  try {
    const response = await fetch(request)
    if (response.ok) await putPageCache(pathKey, absoluteHref, response.clone())
    return response
  } catch {
    return null
  }
}

/**
 * Online: load the live page first. Offline: open the saved page.
 * Never substitute a sibling QS route for a missing path.
 */
async function handleNavigationRequest({ request, event }) {
  const url = new URL(request.url)
  if (
    !isRodcroftHost(url.hostname) &&
    (url.pathname === RODCROFT_PROJECT_PATH || url.pathname.startsWith(`${RODCROFT_PROJECT_PATH}/`))
  ) {
    return Response.redirect(new URL("/", url.origin).href, 302)
  }
  const pathKey = url.pathname + url.search
  const offline = isDeviceOffline()

  // Online opens the live site. The saved copy is only for when the phone is offline.
  if (!offline) {
    try {
      const response = await fetchWithTimeout(request, 8000)
      if (response?.ok) {
        event?.waitUntil?.(putPageCache(pathKey, url.href, response.clone()))
        return response
      }
    } catch {
      /* weak signal — fall through to the saved page */
    }
  }

  const cached = await matchCachedPage(pathKey)
  if (cached) return cached

  if (offline) {
    const shell = await matchOfflineShellFallback(pathKey)
    if (shell) return shell
    return new Response(offlineLabel(), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  }

  try {
    const response = await fetchWithTimeout(request)
    if (response.ok) {
      event?.waitUntil?.(putPageCache(pathKey, url.href, response.clone()))
    }
    return response
  } catch {
    try {
      const response = await fetch(request)
      if (response.ok) {
        event?.waitUntil?.(putPageCache(pathKey, url.href, response.clone()))
      }
      return response
    } catch {
      const shell = await matchOfflineShellFallback(pathKey)
      if (shell) return shell
      return new Response(offlineLabel(), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
    }
  }
}

function isFuelScheduleRsc(request) {
  try {
    return new URL(request.url).pathname.includes("/dashboard/fuel-schedule")
  } catch {
    return false
  }
}

/**
 * Soft navigations: stale-while-revalidate for speed.
 * Fuel schedule stays network-first — empty RSC 503s were why it kept failing to open.
 * Online never returns an empty 503 (that blanks Next soft nav).
 */
async function handleRscRequest({ request, event }) {
  const offline = isDeviceOffline()
  const cache = await caches.open(RSC_CACHE)
  const fuelSchedule = isFuelScheduleRsc(request)
  const cached = await cache.match(request, { ignoreSearch: false })

  // Fuel schedule: always prefer live RSC when online so the daily list mounts.
  if (!offline && fuelSchedule) {
    try {
      const response = await fetch(request)
      if (response.ok) {
        event?.waitUntil?.(
          Promise.all([
            cache.put(request, response.clone()).catch(() => {}),
            cacheDocumentHtml(request),
          ])
        )
      }
      return response
    } catch {
      if (cached) return cached
      // Fall through to a real network retry without timeout — never empty 503 online.
      return fetch(request)
    }
  }

  if (cached) {
    if (!offline) {
      event?.waitUntil?.(
        (async () => {
          try {
            const response = await fetch(request)
            if (response.ok) {
              await Promise.all([
                cache.put(request, response.clone()).catch(() => {}),
                cacheDocumentHtml(request),
              ])
            }
          } catch {
            /* keep stale */
          }
        })()
      )
    }
    return cached
  }

  if (offline) {
    return new Response("", {
      status: 503,
      statusText: "Offline",
      headers: { "Cache-Control": "no-store" },
    })
  }

  try {
    const response = await fetchWithTimeout(request)
    if (response.ok) {
      event?.waitUntil?.(
        Promise.all([
          cache.put(request, response.clone()).catch(() => {}),
          cacheDocumentHtml(request),
        ])
      )
    }
    return response
  } catch {
    try {
      const response = await fetch(request)
      if (response.ok) {
        event?.waitUntil?.(
          Promise.all([
            cache.put(request, response.clone()).catch(() => {}),
            cacheDocumentHtml(request),
          ])
        )
      }
      return response
    } catch {
      // Online: do not hand Next an empty body — keep the request pending via opaque retry.
      return fetch(request)
    }
  }
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ request }) => request.mode === "navigate",
      handler: handleNavigationRequest,
    },
    {
      matcher: ({ request }) => isRscRequest(request),
      handler: handleRscRequest,
    },
    {
      matcher: ({ url, request }) =>
        url.pathname.startsWith("/_next/static/") ||
        url.pathname.startsWith("/_next/data/") ||
        url.pathname.startsWith("/icons/") ||
        url.pathname.startsWith("/tesseract/") ||
        url.pathname.startsWith("/pdfjs/") ||
        url.pathname === "/favicon.svg" ||
        (request.destination === "script" && url.pathname.startsWith("/_next/")),
      handler: new CacheFirst({
        cacheName: STATIC_CACHE,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 400,
            maxAgeSeconds: 30 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        matcher({ request }) {
          return request.destination === "document"
        },
      },
    ],
  },
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((name) => LEGACY_CACHES.includes(name))
          .map((name) => caches.delete(name))
      )
    )
  )
})

serwist.addEventListeners()

import { defaultCache } from "@serwist/next/worker"
import { Serwist, CacheFirst, ExpirationPlugin } from "serwist"

const PAGE_CACHE = "rodcroft-pages-v4"
const STATIC_CACHE = "rodcroft-static-v4"
const RSC_CACHE = "rodcroft-rsc-v4"
const START_URL = "/project/p-1789313935790"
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
  return (
    (await cache.match(START_URL)) ||
    (await cache.match(new URL(START_URL, self.location.origin).href)) ||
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
  if (typeof navigator !== "undefined" && navigator.onLine === false) return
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

/**
 * Online: network-first so fuel-schedule / QS routes always open the live page.
 * Offline: exact cached page only (never a wrong sibling route).
 */
async function handleNavigationRequest({ request, event }) {
  const url = new URL(request.url)
  const pathKey = url.pathname + url.search
  const offline = typeof navigator !== "undefined" && navigator.onLine === false

  if (offline) {
    const cached = await matchCachedPage(pathKey)
    if (cached) return cached
    const shell = await matchOfflineShellFallback(pathKey)
    if (shell) return shell
    return new Response("Opening Rodcroft…", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  }

  try {
    const response = await fetch(request)
    if (response.ok) {
      event?.waitUntil?.(putPageCache(pathKey, url.href, response.clone()))
    }
    return response
  } catch {
    const cached = await matchCachedPage(pathKey)
    if (cached) return cached
    const shell = await matchOfflineShellFallback(pathKey)
    if (shell) return shell
    return new Response("Opening Rodcroft…", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  }
}

/** Soft navigations must not reuse stale RSC after a deploy — that blanks fuel schedule. */
async function handleRscRequest({ request, event }) {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false
  const cache = await caches.open(RSC_CACHE)

  if (offline) {
    const cached = await cache.match(request, { ignoreSearch: false })
    if (cached) return cached
    return new Response("", {
      status: 503,
      statusText: "Offline",
      headers: { "Cache-Control": "no-store" },
    })
  }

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
    const cached = await cache.match(request, { ignoreSearch: false })
    if (cached) return cached
    return new Response("", {
      status: 503,
      statusText: "Offline",
      headers: { "Cache-Control": "no-store" },
    })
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

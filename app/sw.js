import { defaultCache } from "@serwist/next/worker"
import { Serwist, NetworkFirst, CacheFirst, ExpirationPlugin } from "serwist"

const PAGE_CACHE = "rodcroft-pages"
const STATIC_CACHE = "rodcroft-static"
const RSC_CACHE = "rodcroft-rsc"
const START_URL = "/project/p-1789313935790"

const pagePlugins = [
  new ExpirationPlugin({
    maxEntries: 120,
    maxAgeSeconds: 14 * 24 * 60 * 60,
  }),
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

async function matchCachedPage(pathnameWithSearch) {
  const cache = await caches.open(PAGE_CACHE)
  const direct = await cache.match(pathnameWithSearch, { ignoreSearch: false })
  if (direct) return direct
  const ignoreSearch = await cache.match(pathnameWithSearch, { ignoreSearch: true })
  if (ignoreSearch) return ignoreSearch

  const keys = await cache.keys()
  const projectKeys = keys.filter((req) => {
    try {
      const path = new URL(req.url).pathname
      return path.startsWith("/project/") || path.startsWith("/dashboard") || path.startsWith("/settings")
    } catch {
      return false
    }
  })

  // Prefer same project home if we can parse a project id from the request.
  try {
    const wanted = new URL(pathnameWithSearch, self.location.origin)
    const match = wanted.pathname.match(/^\/project\/([^/]+)/)
    if (match) {
      const home = `/project/${match[1]}`
      const homeHit =
        (await cache.match(home)) ||
        (await cache.match(new URL(home, self.location.origin).href))
      if (homeHit) return homeHit
      const sameProject = projectKeys.find((req) => new URL(req.url).pathname.startsWith(`/project/${match[1]}`))
      if (sameProject) {
        const hit = await cache.match(sameProject)
        if (hit) return hit
      }
    }
  } catch {
    /* ignore */
  }

  if (projectKeys[0]) {
    const hit = await cache.match(projectKeys[0])
    if (hit) return hit
  }

  return (
    (await cache.match(START_URL)) ||
    (await cache.match(new URL(START_URL, self.location.origin).href)) ||
    (await cache.match("/~offline")) ||
    null
  )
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
    const cache = await caches.open(PAGE_CACHE)
    await cache.put(url.pathname + url.search, response.clone())
    await cache.put(url.href, response.clone())
  } catch {
    /* offline or blocked */
  }
}

/**
 * Airplane mode: serve last cached page immediately.
 * Online: short network race, then cache.
 */
class OfflineFirstNavigation extends NetworkFirst {
  async handle(options) {
    const request = options.request
    const url = new URL(request.url)
    const pathKey = url.pathname + url.search

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      const cached = await matchCachedPage(pathKey)
      if (cached) return cached
    }

    try {
      return await super.handle(options)
    } catch {
      const cached = await matchCachedPage(pathKey)
      if (cached) return cached
      const offline = await caches.match("/~offline")
      if (offline) return offline
      return new Response("Opening Rodcroft…", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      })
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
      handler: new OfflineFirstNavigation({
        cacheName: PAGE_CACHE,
        networkTimeoutSeconds: 0.8,
        plugins: pagePlugins,
      }),
    },
    {
      // Soft navigations: if RSC is missing offline, return 503 so Next.js
      // falls back to a full document request the SW can answer from cache.
      matcher: ({ request }) => isRscRequest(request),
      handler: async ({ request, event }) => {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false
        const cache = await caches.open(RSC_CACHE)

        if (offline) {
          const cached =
            (await cache.match(request)) ||
            (await cache.match(request, { ignoreSearch: true }))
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
          const cached =
            (await cache.match(request)) ||
            (await cache.match(request, { ignoreSearch: true }))
          if (cached) return cached
          return new Response("", {
            status: 503,
            statusText: "Offline",
            headers: { "Cache-Control": "no-store" },
          })
        }
      },
    },
    {
      matcher: ({ url, request }) =>
        url.pathname.startsWith("/_next/static/") ||
        url.pathname.startsWith("/_next/data/") ||
        url.pathname.startsWith("/icons/") ||
        url.pathname === "/favicon.svg" ||
        (request.destination === "script" && url.pathname.startsWith("/_next/")),
      handler: new CacheFirst({
        cacheName: STATIC_CACHE,
        plugins: [
          new ExpirationPlugin({
            maxEntries: 320,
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

serwist.addEventListeners()

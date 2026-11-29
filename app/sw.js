import { defaultCache } from "@serwist/next/worker"
import { Serwist, CacheFirst, ExpirationPlugin } from "serwist"

const PAGE_CACHE = "rodcroft-pages"
const STATIC_CACHE = "rodcroft-static"
const RSC_CACHE = "rodcroft-rsc"
const START_URL = "/project/p-1789313935790"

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

  try {
    const wanted = new URL(pathnameWithSearch, self.location.origin)
    const match = wanted.pathname.match(/^\/project\/([^/]+)/)
    if (match) {
      const home = `/project/${match[1]}`
      const homeHit =
        (await cache.match(home)) ||
        (await cache.match(new URL(home, self.location.origin).href))
      if (homeHit) return homeHit
      const sameProject = projectKeys.find((req) =>
        new URL(req.url).pathname.startsWith(`/project/${match[1]}`),
      )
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

async function putPageCache(pathKey, absoluteHref, response) {
  if (!response?.ok) return
  const cache = await caches.open(PAGE_CACHE)
  await Promise.all([
    cache.put(pathKey, response.clone()).catch(() => {}),
    absoluteHref ? cache.put(absoluteHref, response.clone()).catch(() => {}) : Promise.resolve(),
  ])
}

async function refreshPageInBackground(request, pathKey) {
  try {
    const url = documentUrlFromRequest(request)
    const response = await fetch(url.href, {
      credentials: "same-origin",
      headers: { Accept: "text/html" },
    })
    if (!response.ok) return
    await putPageCache(pathKey, url.href, response)
  } catch {
    /* offline or blocked */
  }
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

/** Cache-first navigation: open cached HTML immediately (<1s), refresh in background when online. */
async function handleNavigationRequest({ request, event }) {
  const url = new URL(request.url)
  const pathKey = url.pathname + url.search
  const cached = await matchCachedPage(pathKey)
  const offline = typeof navigator !== "undefined" && navigator.onLine === false

  if (cached) {
    if (!offline) {
      event?.waitUntil?.(refreshPageInBackground(request, pathKey))
    }
    return cached
  }

  if (offline) {
    const offlinePage = await caches.match("/~offline")
    if (offlinePage) return offlinePage
    return new Response("Opening Rodcroft…", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    })
  }

  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null
    const timer =
      controller && typeof self.setTimeout === "function"
        ? self.setTimeout(() => controller.abort(), 6_000)
        : 0
    const response = await fetch(request, controller ? { signal: controller.signal } : undefined)
    if (timer) self.clearTimeout(timer)
    if (response.ok) {
      event?.waitUntil?.(putPageCache(pathKey, url.href, response.clone()))
    }
    return response
  } catch {
    const offlinePage = await caches.match("/~offline")
    if (offlinePage) return offlinePage
    return new Response("Opening Rodcroft…", {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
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
      // Soft navigations: prefer cached RSC; offline missing → 503 so Next falls back to document.
      matcher: ({ request }) => isRscRequest(request),
      handler: async ({ request, event }) => {
        const offline = typeof navigator !== "undefined" && navigator.onLine === false
        const cache = await caches.open(RSC_CACHE)
        const cached =
          (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }))

        if (cached) {
          if (!offline) {
            event?.waitUntil?.(
              fetch(request)
                .then((response) => {
                  if (response.ok) {
                    return Promise.all([
                      cache.put(request, response.clone()).catch(() => {}),
                      cacheDocumentHtml(request),
                    ])
                  }
                  return null
                })
                .catch(() => null),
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
          const controller = typeof AbortController !== "undefined" ? new AbortController() : null
          const timer =
            controller && typeof self.setTimeout === "function"
              ? self.setTimeout(() => controller.abort(), 5_000)
              : 0
          const response = await fetch(
            request,
            controller ? { signal: controller.signal } : undefined
          )
          if (timer) self.clearTimeout(timer)
          if (response.ok) {
            event?.waitUntil?.(
              Promise.all([
                cache.put(request, response.clone()).catch(() => {}),
                cacheDocumentHtml(request),
              ]),
            )
          }
          return response
        } catch {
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

serwist.addEventListeners()

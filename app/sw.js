import { defaultCache } from "@serwist/next/worker"
import { Serwist, CacheFirst, ExpirationPlugin, NetworkOnly } from "serwist"
import { appHomeForHost, isFortressCeoHost, isRodcroftHost, isRodcroftProjectPath, isRodcroftShellHost, RODCROFT_PROJECT_PATH } from "../lib/hostApps.js"

const PAGE_CACHE = "rodcroft-pages-v26"
const STATIC_CACHE = "rodcroft-static-v26"
const RSC_CACHE = "rodcroft-rsc-v26"

function hostName(hostname) {
  return String(hostname || "")
    .toLowerCase()
    .split(":")[0]
    .trim()
}

/** Localhost opens the Rodcroft shell. Fortress CEO hosts must not. */
function isRodcroftShell(hostname) {
  return isRodcroftShellHost(hostName(hostname))
}

function isRodcroftDocument(hostname, pathname) {
  if (isFortressCeoHost(hostname)) return false
  return isRodcroftShell(hostname) || isRodcroftProjectPath(pathname)
}

function homePath() {
  return isRodcroftShell(self.location.hostname)
    ? RODCROFT_PROJECT_PATH
    : appHomeForHost(self.location.hostname)
}

/**
 * A cold Rodcroft page from Cape Town often takes well over 12s.
 * Aborting sooner, then finding an empty cache, is why the next page never opened.
 */
const NETWORK_TIMEOUT_MS = 45000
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
  "rodcroft-pages-v18",
  "rodcroft-static-v18",
  "rodcroft-rsc-v18",
  "rodcroft-pages-v19",
  "rodcroft-static-v19",
  "rodcroft-rsc-v19",
  "rodcroft-pages-v20",
  "rodcroft-static-v20",
  "rodcroft-rsc-v20",
  "rodcroft-pages-v21",
  "rodcroft-static-v21",
  "rodcroft-rsc-v21",
  "rodcroft-pages-v22",
  "rodcroft-static-v22",
  "rodcroft-rsc-v22",
  "rodcroft-pages-v23",
  "rodcroft-static-v23",
  "rodcroft-rsc-v23",
  "rodcroft-pages-v24",
  "rodcroft-static-v24",
  "rodcroft-rsc-v24",
  "rodcroft-pages-v25",
  "rodcroft-static-v25",
  "rodcroft-rsc-v25",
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
 * A restarted PC often still says "online" when there is no internet.
 * Until a fetch actually succeeds, open the saved screen instead of waiting.
 */
let networkReachable = false

/**
 * Empty until this phone learns a newer interface was published.
 * Saved screens stay on the device while this is empty.
 */
// Cloudflare builds bake their id in, so a restarted worker still replaces older saved screens.
let livePublishedBuild = typeof self.__RODCROFT_BUILD_ID === "string" ? self.__RODCROFT_BUILD_ID : ""

function storedBuildId(response) {
  try {
    return response?.headers?.get("x-rodcroft-build") || ""
  } catch {
    return ""
  }
}

function needsPublishedRefresh(response) {
  if (!livePublishedBuild || !response) return false
  return storedBuildId(response) !== livePublishedBuild
}

/**
 * Exact page match only. Never substitute project home / another QS page for a
 * different route — that made Head QS / fuel schedule "not open".
 */
async function matchCachedPage(pathnameWithSearch) {
  const cache = await caches.open(PAGE_CACHE)
  const pathOnly = String(pathnameWithSearch || "").split("?")[0]
  const keys = [...new Set([pathnameWithSearch, pathOnly].filter(Boolean))]
  for (const key of keys) {
    const direct = await cache.match(key, { ignoreVary: true })
    if (direct) return direct
    try {
      const absolute = new URL(key, self.location.origin).href
      const byHref = await cache.match(absolute, { ignoreVary: true })
      if (byHref) return byHref
      const loose = await cache.match(absolute, { ignoreSearch: true, ignoreVary: true })
      if (loose) return loose
    } catch {
      /* ignore */
    }
  }
  return null
}

/** Last-resort shell when offline and the exact route was never cached. */
async function matchOfflineShellFallback(pathnameWithSearch) {
  const cache = await caches.open(PAGE_CACHE)
  if (!isRodcroftDocument(self.location.hostname, pathnameWithSearch)) {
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
      const homeOpts = { ignoreVary: true }
      const homeHit =
        (await cache.match(home, homeOpts)) ||
        (await cache.match(new URL(home, self.location.origin).href, homeOpts))
      if (homeHit) return homeHit
    }
  } catch {
    /* ignore */
  }
  const home = homePath()
  const homeOpts = { ignoreVary: true }
  return (
    (await cache.match(home, homeOpts)) ||
    (await cache.match(new URL(home, self.location.origin).href, homeOpts)) ||
    (await caches.match("/~offline")) ||
    null
  )
}

/**
 * Vercel sends Cache-Control: no-store on Rodcroft pages. Chrome then refuses
 * cache.put, so airplane mode had no saved app to open. Strip that header first.
 */
async function responseSafeToStore(response, pathKey, buildId) {
  const headers = new Headers(response.headers)
  const cacheControl = headers.get("cache-control") || ""
  if (/no-store/i.test(cacheControl)) {
    const cleaned = cacheControl
      .replace(/no-store/gi, "")
      .replace(/,\s*,/g, ",")
      .replace(/^,\s*|,\s*$/g, "")
      .trim()
    headers.set("cache-control", cleaned || "private, max-age=0")
  }
  headers.delete("vary")
  if (pathKey) headers.set("x-rodcroft-path", pathKey)
  if (buildId) headers.set("x-rodcroft-build", buildId)
  const body = await response.blob()
  const type = `${headers.get("content-type") || ""} ${body.type || ""}`
  if (!headers.get("x-rodcroft-build") && type.includes("text/html")) {
    try {
      const html = await body.text()
      const match = html.match(/name="rodcroft-build"\s+content="([^"]*)"/i)
      if (match?.[1]) headers.set("x-rodcroft-build", match[1])
      return new Response(html, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    } catch {
      /* keep the original body */
    }
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

async function putPageCache(pathKey, absoluteHref, response) {
  if (!response?.ok) return
  let stored
  try {
    stored = await responseSafeToStore(response, pathKey)
  } catch {
    return
  }
  const cache = await caches.open(PAGE_CACHE)
  const pathOnly = String(pathKey || "").split("?")[0]
  await Promise.all([
    cache.put(pathKey, stored.clone()).catch(() => {}),
    pathOnly && pathOnly !== pathKey ? cache.put(pathOnly, stored.clone()).catch(() => {}) : Promise.resolve(),
    absoluteHref ? cache.put(absoluteHref, stored.clone()).catch(() => {}) : Promise.resolve(),
    pathOnly
      ? cache.put(new URL(pathOnly, self.location.origin).href, stored.clone()).catch(() => {})
      : Promise.resolve(),
    warmStaticAssets(stored.clone()),
  ])
}

/** Saved HTML still needs its scripts on the phone, or airplane mode opens a blank page. */
async function warmStaticAssets(response) {
  const contentType = response.headers.get("content-type") || ""
  if (!contentType.includes("text/html")) return
  let html = ""
  try {
    html = await response.text()
  } catch {
    return
  }
  await saveStaticAssets(html, /(?:src|href)="(\/_next\/static\/[^"]+)"/g)
}

async function saveStaticAssets(text, pattern) {
  const urls = new Set()
  let match = pattern.exec(text)
  while (match && urls.size < 250) {
    urls.add(match[1])
    match = pattern.exec(text)
  }
  if (!urls.size) return
  const cache = await caches.open(STATIC_CACHE)
  await Promise.all([...urls].map((path) => saveStaticAsset(cache, path)))
}

async function saveStaticAsset(cache, path) {
  const absolute = new URL(path, self.location.origin).href
  if (await cache.match(absolute)) return
  try {
    const asset = await fetch(absolute)
    if (asset.ok) await cache.put(absolute, asset)
  } catch {
    /* next online open fills anything still missing */
  }
}

const BUILD_ASSETS = typeof self.__RODCROFT_ASSETS === "string"
  ? self.__RODCROFT_ASSETS.split(",").filter(Boolean)
  : []
let buildAssetsSaved = null

/** Save every script of this build, including the ones pages load later. */
function saveBuildAssets() {
  if (!BUILD_ASSETS.length || isDeviceOffline()) return Promise.resolve()
  buildAssetsSaved ??= (async () => {
    const cache = await caches.open(STATIC_CACHE)
    const have = new Set((await cache.keys()).map((key) => new URL(key.url).pathname))
    const queue = BUILD_ASSETS.filter((path) => !have.has(path))
    const worker = async () => {
      while (queue.length) await saveStaticAsset(cache, queue.shift())
    }
    await Promise.all(Array.from({ length: 6 }, worker))
  })()
    .catch(() => {})
    .finally(() => {
      buildAssetsSaved = null
    })
  return buildAssetsSaved
}

function offlineShellDocument() {
  const rodcroft = isRodcroftDocument(self.location.hostname, self.location.pathname)
  const home = rodcroft ? RODCROFT_PROJECT_PATH : homePath()
  const brand = rodcroft ? "Rodcroft" : "Fortress"
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${brand}</title></head><body style="margin:0;font-family:system-ui,sans-serif;background:#f4f4f5;color:#18181b;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:24px"><main><p style="letter-spacing:.08em;text-transform:uppercase;font-size:12px;color:#71717a">${brand}</p><h1 style="font-size:24px;margin:8px 0">Check connection</h1><p style="max-width:28rem;color:#52525b">Saved pages and entries stay on this phone. Check connection to send new work.</p><p><a href="${home}" style="color:#18181b;font-weight:600">Open ${brand}</a></p></main></body></html>`
  return new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  })
}

async function cacheDocumentHtml(request) {
  if (isDeviceOffline()) return
  try {
    const url = documentUrlFromRequest(request)
    const pathKey = url.pathname + url.search
    const cached = await matchCachedPage(pathKey)
    if (cached && !needsPublishedRefresh(cached)) return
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

/**
 * Re-fetch inside the worker. A navigation request cannot be passed to fetch()
 * with a new signal — Chrome throws, the cache is empty, and the click never opens.
 */
function requestForNetwork(request, signal) {
  if (request.mode === "navigate") {
    return new Request(request.url, {
      method: "GET",
      headers: new Headers(request.headers),
      mode: "same-origin",
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      signal,
    })
  }
  return new Request(request, { signal })
}

function fetchWithTimeout(request, timeoutMs = NETWORK_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  let next = request
  try {
    next = requestForNetwork(request, controller.signal)
  } catch {
    next = request
  }
  return fetch(next).finally(() => clearTimeout(timer))
}

/**
 * Saved screens open from this device, online or offline.
 * A new page is downloaded only when that screen was never saved, or a published interface change replaced it.
 * Never substitute a sibling QS route for a missing path.
 */
function cachedDocumentPath(response) {
  try {
    const header = response?.headers?.get("x-rodcroft-path")
    if (header) return header.split("?")[0]
    if (response?.url) return new URL(response.url).pathname
  } catch {
    /* ignore */
  }
  return ""
}

/** Closest saved parent, so an uncached day still opens its section instead of a dead page. */
async function longestCachedAncestor(pathKey) {
  const pathname = String(pathKey || "").split("?")[0]
  const parts = pathname.split("/").filter(Boolean)
  if (parts[0] !== "project" || parts.length < 3) return ""
  for (let length = parts.length - 1; length >= 2; length -= 1) {
    const candidate = `/${parts.slice(0, length).join("/")}`
    const hit = await matchCachedPage(candidate)
    if (hit) return candidate
  }
  return ""
}

async function offlineDocument(pathKey) {
  const cached = await matchCachedPage(pathKey)
  if (cached) return cached
  const ancestor = await longestCachedAncestor(pathKey)
  if (ancestor) {
    return Response.redirect(new URL(ancestor, self.location.origin).href, 302)
  }
  const shell = await matchOfflineShellFallback(pathKey)
  if (!shell) return offlineShellDocument()
  const requested = pathKey.split("?")[0]
  const shellPath = cachedDocumentPath(shell)
  if (shellPath && shellPath !== requested) {
    return Response.redirect(new URL(shellPath, self.location.origin).href, 302)
  }
  return shell
}

async function savedDocument(request) {
  const url = new URL(request.url)
  if (isRodcroftHost(url.hostname) && (url.pathname === "/" || url.pathname === "")) {
    const home = homePath()
    if (await matchCachedPage(home)) {
      return Response.redirect(new URL(home, url.origin).href, 302)
    }
  }
  return offlineDocument(url.pathname)
}

async function handleNavigationRequest({ request, event }) {
  const url = new URL(request.url)
  if (
    isFortressCeoHost(url.hostname) &&
    (url.pathname === RODCROFT_PROJECT_PATH || url.pathname.startsWith(`${RODCROFT_PROJECT_PATH}/`))
  ) {
    return Response.redirect(new URL("/", url.origin).href, 302)
  }
  const pathKey = url.pathname
  event?.preloadResponse?.catch(() => {})

  const cached = await matchCachedPage(pathKey)
  const fortressLanding = isFortressCeoHost(url.hostname)

  // No connection: the saved screen opens at once, with the last figures.
  if (isDeviceOffline()) {
    if (cached) return cached
    return savedDocument(request)
  }

  // Fortress landing must open the latest publish. Rodcroft keeps the saved screen.
  if (!fortressLanding && cached && !needsPublishedRefresh(cached)) return cached

  const store = (response) => {
    event?.waitUntil?.(putPageCache(pathKey, new URL(pathKey, url.origin).href, response.clone()))
  }

  try {
    const response = await fetchWithTimeout(request, cached ? 12000 : NETWORK_TIMEOUT_MS)
    if (response?.ok) {
      networkReachable = true
      store(response)
      // A screen opened directly still needs its in-app copy for going back offline.
      if (request.mode === "navigate" && usesFullRsc(url)) {
        event?.waitUntil?.(ensureFullRsc(url.pathname))
      }
      return response
    }
  } catch {
    networkReachable = false
  }

  if (cached) return cached
  if (isDeviceOffline() || !networkReachable) return savedDocument(request)
  return new Response("This page did not open. Check the connection and try again.", {
    status: 504,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  })
}

/**
 * Soft navigations use the saved screen. A new payload is downloaded only when that
 * screen was never saved, or a published interface change replaced it.
 * Online never returns an empty 503 (that blanks Next soft nav).
 */
async function matchRsc(cache, request) {
  return (
    (await cache.match(request, { ignoreSearch: false, ignoreVary: true })) ||
    (await cache.match(request, { ignoreSearch: true, ignoreVary: true }))
  )
}

async function putRsc(cache, request, response) {
  if (!response?.ok) return
  try {
    const url = new URL(request.url)
    const stored = await responseSafeToStore(response, url.pathname + url.search, livePublishedBuild)
    await cache.put(request, stored.clone())
    await cache.put(url.pathname, stored)
  } catch {
    /* no-store or quota — page HTML cache still opens the screen */
  }
}

function isRouterPrefetch(request) {
  return (
    request.headers.get("Next-Router-Prefetch") === "1" ||
    request.headers.get("Purpose") === "prefetch" ||
    request.headers.get("Sec-Purpose") === "prefetch"
  )
}

/** Soft navigation failed. Ask the open window to load the saved HTML for that screen. */
async function openCachedDocumentFromClient(request) {
  let path = ""
  try {
    const url = documentUrlFromRequest(request)
    path = `${url.pathname}${url.search}`
  } catch {
    return
  }
  if (!path.startsWith("/project/") && path !== "/" && !path.startsWith("/~offline")) return
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  await Promise.all(
    windows.map((client) => {
      try {
        return client.postMessage({ type: "rodcroft-open-cached-page", path })
      } catch {
        return null
      }
    })
  )
}

/**
 * Cloudflare builds: one complete payload per screen.
 * Partial payloads (loading shells, or ones that leave out layouts from another
 * starting page) blank the screen or force a reload when reused.
 */
const FULL_RSC_BUILDS = typeof self.__RODCROFT_BUILD_ID === "string"
const FULL_RSC_HEADER = "x-rodcroft-full-rsc"
const fullRscInFlight = new Map()

function usesFullRsc(url) {
  return FULL_RSC_BUILDS && url.pathname.startsWith("/project/")
}

function fullRscKey(pathname) {
  return new URL(pathname, self.location.origin).href
}

async function matchFullRsc(cache, pathname) {
  const hit = await cache.match(fullRscKey(pathname), { ignoreVary: true })
  return hit?.headers.get(FULL_RSC_HEADER) === "1" ? hit : null
}

async function downloadFullRsc(cache, pathname, timeoutMs) {
  const key = fullRscKey(pathname)
  const response = await fetchWithTimeout(
    new Request(`${key}?_rsc`, {
      credentials: "same-origin",
      headers: { Accept: "text/x-component", RSC: "1" },
    }),
    timeoutMs
  )
  const type = response.headers.get("content-type") || ""
  // Redirects and errors keep the router's normal handling.
  if (
    !response.ok ||
    response.redirected ||
    !type.startsWith("text/x-component") ||
    response.headers.has("x-vinext-rsc-redirect")
  ) {
    return null
  }
  networkReachable = true
  const stored = await responseSafeToStore(response, pathname, livePublishedBuild)
  stored.headers.set(FULL_RSC_HEADER, "1")
  stored.headers.delete("content-encoding")
  stored.headers.delete("content-length")
  await cache.put(key, stored.clone()).catch(() => {})
  return stored
}

function fetchFullRsc(cache, pathname, timeoutMs) {
  let pending = fullRscInFlight.get(pathname)
  if (!pending) {
    pending = downloadFullRsc(cache, pathname, timeoutMs).finally(() => {
      fullRscInFlight.delete(pathname)
    })
    fullRscInFlight.set(pathname, pending)
  }
  return pending.then((response) => response?.clone() ?? null)
}

async function saveFullRscAssets(response) {
  try {
    await saveStaticAssets(await response.text(), /(\/_next\/static\/[\w\-./]+\.(?:js|css))/g)
  } catch {
    /* the next online open fills anything still missing */
  }
}

async function ensureFullRsc(pathname) {
  try {
    const cache = await caches.open(RSC_CACHE)
    const cached = await matchFullRsc(cache, pathname)
    if (cached && !needsPublishedRefresh(cached)) return
    const response = await fetchFullRsc(cache, pathname, NETWORK_TIMEOUT_MS)
    if (response) await saveFullRscAssets(response)
  } catch {
    /* saved HTML still opens the screen */
  }
}

async function handleFullRscRequest({ request, event }, url) {
  const offline = isDeviceOffline()
  // Full prefetches carry the source page's router state; real navigations do not.
  const prefetch = isRouterPrefetch(request) || request.headers.has("next-router-state-tree")
  const cache = await caches.open(RSC_CACHE)
  const cached = await matchFullRsc(cache, url.pathname)
  const renderMode = request.headers.get("x-vinext-rsc-render-mode")

  // Loading-shell prefetches only paint an empty screen before the real one.
  if (renderMode && renderMode !== "navigation") {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }

  if (cached && (offline || !needsPublishedRefresh(cached))) return cached

  if (!offline) {
    try {
      const timeout = prefetch ? 8000 : cached ? 12000 : NETWORK_TIMEOUT_MS
      const response = await fetchFullRsc(cache, url.pathname, timeout)
      if (response) {
        event?.waitUntil?.(
          Promise.all([saveFullRscAssets(response.clone()), cacheDocumentHtml(request)])
        )
        return response
      }
      if (!prefetch) return await fetchWithTimeout(request)
    } catch {
      if (!prefetch) networkReachable = false
    }
  }

  if (cached) return cached
  if (prefetch) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }
  // The router answers a failed payload with one reload, which opens the saved HTML.
  return new Response("", { status: 504, headers: { "Cache-Control": "no-store" } })
}

async function handleRscRequest({ request, event }) {
  const url = new URL(request.url)
  if (request.method === "GET" && usesFullRsc(url)) {
    return handleFullRscRequest({ request, event }, url)
  }
  const offline = isDeviceOffline()
  const cache = await caches.open(RSC_CACHE)
  const cached = await matchRsc(cache, request)
  const refresh = needsPublishedRefresh(cached)

  if (isRouterPrefetch(request)) {
    if (cached && !refresh) return cached
    try {
      const response = await fetchWithTimeout(request, 8000)
      if (response?.ok) {
        networkReachable = true
        event?.waitUntil?.(Promise.all([putRsc(cache, request, response.clone()), cacheDocumentHtml(request)]))
        return response
      }
    } catch {
      /* a prefetch must not block the open screen */
    }
    if (cached) return cached
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }

  if (offline) {
    if (cached) return cached
    return savedRscOrDocument(request, event)
  }

  if (cached && !refresh) return cached

  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS)
    if (response) {
      if (response.ok) {
        networkReachable = true
        event?.waitUntil?.(Promise.all([putRsc(cache, request, response.clone()), cacheDocumentHtml(request)]))
      }
      return response
    }
  } catch {
    networkReachable = false
  }

  if (cached) return cached
  return savedRscOrDocument(request, event)
}

/** An empty 204 is a successful payload and Next erases the open page. */
function savedRscOrDocument(request, event) {
  if (isRouterPrefetch(request)) {
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }
  // The soft request failed. Open the saved HTML for that same screen.
  event?.waitUntil?.(openCachedDocumentFromClient(request))
  return new Response("", { status: 504, headers: { "Cache-Control": "no-store" } })
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    {
      matcher: ({ request, url }) => request.method === "GET" && url.pathname === "/api/app-build",
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ request, url }) => {
        if (request.method !== "GET") return false
        if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/")) return false
        if (request.mode === "navigate") return true
        const accept = request.headers.get("accept") || ""
        return accept.includes("text/html")
      },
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
        url.pathname.startsWith("/pdfjs/") ||
        url.pathname === "/favicon.svg" ||
        (request.destination === "script" && url.pathname.startsWith("/_next/")),
      handler: new CacheFirst({
        cacheName: STATIC_CACHE,
        // Hashed files never vary; a Vary: Origin header must not hide a saved copy.
        matchOptions: { ignoreVary: true },
        plugins: [
          new ExpirationPlugin({
            maxEntries: 4000,
            maxAgeSeconds: 366 * 24 * 60 * 60,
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

self.addEventListener("message", (event) => {
  const type = event.data?.type
  if (type === "rodcroft-interface-published") {
    const id = String(event.data.id || "").trim()
    if (id && id !== "local") livePublishedBuild = id
    return
  }
  if (type === "rodcroft-capabilities") {
    event.source?.postMessage({
      type: "rodcroft-capabilities-result",
      inAppNavigation: FULL_RSC_BUILDS,
    })
    event.waitUntil(saveBuildAssets())
    return
  }
  if (type !== "rodcroft-probe") return
  event.waitUntil(
    (async () => {
      let ok = false
      try {
        const response = await fetchWithTimeout(
          new Request(`${self.location.origin}/manifest.webmanifest?probe=${Date.now()}`, {
            cache: "no-store",
            credentials: "same-origin",
          }),
          4000
        )
        ok = Boolean(response?.ok)
      } catch {
        ok = false
      }
      networkReachable = ok
      try {
        event.source?.postMessage({ type: "rodcroft-probe-result", ok })
      } catch {
        /* the page may already be closing */
      }
    })()
  )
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

/** Which app a hostname is allowed to show. The other app is a different domain. */

export const RODCROFT_PROJECT_PATH = "/project/p-1789313935790"
/** Rodcroft's own Netlify site. It is not hosted on Vercel. */
export const RODCROFT_ORIGIN = "https://rodcroft-zw.netlify.app"
export const RODCROFT_SITE_PATH = "/project/p-1789313935790"

export const FORTRESS_CEO_HOSTS = new Set([
  "fortresszw.netlify.app",
  "www.fortresszw.netlify.app",
  "fortress-zw.vercel.app",
  "www.fortress-zw.vercel.app",
  "fortress-zw.com",
  "www.fortress-zw.com",
  "fortress-zw.co.zw",
  "www.fortress-zw.co.zw",
])

/** Opening this host shows the Rodcroft site, not the Fortress company list. */
export const RODCROFT_HOSTS = new Set([
  "rodcroft-zw.netlify.app",
  "www.rodcroft-zw.netlify.app",
])

export function hostnameOf(host = "") {
  return String(host || "")
    .toLowerCase()
    .split(":")[0]
    .trim()
}

export function isFortressCeoHost(host = "") {
  return FORTRESS_CEO_HOSTS.has(hostnameOf(host))
}

export function isRodcroftHost(host = "") {
  return RODCROFT_HOSTS.has(hostnameOf(host))
}

/** Localhost and the Cloudflare Worker can open Rodcroft project pages. */
export function isRodcroftShellHost(host = "") {
  const name = hostnameOf(host)
  return (
    isRodcroftHost(name) ||
    name === "localhost" ||
    name === "127.0.0.1" ||
    name === "rodcroft.localhost"
  )
}

export function isRodcroftProjectPath(pathname = "") {
  const path = String(pathname || "")
  return path === "/project" || path.startsWith("/project/")
}

/** Home for the domain that is open. Never the other product. */
export function appHomeForHost(host = "") {
  if (isRodcroftHost(host)) return RODCROFT_PROJECT_PATH
  return "/"
}

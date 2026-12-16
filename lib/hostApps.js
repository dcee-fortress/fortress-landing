/** Which app a hostname is allowed to show. The other app is a different domain. */

export const RODCROFT_PROJECT_PATH = "/project/p-1789313935790"
/** Rodcroft opens on the published Fortress Netlify site, at #/site/rodcroft. */
export const RODCROFT_ORIGIN = "https://fortresszw.netlify.app"
export const RODCROFT_SITE_PATH = "/#/site/rodcroft"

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

/** Rodcroft is a page on the Netlify site, not its own Vercel host. */
export const RODCROFT_HOSTS = new Set()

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

/** Home for the domain that is open. Never the other product. */
export function appHomeForHost(host = "") {
  if (isRodcroftHost(host)) return RODCROFT_PROJECT_PATH
  return "/"
}

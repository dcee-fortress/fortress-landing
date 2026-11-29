/** Online / offline helpers for Fortress (web, Electron, Capacitor). */

export const readOnline = () => {
  // Node and some SSR runtimes define `navigator` without `onLine`.
  // Treat that as online so the first paint matches a connected browser.
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') return true
  return navigator.onLine
}

/** True on 2G/3G / save-data — prefer local-first paths and short network budgets. */
export const connectionIsSlow = () => {
  if (typeof navigator === 'undefined') return false
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  if (!connection) return false
  return Boolean(
    connection.saveData ||
      connection.effectiveType === 'slow-2g' ||
      connection.effectiveType === '2g' ||
      connection.effectiveType === '3g'
  )
}

/** Prefer cache-first navigation when offline, slow, or installed as a PWA. */
export const preferCacheFirstNavigation = () => {
  if (!readOnline()) return true
  if (connectionIsSlow()) return true
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) return true
    if (window.matchMedia('(display-mode: minimal-ui)').matches) return true
    if (window.navigator.standalone === true) return true
  } catch {
    /* ignore */
  }
  return false
}

export const offlineActionMessage = (action = 'do that') =>
  `Connect to the internet to ${action}. Already saved projects, drawings, photos, and quotes on this device still open offline.`

export const NETWORK_ACTIONS = {
  post: 'upload a new post or testimonial',
  drawing: 'upload a new drawing',
  photo: 'upload a new photo',
  chat: 'send a message to Fortress chat AI',
  buy: 'buy a system or pay with EcoCash',
  shop: 'add or sync a shop item',
  pay: 'complete EcoCash payment',
  vision: 'run Gemini / AI on a drawing',
  whatsapp: 'send a WhatsApp order',
  updates: 'download app updates',
  live: 'see or share live uploads from other Fortress users',
}

/** Returns true when offline (caller should block the online-only action). */
export const blockIfOffline = (action) => {
  if (readOnline()) return false
  return offlineActionMessage(action)
}

/**
 * Apply a waiting service-worker update only while online.
 * Offline installs keep the last cached app — no silent update until data is on.
 */
export const applyPendingUpdateWhenOnline = (updateSW) => {
  if (typeof updateSW !== 'function') return
  if (!readOnline()) return
  try {
    updateSW(true)
  } catch {
    /* ignore */
  }
}

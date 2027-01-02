/** Online / offline helpers for Fortress (web, Electron, Capacitor). */

export const readOnline = () => {
  // Node and some SSR runtimes define `navigator` without `onLine`.
  // Treat that as online so the first paint matches a connected browser.
  if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') return true
  return navigator.onLine
}

/** A fetch failed even though the phone still says it is "online". */
let networkUnusable = false

export const markNetworkUnusable = () => {
  networkUnusable = true
}

export const markNetworkUsable = () => {
  networkUnusable = false
}

/** Open the saved screen when there is no working connection. */
export const shouldUseSavedPages = () => !readOnline() || networkUnusable

/** The controlling service worker can open saved screens without reloading the app. */
let savedPagesOpenInApp = false

export const setSavedPagesOpenInApp = (supported) => {
  savedPagesOpenInApp = Boolean(supported)
}

/** Only reload the whole document when no saved screen can open inside the app. */
export const needsHardOfflineNavigation = () => shouldUseSavedPages() && !savedPagesOpenInApp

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
  `Connect to the internet to ${action}. Saved projects, drawings, and quotes still work offline.`

export const NETWORK_ACTIONS = {
  post: 'upload a new post or testimonial',
  drawing: 'sync a drawing to the live feed',
  photo: 'upload a new photo',
  chat: 'reach cloud Fortress chat AI (local answers still work)',
  buy: 'buy a system or pay with EcoCash',
  shop: 'add or sync a shop item',
  pay: 'complete EcoCash payment',
  vision: 'reach Fortress cloud reading (on-device reading still runs on this device)',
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

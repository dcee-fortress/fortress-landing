const RECOVERY_KEY = "rodcroft-error-recovery-at"
const RECOVERY_WINDOW_MS = 30000

/** Allow one automatic recovery. A repeating error stays on screen instead of reloading forever. */
export function claimErrorRecovery() {
  try {
    const now = Date.now()
    const last = Number(window.sessionStorage.getItem(RECOVERY_KEY) || 0)
    if (now - last < RECOVERY_WINDOW_MS) return false
    window.sessionStorage.setItem(RECOVERY_KEY, String(now))
    return true
  } catch {
    return false
  }
}

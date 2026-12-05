/** Timed Google fetch with one retry for Gemini Files / generateContent. */

export const GOOGLE_FETCH_TIMEOUT_MS = 30_000

export function isGoogleUnreachableError(error) {
  const message = String(error?.message || error || "")
  const cause = error?.cause
  const code = String(cause?.code || error?.code || "")
  return (
    /google unreachable/i.test(message) ||
    /fetch failed/i.test(message) ||
    /ConnectTimeoutError|UND_ERR_CONNECT_TIMEOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|CERT_|network/i.test(
      `${message} ${code} ${String(cause || "")}`,
    )
  )
}

export async function fetchGoogle(url, init = {}, { timeoutMs = GOOGLE_FETCH_TIMEOUT_MS, retries = 1 } = {}) {
  let lastError = null
  const attempts = Math.max(1, retries + 1)

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController()
    const onOuterAbort = () => controller.abort()
    if (init.signal) {
      if (init.signal.aborted) {
        const err = new Error("Aborted")
        err.name = "AbortError"
        throw err
      }
      init.signal.addEventListener("abort", onOuterAbort, { once: true })
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    try {
      const { signal: _ignored, ...rest } = init
      const response = await fetch(url, {
        ...rest,
        signal: controller.signal,
      })
      clearTimeout(timer)
      init.signal?.removeEventListener?.("abort", onOuterAbort)
      return response
    } catch (error) {
      clearTimeout(timer)
      init.signal?.removeEventListener?.("abort", onOuterAbort)
      if (init.signal?.aborted) throw error
      if (timedOut) {
        const timeout = new Error("Drawing read timed out")
        timeout.code = "GEMINI_TIMEOUT"
        timeout.status = 504
        throw timeout
      }
      lastError = error
      if (attempt >= attempts - 1) break
      await new Promise((resolve) => setTimeout(resolve, 400))
    }
  }

  const unreachable = new Error("Google unreachable")
  unreachable.code = "GOOGLE_UNREACHABLE"
  unreachable.cause = lastError
  throw unreachable
}

import { useEffect, useState } from "react"

/** After the first client effect anywhere, later mounts unlock immediately. */
let clientHydrated = false

/** True only after the client has hydrated — safe gate for DB-backed client UI. */
export function useHasHydrated() {
  const [hasHydrated, setHasHydrated] = useState(clientHydrated)

  useEffect(() => {
    clientHydrated = true
    setHasHydrated(true)
  }, [])

  return hasHydrated
}

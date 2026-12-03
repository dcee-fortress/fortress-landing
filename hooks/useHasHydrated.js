import { useEffect, useState } from "react"

/** True only after this component has hydrated — the first paint matches the server. */
export function useHasHydrated() {
  const [hasHydrated, setHasHydrated] = useState(false)

  useEffect(() => {
    setHasHydrated(true)
  }, [])

  return hasHydrated
}

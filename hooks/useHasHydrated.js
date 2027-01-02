import { useSyncExternalStore } from "react"

const subscribe = () => () => {}
const clientSnapshot = () => true
const serverSnapshot = () => false

/**
 * False on the server and while hydrating server HTML, so the first paint matches.
 * Pages opened by in-app navigation have no server HTML and are ready on their first render.
 */
export function useHasHydrated() {
  return useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot)
}

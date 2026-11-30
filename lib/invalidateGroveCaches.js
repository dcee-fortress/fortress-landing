import { invalidateMaterialScheduleCaches } from "@/lib/materialSchedule"
import { invalidateProjectDataCache } from "@/lib/projectData"
import { invalidateProjectsRegistryCache } from "@/lib/projectRegistry"

export function invalidateGroveCaches() {
  invalidateProjectsRegistryCache()
  invalidateProjectDataCache()
  invalidateMaterialScheduleCaches()
  // Fuel / material schedule module caches — keep site report rollups live after sync.
  void import("@/lib/goodsReceived")
    .then((mod) => {
      if (typeof mod.invalidateGoodsReceivedCache === "function") {
        mod.invalidateGoodsReceivedCache()
      }
    })
    .catch(() => {})
}

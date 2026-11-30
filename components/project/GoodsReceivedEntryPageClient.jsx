"use client"

import { useEffect, useState } from "react"
import { notFound } from "next/navigation"
import GoodsReceivedEntryView from "@/components/project/GoodsReceivedEntryView"
import PageLoadingShell from "@/components/project/PageLoadingShell"
import RestrictedAreaGate from "@/components/project/RestrictedAreaGate"
import { useHydratedProjectRoute } from "@/hooks/useHydratedProjectRoute"
import {
  ensureGoodsReceivedAutoDailyFiles,
  getGoodsReceivedDailyFile,
} from "@/lib/goodsReceived"
import {
  FINANCE_ENTRY_REMEMBER_KEY,
  isFinanceEntryRemembered,
  unlockFinanceEntry,
  validateFinanceEntryCredentials,
} from "@/lib/financeEntryAuth"

export default function GoodsReceivedEntryPageClient({ projectId, dayId }) {
  const [ensured, setEnsured] = useState(false)
  const { isReady, syncReady, project, item: file } = useHydratedProjectRoute(
    projectId,
    () => getGoodsReceivedDailyFile(projectId, dayId)
  )

  useEffect(() => {
    if (!isReady || !projectId) return undefined
    let cancelled = false
    void ensureGoodsReceivedAutoDailyFiles(projectId)
      .catch(() => false)
      .finally(() => {
        if (!cancelled) setEnsured(true)
      })
    return () => {
      cancelled = true
    }
  }, [isReady, projectId, dayId])

  if (!isReady || (!file && !ensured && !syncReady)) {
    return <PageLoadingShell />
  }

  const resolved = file || getGoodsReceivedDailyFile(projectId, dayId)
  if (syncReady && ensured && !resolved) {
    notFound()
  }

  if (!resolved) {
    return <PageLoadingShell />
  }

  return (
    <RestrictedAreaGate
      title="Fuel consumed entry"
      description="Enter the finance username and password to open this entry form. Without saving, you will be asked again next time."
      validateCredentials={validateFinanceEntryCredentials}
      unlock={unlockFinanceEntry}
      isRemembered={isFinanceEntryRemembered}
      rememberKey={FINANCE_ENTRY_REMEMBER_KEY}
    >
      <div className="app-page-frame text-zinc-900">
        <div className="app-content-shell">
          <GoodsReceivedEntryView
            projectId={projectId}
            projectName={project?.name || ""}
            dayId={dayId}
          />
        </div>
      </div>
    </RestrictedAreaGate>
  )
}

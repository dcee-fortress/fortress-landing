"use client"

import { useEffect, useRef, useState } from "react"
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
  const lastResolvedRef = useRef(null)
  const { isReady, syncReady, project } = useHydratedProjectRoute(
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

  // Resolve from local store — do not wait on Postgres for the shell.
  const resolved =
    isReady && projectId && dayId
      ? getGoodsReceivedDailyFile(projectId, dayId)
      : null

  if (resolved) lastResolvedRef.current = resolved
  const shown = resolved || lastResolvedRef.current

  if (!isReady && !shown) {
    return <PageLoadingShell />
  }

  if (syncReady && ensured && !shown) {
    notFound()
  }

  if (!shown) {
    // Brief wait while auto day files are written — stable shell, no remount key.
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

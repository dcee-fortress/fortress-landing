import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import DrawingChatBar from './DrawingChatBar'
import DrawingExplainPane from './DrawingExplainPane'
import EditableMaterialTable from './EditableMaterialTable'
import BoqSummary from './BoqSummary'
import {
  answerDrawingQuestion,
  buildDrawingExplanation,
  createEmptyDrawingSession,
  deriveSessionViews,
  formatCostSummary,
  formatLengthsSummary,
  formatTotalsSummary,
  lengthMeasureLabel,
  dimensionRowsFor,
  formatWeightProductsSummary,
  formatWeightScheduleSummary,
  getNextPhase,
  isNextCommand,
  linesFromSchedule,
  pricingPatchFromUnitPrices,
  userPricePatch,
  sessionPercentsFor,
  savedQuoteSession,
  rememberQtyFormula,
  applyAccountCorrection,
  syncScheduleFromLines,
  nextTemplateStage,
  usesStackedTemplates,
  usesWeightPath,
} from './drawingSession'
import FormulaAuditPopup from './FormulaAuditPopup'
import PriceInput from './PriceInput'
import { PRICE_BASIS, formatMoney, roundMoney } from '@/lib/averagePrice'
import { popupProofFor } from './takeoffProofModel'
import { StageProof, TakeoffProof, TakeoffStatus } from './TakeoffProof'
import { lengthAuditFor, priceAuditFor, weightAuditFor } from './templateAudit'
import { keepDrawingFile, loadDrawingFile } from './drawingFiles'
import { looksLikeUserQuestion } from './fabBrain'
import { safeEvalFormula } from './gateSession'
import { readOnline } from './offline'
import { drawingLimitWarning, extractIfSketch, extractSteelSchedule, memberTakeoffFromExtraction, mergeScheduleWithExtraction } from './steelVision'
import SketchTakeoff from './SketchTakeoff'
import { isCurrentSketch, sketchExtraction, sketchUnitWeight } from '@/lib/vision/sketchTakeoff'
import { exportQuotePdf, openStoredQuotePdf, quotePdfDataUrl } from './quotePdf'
import { DRAWING_READER_VERSION } from '@/lib/vision/memberTakeoff'
import { isOutdatedRcRead } from '@/lib/vision/rcCropMerge'
import { buildRcColumnSchedule } from './rcColumnFormula'

const makeMsg = (role, text) => ({
  id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  role,
  text,
  at: Date.now(),
})

const isPdfDrawing = (project = {}) => {
  const kind = String(project.drawingKind || '').toLowerCase()
  if (kind.includes('pdf')) return true
  const src = String(project.drawing || '')
  return src.startsWith('data:application/pdf') || /\.pdf($|\?)/i.test(project.drawingName || '')
}

/** Rebuild a File for re-extract when React state only holds a light PDF stub + blob URL. */
const resolveDrawingFile = async (project, cachedFile = null) => {
  if (cachedFile instanceof File && cachedFile.size > 0) return cachedFile
  const preview = project?.drawingPreviewUrl
  if (preview && String(preview).startsWith('blob:')) {
    try {
      const blob = await fetch(preview).then((r) => r.blob())
      return new File([blob], project.drawingName || 'drawing.pdf', {
        type: blob.type || 'application/pdf',
      })
    } catch {
      /* A saved blob URL expires when the page reloads. */
    }
  }
  return loadDrawingFile(project?.drawingFingerprint, project?.drawingName || '')
}

export default function DrawingChatSession({
  project,
  pricing,
  accountId = '',
  online,
  onUpdateProject,
  onApplyExtraction,
  onPersistPricing,
  onSaveQuote,
  onNeedOnline,
  onOpenDrawing,
  onGuardUpload,
  onConsumeFreeUpload,
  jobTypeLabel,
}) {
  const fileRef = useRef(null)
  const lastDrawingFileRef = useRef(null)
  const drawingFilesRef = useRef([])
  const extractAbortRef = useRef(null)
  const [readLabel, setReadLabel] = useState('Trying Fortress...')
  const [uploadWaitUntil, setUploadWaitUntil] = useState(0)
  const [uploadWaitSec, setUploadWaitSec] = useState(0)
  const [showGeminiHelp, setShowGeminiHelp] = useState(false)
  const [audit, setAudit] = useState(null)
  const [proofCrop, setProofCrop] = useState('')
  const [sketchPage, setSketchPage] = useState('')
  const [session, setSession] = useState(() => {
    const withPercents = sessionPercentsFor(project, pricing)
    // A saved quote opens on the priced BOQ, which is the last page.
    if (project?.quoteSaved && project?.jobType) {
      const lines = linesFromSchedule(project.schedule || [], project.jobType, project.gate)
      return {
        ...savedQuoteSession(project, pricing),
        phase: 'boq',
        lines,
        messages: [
          makeMsg(
            'assistant',
            'Saved quotation. This page is the bill of quantities with materials and prices. Open it again from Projects on the home page.',
          ),
        ],
      }
    }
    // Resume an already-read drawing (e.g. opened from recent projects).
    if (project?.drawing && project?.jobType) {
      const saved = project.drawingSession || {}
      const rcSchedule =
        project.jobType === 'rc_columns' && project.extractionJson
          ? buildRcColumnSchedule(project.extractionJson).schedule
          : project.schedule || []
      const lines =
        project.jobType === 'rc_columns'
          ? linesFromSchedule(rcSchedule, project.jobType, project.gate)
          : saved.lines?.length
            ? saved.lines
            : linesFromSchedule(project.schedule || [], project.jobType, project.gate)
      return {
        ...withPercents,
        ...saved,
        phase: saved.phase || (usesStackedTemplates(project) ? 'length_audit' : 'explain'),
        lines,
        messages: saved.messages?.length
          ? saved.messages
          : usesStackedTemplates(project)
            ? []
            : [
                makeMsg(
                  'assistant',
                  buildDrawingExplanation(project) +
                    '\n\nType next to continue the take-off, or send a correction.',
                ),
              ],
      }
    }
    return withPercents
  })
  const views = useMemo(
    () => deriveSessionViews(session, project, pricing, accountId),
    [session, project, pricing, accountId],
  )

  useEffect(() => {
    if (!project?.drawing || !accountId) return undefined
    const timer = setTimeout(() => {
      const derived = deriveSessionViews(session, project, pricing, accountId)
      onUpdateProject?.({
        accountId,
        drawingSession: {
          lengthOverrides: session.lengthOverrides || {},
          totalOverrides: session.totalOverrides || {},
          formulaOverrides: session.formulaOverrides || {},
          dimensionEdits: session.dimensionEdits || {},
          weightOverrides: session.weightOverrides || {},
          unitPrices: session.unitPrices || {},
          userPrices: session.userPrices || {},
          materialNames: session.materialNames || {},
          corrected: session.corrected || {},
          extraRows: session.extraRows || [],
          messages: session.messages || [],
          phase: session.phase,
          lines: derived.lines,
        },
        schedule: syncScheduleFromLines(project.schedule || [], derived.lines, project.jobType),
      })
    }, 0)
    return () => clearTimeout(timer)
    // Save this account's drawing corrections and conversation as soon as they change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    accountId,
    project?.id,
    project?.drawing,
    session.phase,
    session.lengthOverrides,
    session.totalOverrides,
    session.formulaOverrides,
    session.dimensionEdits,
    session.weightOverrides,
    session.unitPrices,
    session.userPrices,
    session.materialNames,
    session.corrected,
    session.messages,
    session.extraRows,
  ])

  // Keep chat bar visible above soft keyboards on mobile.
  useEffect(() => {
    document.documentElement.style.setProperty('--drawing-chat-pad', '0px')
  }, [])

  useEffect(() => {
    if (!uploadWaitUntil) return undefined
    const tick = () => {
      const left = Math.ceil((uploadWaitUntil - Date.now()) / 1000)
      if (left <= 0) {
        setUploadWaitUntil(0)
        setUploadWaitSec(0)
        return
      }
      setUploadWaitSec(left)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [uploadWaitUntil])

  const patchSession = (patch) => setSession((prev) => ({ ...prev, ...patch }))

  const pushMessages = (...msgs) =>
    setSession((prev) => ({
      ...prev,
      messages: [...prev.messages, ...msgs],
    }))

  const refreshLinesFromProject = (proj, extra = {}) => {
    const lines = linesFromSchedule(proj.schedule || [], proj.jobType, proj.gate)
    setSession((prev) => ({
      ...prev,
      lines,
      lengthOverrides: {},
      dimensionEdits: {},
      ...(lines.some((line) => line.rcEngine) ? { formulaOverrides: {}, corrected: {} } : {}),
      ...(proj.memberTakeoff?.sketch ? { formulaOverrides: {}, corrected: {}, materialNames: {}, extraRows: [], locked: {} } : {}),
      totalOverrides: {},
      weightOverrides: {},
      ...extra,
    }))
    return lines
  }

  const readFileAsDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(new Error('Could not read file'))
      reader.readAsDataURL(file)
    })

  const readFileAsArrayBuffer = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(new Error('Could not read file'))
      reader.readAsArrayBuffer(file)
    })

  const arrayBufferToDataUrl = (buffer, mime = 'application/octet-stream') => {
    const bytes = new Uint8Array(buffer)
    const chunk = 0x8000
    let binary = ''
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return `data:${mime};base64,${btoa(binary)}`
  }

  const fingerprintBuffer = async (buffer, file) => {
    try {
      const hash = await crypto.subtle.digest('SHA-256', buffer)
      return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
    } catch {
      return `${file?.name || 'file'}-${file?.size || buffer?.byteLength || 0}-${file?.lastModified || Date.now()}`
    }
  }

  const yieldToUi = () =>
    new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => setTimeout(resolve, 0))
      } else {
        setTimeout(resolve, 0)
      }
    })

  const clearUploadedDrawing = ({ announce = true } = {}) => {
    try {
      extractAbortRef.current?.abort()
    } catch {
      /* ignore */
    }
    extractAbortRef.current = null
    lastDrawingFileRef.current = null
    drawingFilesRef.current = []
    onUpdateProject?.({
      drawing: '',
      drawingName: '',
      drawingFingerprint: '',
      drawingKind: '',
      drawingType: '',
      jobType: '',
      schedule: [],
      memberTakeoff: null,
      drawingScript: '',
      descriptionConfirmed: false,
      quotePdfHtml: '',
    })
    setSession((prev) => ({
      ...createEmptyDrawingSession(),
      labourPercent: prev.labourPercent,
      consumablesPercent: prev.consumablesPercent,
      transportPercent: prev.transportPercent,
      busy: false,
      error: '',
      messages: announce
        ? [makeMsg('assistant', 'Uploaded drawing removed. Reading stopped — choose another PDF or photo.')]
        : [],
    }))
    if (fileRef.current) fileRef.current.value = ''
  }

  const openGeminiKeyWalkthrough = () => {
    setShowGeminiHelp(true)
    try {
      window.open('https://aistudio.google.com/apikey', '_blank', 'noopener,noreferrer')
    } catch {
      /* popup blocked — steps still show in-panel */
    }
  }

  const runExtract = async (
    dataUrl,
    {
      corrections = '',
      drawingName = '',
      fingerprint = '',
      drawingFile = null,
      drawingFiles = null,
      previewUrl,
      signal,
    } = {},
  ) => {
    // Gemini whenever this device is online. Offline uploads wait for a connection.
    const preferLocal = !online || !readOnline()
    const files = drawingFiles?.length
      ? drawingFiles
      : drawingFile
        ? [drawingFile]
        : drawingFilesRef.current
    if (files?.length) drawingFilesRef.current = files
    setReadLabel(files?.length > 1 ? `Trying Fortress... (1 of ${files.length})` : 'Trying Fortress...')
    patchSession({ busy: true, error: '' })
    pushMessages(
      makeMsg(
        'assistant',
        preferLocal
          ? 'No connection to Fortress, check WiFi and upload again'
          : 'Trying Fortress...',
      ),
    )
    try {
      const extracted = await extractSteelSchedule(dataUrl, {
        corrections,
        drawingFiles: files?.length ? files : undefined,
        fingerprint,
        signal,
        onProgress: ({ index, total }) => {
          setReadLabel(total > 1 ? `Trying Fortress... (${index + 1} of ${total})` : 'Trying Fortress...')
        },
      })
      if (signal?.aborted) return null
      if (extracted?.source === 'warning') {
        if (extracted.rateLimited) {
          const seconds = Math.max(1, Number(extracted.retryAfterSec) || 60)
          setUploadWaitUntil(Date.now() + seconds * 1000)
          setUploadWaitSec(seconds)
        }
        pushMessages(makeMsg('assistant', extracted.warning))
        return null
      }
      if (extracted?.warning) {
        pushMessages(makeMsg('assistant', extracted.warning))
      }
      if (extracted?.needsApiKey) {
        pushMessages(
          makeMsg(
            'assistant',
            'Fortress cloud reading is not set up on the server. Upload the drawing again after it is configured.',
          ),
        )
      }
      const nextProject = onApplyExtraction?.(extracted, {
        dataUrl,
        drawingName,
        fingerprint,
        corrections,
        previewUrl,
        file: files?.[0] || null,
      })
      return nextProject
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        patchSession({ busy: false, error: '' })
        return null
      }
      const message = err?.message || 'Could not read the drawing.'
      patchSession({ error: message, busy: false })
      if (err?.needsApiKey || /not configured|GEMINI_API_KEY/i.test(message)) {
        openGeminiKeyWalkthrough()
        pushMessages(
          makeMsg(
            'assistant',
            `Drawing read failed because Fortress cloud reading is not configured. Follow the steps that opened, then try the upload again. Detail: ${message}`,
          ),
        )
      } else {
        pushMessages(makeMsg('assistant', `I could not finish reading the drawing: ${message}`))
      }
      return null
    } finally {
      patchSession({ busy: false })
    }
  }

  const sketch = project?.memberTakeoff?.sketch || null
  const sketchPending = isCurrentSketch(sketch) && !sketch.locked

  // Crop previews for a sketch uploaded as a PDF.
  useEffect(() => {
    if (!sketch || !isPdfDrawing(project)) return undefined
    let live = true
    ;(async () => {
      const file = await resolveDrawingFile(project, lastDrawingFileRef.current)
      if (!file) return
      const { pdfFirstPagesAsDataUrls } = await import('./pdfPageImages.js')
      const [page] = await pdfFirstPagesAsDataUrls(file, { maxPages: 1, scale: 2, maxEdge: 1600 })
      if (live && page) setSketchPage(page)
    })().catch(() => {})
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(sketch), project?.drawingFingerprint])

  // An image read before the sketch pipeline is checked once. Only a sketch result replaces it.
  useEffect(() => {
    if (project?.jobType !== 'structure' || project.quoteSaved || !String(project.drawing || '').startsWith('data:image/')) return undefined
    if (extractAbortRef.current || lastDrawingFileRef.current || isCurrentSketch(sketch) || Object.keys(session.corrected || {}).length) return undefined
    const saved = project.extractionJson
    const outdated = sketch || (saved && !saved.kind_checked && saved.source !== 'confirmed' && saved.source !== 'warning')
    if (!outdated) return undefined
    const checkedKey = `fortress-sketch-checked:${project.drawingFingerprint || project.id}`
    try {
      if (!sketch && window.localStorage.getItem(checkedKey)) return undefined
    } catch {
      /* Storage may be unavailable. */
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      extractAbortRef.current = controller
      patchSession({ busy: true })
      try {
        const extracted = await extractIfSketch(project.drawing, { signal: controller.signal })
        if (controller.signal.aborted) return
        if (!isCurrentSketch(extracted?.sketch)) {
          window.localStorage.setItem(checkedKey, '1')
          return
        }
        const next = onApplyExtraction?.(extracted, { dataUrl: project.drawing, drawingName: project.drawingName, fingerprint: project.drawingFingerprint })
        if (next) refreshLinesFromProject(next, { phase: 'length_audit', messages: [], formulaOverrides: {}, corrected: {}, materialNames: {}, extraRows: [], locked: {} })
      } catch {
        /* Keep the saved reading. */
      } finally {
        if (extractAbortRef.current === controller) extractAbortRef.current = null
        patchSession({ busy: false })
      }
    }, 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.drawingFingerprint])

  useEffect(() => {
    if (!project?.drawing || project.jobType !== 'structure') return undefined
    const rows = project.schedule || []
    if (!rows.length) return undefined
    const hasLinear = rows.some((row) => row.kind === 'linear' || row.unit === 'm' || Number(row.meters) > 0)
    const complete =
      hasLinear &&
      rows.every((row) => row.status) &&
      Number(project.extractionJson?.reader_version) === DRAWING_READER_VERSION &&
      Array.isArray(project.extractionJson?.steel_schedule) &&
      project.extractionJson.steel_schedule.length >= 4
    if (complete || project.memberTakeoff?.sketch) return undefined
    if (Object.keys(session.corrected || {}).length) return undefined
    let cancelled = false
    const timer = setTimeout(async () => {
      if (cancelled) return
      const drawingFile = isPdfDrawing(project)
        ? await resolveDrawingFile(project, lastDrawingFileRef.current)
        : null
      if (cancelled || !drawingFile) return
      lastDrawingFileRef.current = drawingFile
      await runExtract(project.drawing, {
        drawingName: project.drawingName,
        fingerprint: project.drawingFingerprint,
        drawingFile,
      })
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // Re-read an older incomplete steel take-off once when this drawing session opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.drawingFingerprint, project?.jobType])

  useEffect(() => {
    if (!project?.drawing || project.jobType !== 'rc_columns' || project.quoteSaved) return undefined
    if (!isOutdatedRcRead(project.extractionJson)) return undefined
    if (extractAbortRef.current || Object.keys(session.corrected || {}).length) return undefined
    let cancelled = false
    const timer = setTimeout(async () => {
      const drawingFile = await resolveDrawingFile(project, lastDrawingFileRef.current)
      if (cancelled) return
      if (!drawingFile) {
        pushMessages(makeMsg('assistant', 'This saved reading is incomplete. Upload the drawing again to restore the quantities.'))
        return
      }
      lastDrawingFileRef.current = drawingFile
      const controller = new AbortController()
      extractAbortRef.current = controller
      const nextProject = await runExtract(project.drawing, {
        drawingName: project.drawingName,
        fingerprint: project.drawingFingerprint,
        drawingFile,
        signal: controller.signal,
      })
      if (extractAbortRef.current === controller) extractAbortRef.current = null
      if (!nextProject || controller.signal.aborted) return
      refreshLinesFromProject(nextProject, { phase: 'length_audit', messages: [], formulaOverrides: {} })
    }, 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // Re-read once when an older RC reading lost the schedules its quantities come from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.drawingFingerprint, project?.jobType])

  const onFileChange = async (event) => {
    if (uploadWaitUntil > Date.now()) {
      event.target.value = ''
      const left = Math.max(1, Math.ceil((uploadWaitUntil - Date.now()) / 1000))
      pushMessages(
        makeMsg(
          'assistant',
          `You have reached 10 drawing uploads in one minute. Wait ${left} seconds, then you can upload again.`,
        ),
      )
      return
    }
    const picked = [...(event.target.files || [])]
    if (!picked.length) return
    const files = picked.slice(0, 8)
    const file = files[0]
    if (onGuardUpload?.() === false) {
      event.target.value = ''
      return
    }
    // Upload proceeds, then Fortress cloud vision reads the drawing.
    const consumed = onConsumeFreeUpload?.()
    if (consumed && consumed.ok === false) {
      event.target.value = ''
      return
    }
    try {
      extractAbortRef.current?.abort()
    } catch {
      /* ignore */
    }
    const controller = new AbortController()
    extractAbortRef.current = controller
    patchSession({ busy: true, error: '' })
    drawingFilesRef.current = files
    lastDrawingFileRef.current = file
    pushMessages(
      makeMsg(
        'user',
        files.length > 1 ? `Uploaded ${files.length} drawings: ${files.map((item) => item.name).join(', ')}` : `Uploaded ${file.name}`,
      ),
    )
    if (picked.length > 8) {
      pushMessages(makeMsg('assistant', 'Fortress reads 8 drawings at a time. The first 8 were taken.'))
    }
    try {
      const limit = files.map((item) => drawingLimitWarning(item)).find(Boolean)
      if (limit) {
        pushMessages(makeMsg('assistant', limit))
        patchSession({ busy: false })
        return
      }
      const kind = file.type.includes('pdf') || /\.pdf$/i.test(file.name) ? 'pdf' : 'image'
      // One buffer read → fingerprint + preview. Avoids double FileReader on large plans.
      const buffer = await readFileAsArrayBuffer(file)
      if (controller.signal.aborted) return
      await yieldToUi()
      const fingerprint = await fingerprintBuffer(buffer, file)
      if (controller.signal.aborted) return

      let dataUrl = ''
      let previewUrl = ''
      if (kind === 'pdf') {
        // Keep the File for Gemini chunk upload; only store a light stub in project state
        // so a 40 MB PDF does not freeze React by living as a base64 string.
        if (project.drawingPreviewUrl?.startsWith?.('blob:')) {
          try {
            URL.revokeObjectURL(project.drawingPreviewUrl)
          } catch {
            /* ignore */
          }
        }
        previewUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }))
        dataUrl = 'data:application/pdf;base64,'
        void keepDrawingFile(fingerprint, file)
        onUpdateProject?.({
          drawing: dataUrl,
          drawingPreviewUrl: previewUrl,
          drawingName: files.length > 1 ? files.map((item) => item.name).join(', ') : file.name,
          drawingFingerprint: fingerprint,
          drawingKind: kind,
          quotePdfHtml: '',
        })
      } else {
        const mime = file.type || 'image/jpeg'
        dataUrl = arrayBufferToDataUrl(buffer, mime)
        onUpdateProject?.({
          drawing: dataUrl,
          drawingPreviewUrl: '',
          drawingName: files.length > 1 ? files.map((item) => item.name).join(', ') : file.name,
          drawingFingerprint: fingerprint,
          drawingKind: kind,
          quotePdfHtml: '',
        })
      }

      await yieldToUi()
      const nextProject = await runExtract(dataUrl, {
        drawingName: files.length > 1 ? files.map((item) => item.name).join(', ') : file.name,
        fingerprint,
        drawingFiles: files,
        previewUrl,
        signal: controller.signal,
      })
      if (!nextProject || controller.signal.aborted) return
      if (usesStackedTemplates(nextProject)) {
        refreshLinesFromProject(nextProject, { phase: 'length_audit', messages: [] })
      } else {
        const explanation = buildDrawingExplanation(nextProject)
        refreshLinesFromProject(nextProject, { phase: 'explain' })
        pushMessages(
          makeMsg(
            'assistant',
            `Recognised as ${jobTypeLabel?.(nextProject.jobType, nextProject.drawingType) || nextProject.jobType}.\n\n${explanation}`,
          ),
        )
      }
    } catch (err) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return
      pushMessages(makeMsg('assistant', err?.message || 'Upload failed.'))
      patchSession({ busy: false })
    } finally {
      if (extractAbortRef.current === controller) extractAbortRef.current = null
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const syncProjectFromViews = (nextSession = session) => {
    const derived = deriveSessionViews(nextSession, project, pricing, accountId)
    // Prefer edited totals, then weight products, when writing back to the project schedule.
    const bakedLines = derived.lines.map((line) => {
      const total = derived.totals.find(
        (row) => row.lineIds?.includes(line.id) || row.material === line.material,
      )
      const wRow = derived.weightRows.find(
        (row) => row.lineIds?.includes(line.id) || row.id === line.material || row.material === line.material,
      )
      return {
        ...line,
        lengthM: wRow?.lengthM ?? total?.lengthM ?? line.lengthM,
        kgPerM: wRow?.kgPerM ?? line.kgPerM,
        weightKg: wRow?.totalKg ?? line.weightKg,
      }
    })
    const schedule2 = syncScheduleFromLines(project.schedule || [], bakedLines, derived.jobType)
    onUpdateProject?.({
      schedule: schedule2,
      labourPercent: String(nextSession.labourPercent ?? ''),
      consumablesPercent: String(nextSession.consumablesPercent ?? ''),
      marginPercent: String(nextSession.transportPercent ?? ''),
      transportPercent: String(nextSession.transportPercent ?? ''),
      quoteTotal: derived.boq.total,
      priceBasis: PRICE_BASIS,
      confirmNotes: project.confirmNotes || '',
      descriptionConfirmed: true,
    })
    derived.schedule = schedule2
    return derived
  }

  const applySketch = (next, keepWeights = false) => {
    const extractionJson = { ...sketchExtraction(next), reader_version: DRAWING_READER_VERSION }
    const memberTakeoff = memberTakeoffFromExtraction(extractionJson)
    const { schedule } = mergeScheduleWithExtraction(extractionJson, [], { replace: true })
    const updated = { ...project, extractionJson, memberTakeoff, schedule }
    onUpdateProject?.({ extractionJson, memberTakeoff, schedule, drawingScript: buildDrawingExplanation(updated) })
    refreshLinesFromProject(updated, { phase: 'length_audit', weightOverrides: keepWeights ? session.weightOverrides : {} })
  }
  const setSketchSize = (member, size) => {
    if (!sketchUnitWeight(member.sectionType, size).kgPerM) return false
    const match = (type, s) => type === member.sectionType && (s || null) === member.sectionSize
    applySketch({
      ...sketch,
      confirmedBy: 'user',
      sections: sketch.sections.map((s) => (match(s.type, s.size) ? { ...s, size } : s)),
      rows: sketch.rows.map((r) => (match(r.sectionType, r.sectionSize) ? { ...r, sectionSize: size } : r)),
    }, true)
    return true
  }

  const advancePhase = () => {
    if (sketchPending) {
      pushMessages(makeMsg('assistant', 'Confirm the sketch members first.'))
      return
    }
    if (!project.drawing && session.phase === 'upload') {
      pushMessages(makeMsg('assistant', 'Upload a drawing first, then type next.'))
      return
    }
    if (!project.jobType && session.phase !== 'upload') {
      pushMessages(makeMsg('assistant', 'I still need to recognise the drawing type.'))
      return
    }

    if (views.extractionErrors?.length) {
      pushMessages(makeMsg('assistant', 'This take-off is blocked by an extraction error. Check the proof crop and upload the drawing again.'))
      return
    }
    const jobType = project.jobType
    const from = session.phase
    const stacked = usesStackedTemplates(project)
    const to = stacked ? nextTemplateStage(from === 'explain' || from === 'upload' ? 'length_audit' : from) : getNextPhase(from, jobType)
    if (to === from) {
      pushMessages(makeMsg('assistant', 'You are already on the final BOQ. You can save or export PDF.'))
      return
    }

    // Persist length edits into lines before leaving edit phases
    let nextSession = { ...session, phase: to, locked: { ...(session.locked || {}), [from]: true } }
    if (from === 'edit_lengths' || from === 'edit_length_totals') {
      const derived = deriveSessionViews(session, project, pricing, accountId)
      nextSession = { ...nextSession, lines: derived.lines }
      syncProjectFromViews(nextSession)
    }
    if (from === 'edit_weights') {
      syncProjectFromViews(nextSession)
    }
    if (from === 'unit_prices' || stacked) {
      const derived = deriveSessionViews(session, project, pricing, accountId)
      const patch = pricingPatchFromUnitPrices(derived.priceRows)
      onPersistPricing?.({
        ...patch,
        labourPercent: String(session.labourPercent),
        consumablesPercent: String(session.consumablesPercent),
        transportPercent: String(session.transportPercent),
        marginPercent: String(session.transportPercent),
      })
      syncProjectFromViews(nextSession)
    }

    const msgs = []
    if (stacked) {
      /* The next template is the only thing shown. */
    } else if (to === 'materials_lengths') {
      const derived = deriveSessionViews(nextSession, project, pricing, accountId)
      msgs.push(
        makeMsg(
          'assistant',
          `Here is each material and its length from the drawing:\n\n${formatLengthsSummary(derived.lines)}`,
        ),
      )
    } else if (to === 'edit_lengths') {
      msgs.push(
        makeMsg(
          'assistant',
          'Edit any length below. When it looks right, type next.',
        ),
      )
    } else if (to === 'length_totals') {
      const derived = deriveSessionViews(nextSession, project, pricing, accountId)
      msgs.push(
        makeMsg(
          'assistant',
          `Total length of each material type:\n\n${formatTotalsSummary(derived.totals)}`,
        ),
      )
    } else if (to === 'edit_length_totals') {
      msgs.push(
        makeMsg(
          'assistant',
          'Edit totals if needed. Click a quantity to see the Excel-style sum of parts, then type next.',
        ),
      )
    } else if (to === 'weight_schedule') {
      const derived = deriveSessionViews(nextSession, project, pricing, accountId)
      msgs.push(
        makeMsg(
          'assistant',
          `Unit weights (kg/m) from the drawing tables or the standard rebar schedule:\n\n${formatWeightScheduleSummary(derived.weightRows)}`,
        ),
      )
    } else if (to === 'edit_weights') {
      msgs.push(
        makeMsg(
          'assistant',
          'Edit kg/m values if needed, or tell me which standard schedule to use. Type next when ready.',
        ),
      )
    } else if (to === 'weight_products') {
      const derived = deriveSessionViews(nextSession, project, pricing, accountId)
      msgs.push(
        makeMsg(
          'assistant',
          `Length × unit weight for each material:\n\n${formatWeightProductsSummary(derived.weightRows)}`,
        ),
      )
    } else if (to === 'unit_prices') {
      msgs.push(
        makeMsg(
          'assistant',
          usesWeightPath(jobType)
            ? 'Enter unit price for each material. Total price = weight × unit price. Saved prices carry to the next similar drawing.'
            : 'Enter unit price for each material. Total price = length × unit price. Saved prices carry to the next similar drawing.',
        ),
      )
    } else if (to === 'cost_summary') {
      const derived = deriveSessionViews(nextSession, project, pricing, accountId)
      msgs.push(
        makeMsg(
          'assistant',
          `Material cost summary:\n\n${formatCostSummary(derived.priceRows)}`,
        ),
      )
    } else if (to === 'boq') {
      const derived = syncProjectFromViews(nextSession)
      msgs.push(
        makeMsg(
          'assistant',
          `BOQ ready. Material cost ${formatMoney(derived.boq.materials)}. Adjust labour, consumables, and transport percentages anytime. Total estimated price ${formatMoney(derived.boq.total)}.`,
        ),
      )
    }

    setSession((prev) => ({
      ...prev,
      ...nextSession,
      messages: [...prev.messages, ...msgs],
    }))
  }

  const handleCorrection = async (text) => {
    pushMessages(makeMsg('user', text))
    if (!project.drawing) {
      pushMessages(makeMsg('assistant', 'Upload a drawing first so I can apply corrections.'))
      return
    }
    // Corrections still apply locally when a full re-read is not needed.

    // Lightweight local weight/price hints without full re-extract when possible
    const lower = text.toLowerCase()
    const weightMatch = lower.match(/\b(y\d{1,2})\s*(?:=|is|:)?\s*([\d.]+)\s*kg\/?m\b/i)
    if (weightMatch && usesWeightPath(project.jobType)) {
      const material = weightMatch[1].toUpperCase()
      const kg = weightMatch[2]
      setSession((prev) => ({
        ...prev,
        weightOverrides: { ...prev.weightOverrides, [material]: kg },
        messages: [
          ...prev.messages,
          makeMsg('assistant', `Updated ${material} to ${kg} kg/m. The weight products will use this value.`),
        ],
      }))
      return
    }

    try {
      extractAbortRef.current?.abort()
    } catch {
      /* ignore */
    }
    const controller = new AbortController()
    extractAbortRef.current = controller
    patchSession({ busy: true })
    const drawingFile = isPdfDrawing(project)
      ? await resolveDrawingFile(project, lastDrawingFileRef.current)
      : null
    if (drawingFile) lastDrawingFileRef.current = drawingFile
    const nextProject = await runExtract(project.drawing, {
      corrections: text,
      drawingName: project.drawingName,
      fingerprint: project.drawingFingerprint,
      drawingFiles: drawingFilesRef.current.length ? drawingFilesRef.current : drawingFile ? [drawingFile] : undefined,
      signal: controller.signal,
    })
    if (extractAbortRef.current === controller) extractAbortRef.current = null
    if (!nextProject || controller.signal.aborted) return
    const explanation = buildDrawingExplanation(nextProject)
    refreshLinesFromProject(nextProject)
    pushMessages(
      makeMsg(
        'assistant',
        usesStackedTemplates(nextProject)
          ? `Updated from your note.\n\n${explanation}`
          : `Updated from your note.\n\n${explanation}\n\nYou are still on the current step — type next to continue, or send another correction.`,
      ),
    )
  }

  const onSend = async (text) => {
    if (isNextCommand(text)) {
      if (!usesStackedTemplates(project)) pushMessages(makeMsg('user', text))
      advancePhase()
      return
    }
    if (sketch && !looksLikeUserQuestion(text)) {
      const applied = applyAccountCorrection(text, views, session)
      const price = applied?.patch?.userPrices ? applied : null
      if (price) patchSession(price.patch)
      pushMessages(makeMsg('user', text), makeMsg('assistant', price ? price.message : 'Use Correct members on the first step to change sketch quantities. Fortress recalculates from your rows and does not read the sketch again.'))
      return
    }
    if (looksLikeUserQuestion(text)) {
      const derived = deriveSessionViews(session, project, pricing, accountId)
      pushMessages(
        makeMsg('user', text),
        makeMsg('assistant', answerDrawingQuestion(text, { project, derived })),
      )
      return
    }
    if (project.schedule?.length || usesStackedTemplates(project)) {
      const derived = deriveSessionViews(session, project, pricing, accountId)
      const applied = applyAccountCorrection(text, derived, session)
      pushMessages(makeMsg('user', text))
      if (applied) {
        if (applied.formula && !applied.row.rcEngine) {
          rememberQtyFormula(
            applied.row.id,
            { formula: applied.formula, quantity: applied.quantity, material: applied.row.material },
            accountId,
          )
        }
        patchSession(applied.patch)
        pushMessages(makeMsg('assistant', applied.message))
        return
      }
      pushMessages(makeMsg('assistant', 'Edit the template cells. Fortress recalculates from those numbers, saves the change for this account, and does not read the drawing again.'))
      return
    }
    await handleCorrection(text)
  }

  const quotePdfPayload = (derived) => ({
    title: project.name || 'Fabrication quotation',
    client: project.client || '',
    priceRows: derived.priceRows,
    boq: derived.boq,
  })

  const printBoqPdf = () => {
    const derived = deriveSessionViews(session, project, pricing, accountId)
    try {
      const quotePdfDataUrl = exportQuotePdf(quotePdfPayload(derived))
      onUpdateProject?.({ quotePdfDataUrl, quotePdfHtml: buildQuotePdfHtml(derived), quoteTotal: derived.boq.total, priceBasis: PRICE_BASIS })
      pushMessages(makeMsg('assistant', 'Quotation PDF exported and opened.'))
    } catch {
      pushMessages(makeMsg('assistant', 'Could not export the PDF. The quote is still on this page.'))
    }
  }

  const openDrawing = () => {
    if (!project.drawing && !project.drawingPreviewUrl) return
    if (onOpenDrawing) {
      onOpenDrawing()
      return
    }
    // Prefer blob/object URL for large PDFs (avoids opening empty stub data URLs).
    try {
      const src = project.drawingPreviewUrl || project.drawing
      if (!src) return
      if (src.startsWith('blob:') || (src.startsWith('data:') && src.length > 64)) {
        window.open(src, '_blank', 'noopener,noreferrer')
        return
      }
      if (src.startsWith('data:')) {
        const a = document.createElement('a')
        a.href = src
        a.target = '_blank'
        a.rel = 'noopener noreferrer'
        a.download = project.drawingName || (isPdfDrawing(project) ? 'drawing.pdf' : 'drawing')
        document.body.appendChild(a)
        a.click()
        a.remove()
        return
      }
      window.open(src, '_blank', 'noopener,noreferrer')
    } catch {
      pushMessages(makeMsg('assistant', 'Could not open the drawing.'))
    }
  }

  const buildQuotePdfHtml = (derived) => {
    const { boq, priceRows } = derived
    const linesHtml = priceRows
      .map(
        (row) =>
          `<tr><td>${row.description || row.material}</td><td>${row.quantityLabel}</td><td>${formatMoney(row.unitPrice)}</td><td>${formatMoney(row.totalPrice)}</td></tr>`,
      )
      .join('')
    return `<!doctype html><html><head><meta charset="utf-8"/><title>Quote — ${project.name || 'Fabrication'}</title>
      <style>
        body{font-family:Georgia,serif;padding:32px;color:#1c1915}
        h1{font-size:1.6rem;margin:0 0 8px}
        h2{font-size:1.05rem;margin:20px 0 8px}
        table{width:100%;border-collapse:collapse;margin:8px 0 16px}
        th,td{border-bottom:1px solid #ddd;padding:8px;text-align:left}
        .sub{font-weight:700}
        .tot{font-size:1.2rem;margin-top:20px}
      </style></head><body>
      <h1>${project.name || 'Fabrication quotation'}</h1>
      <p>${project.client ? `Client: ${project.client}` : ''}</p>
      <h2>Material cost summary</h2>
      <table><thead><tr><th>Material</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead>
      <tbody>${linesHtml}
      <tr class="sub"><td colspan="3">Material cost</td><td>${formatMoney(boq.materials)}</td></tr>
      </tbody></table>
      <h2>Add-ons</h2>
      <p>Labour ${boq.labourPercent}%: ${formatMoney(boq.labour)}</p>
      <p>Consumables ${boq.consumablesPercent}%: ${formatMoney(boq.consumables)}</p>
      <p>Profit ${boq.transportPercent}%: ${formatMoney(boq.transport)}</p>
      <p class="tot"><strong>Total estimated price: ${formatMoney(boq.total)}</strong></p>
      </body></html>`
  }

  const saveQuote = () => {
    const derived = syncProjectFromViews(session)
    const quotePdfHtml = buildQuotePdfHtml(derived)
    let storedPdf = project.quotePdfDataUrl || ''
    try {
      storedPdf = quotePdfDataUrl(quotePdfPayload(derived))
    } catch {
      storedPdf = project.quotePdfDataUrl || ''
    }
    onPersistPricing?.({
      ...pricingPatchFromUnitPrices(derived.priceRows),
      labourPercent: String(session.labourPercent),
      consumablesPercent: String(session.consumablesPercent),
      transportPercent: String(session.transportPercent),
      marginPercent: String(session.transportPercent),
    })
    onUpdateProject?.({ quotePdfHtml, quotePdfDataUrl: storedPdf, quoteSaved: true })
    setSession((prev) => ({ ...prev, phase: 'boq' }))
    onSaveQuote?.({
      kind: project.jobType,
      title: project.name || 'Drawing quote',
      client: project.client,
      total: derived.boq.total,
      materials: derived.boq.materials,
      labour: derived.boq.labour,
      consumables: derived.boq.consumables,
      transport: derived.boq.transport,
      labourPercent: derived.boq.labourPercent,
      consumablesPercent: derived.boq.consumablesPercent,
      transportPercent: derived.boq.transportPercent,
      quotePdfHtml,
      quotePdfDataUrl: storedPdf,
      quoteSaved: true,
      schedule: derived.schedule,
      priceBasis: PRICE_BASIS,
      drawingSession: {
        ...(project.drawingSession || {}),
        unitPrices: session.unitPrices || {},
        userPrices: session.userPrices || {},
      },
      lines: derived.priceRows.map((row) => ({
        name: row.description || row.material,
        detail: row.quantityLabel,
        cost: row.totalPrice,
      })),
    })
    pushMessages(
      makeMsg(
        'assistant',
        `Quote saved at ${formatMoney(derived.boq.total)}. This page is the bill of quantities with materials and prices. Open the same quote from Projects on the home page.`,
      ),
    )
  }

  const phase = session.phase
  const showLengthsTable = phase === 'edit_lengths'
  const showTotalsTable = phase === 'edit_length_totals'
  const showWeightsTable = phase === 'edit_weights'
  const showPricesTable = phase === 'unit_prices'
  const showBoq = phase === 'boq'

  const pdfDrawing = isPdfDrawing(project)
  const showStacked = usesStackedTemplates(project) && Boolean(project.drawing) && phase !== 'upload'
  const stage = phase === 'explain' ? 'length_audit' : phase
  const locked = Boolean(session.locked?.[stage])
  const saveLengthFormula = (id, formula) => {
    const evaluated = safeEvalFormula(formula)
    const row = (views.totals || []).find((item) => item.id === id)
    if (row?.rcEngine) {
      setAudit(null)
      if (formula === audit?.formula) return
      if (!(evaluated > 0)) {
        pushMessages(makeMsg('assistant', `${row.material} was not changed. The formula must give a quantity above 0.`))
        return
      }
      setSession((prev) => ({
        ...prev,
        formulaOverrides: { ...(prev.formulaOverrides || {}), [id]: formula },
        totalOverrides: { ...prev.totalOverrides, [id]: String(evaluated) },
        corrected: { ...(prev.corrected || {}), [id]: true },
      }))
      return
    }
    rememberQtyFormula(
      id,
      {
        formula,
        quantity: evaluated,
        material: row?.material || id,
      },
      accountId,
    )
    setSession((prev) => ({
      ...prev,
      formulaOverrides: { ...(prev.formulaOverrides || {}), [id]: formula },
      corrected: { ...(prev.corrected || {}), [id]: true },
      ...(evaluated != null ? { totalOverrides: { ...prev.totalOverrides, [id]: String(evaluated) } } : {}),
      messages: [
        ...prev.messages,
        makeMsg(
          'assistant',
          evaluated != null
            ? `Saved ${row?.material || id} as ${Number(evaluated).toFixed(3)} m for this account. This conversation will keep that figure.`
            : `Saved ${row?.material || id} formula for this account.`,
        ),
      ],
    }))
    setAudit(null)
  }
  const openLengthAudit = (row, focusField = '') => {
    const auditRows = lengthAuditFor(row, project)
    setAudit({
      ...auditRows,
      view: row.rcEngine ? popupProofFor(row, views) : null,
      kind: 'length',
      id: row.id,
      title: row.rcEngine ? `${row.material} formula` : 'Formula',
      focusField,
      formula: session.formulaOverrides?.[row.id] || auditRows.formula,
      resultLabel: lengthMeasureLabel(row),
    })
  }
  const applyDimensionEdits = (update, rowId = '') => {
    setSession((prev) => {
      // Totals built from these dimensions must follow the edit.
      const keep = (map = {}) =>
        Object.fromEntries(Object.entries(map).filter(([id]) => !views.totals.some((row) => row.id === id && row.rcEngine)))
      return {
        ...prev,
        dimensionEdits: update(prev.dimensionEdits || {}),
        totalOverrides: keep(prev.totalOverrides),
        formulaOverrides: keep(prev.formulaOverrides),
        corrected: { ...keep(prev.corrected), ...(rowId ? { [rowId]: true } : {}) },
      }
    })
  }
  const withoutChoice = (edit = {}) => {
    const { choice, count, lengthM, widthM, ...rest } = edit
    return rest
  }
  const saveDimensions = (changed) => {
    setAudit(null)
    saveMemberEdits(audit?.memberId, audit?.id, changed)
  }
  const saveMemberEdits = (memberId, rowId, changed) => {
    if (!memberId || !Object.keys(changed).length) return
    applyDimensionEdits((edits) => {
      let current = { ...(edits[memberId] || {}) }
      // Choosing a side of a conflict replaces earlier typed values for it.
      if (changed.choice) current = withoutChoice(current)
      if (changed.heightChoice) delete current.heightM
      return { ...edits, [memberId]: { ...current, ...changed } }
    }, rowId)
  }
  const totalById = (id) => views.totals.find((row) => row.id === id)
  const chooseConflictDefault = (choice) =>
    applyDimensionEdits((edits) => ({
      ...Object.fromEntries(Object.entries(edits).map(([id, edit]) => [id, edit.choice ? withoutChoice(edit) : edit])),
      _default: { choice },
    }))
  const showProofCrop = async (crop) => {
    const index = Number((String(crop).match(/Crop (\d+)/) || [])[1]) - 1
    const file = index >= 0 ? await resolveDrawingFile(project, lastDrawingFileRef.current) : null
    if (!file) return openDrawing()
    const { pdfRcTilesAsInputs } = await import('./pdfPageImages.js')
    const [tile] = await pdfRcTilesAsInputs(file, { only: index, dpi: 110 })
    if (tile) setProofCrop(tile.dataUrl)
    else openDrawing()
  }
  const blocked = Boolean(views.extractionErrors?.length)
  const totalsTable = (title) => (
    <EditableMaterialTable
      mode="totals"
      title={title}
      note="Click a quantity to open the formula box. Edit it, then Apply & remember to save it for this account."
      rows={views.totals}
      onChangeTotal={(id, value) =>
        patchSession({ totalOverrides: { ...session.totalOverrides, [id]: value } })
      }
      onChangeFormula={(id, value) => {
        const evaluated = safeEvalFormula(value)
        patchSession({
          formulaOverrides: { ...(session.formulaOverrides || {}), [id]: value },
          ...(evaluated != null
            ? { totalOverrides: { ...session.totalOverrides, [id]: String(evaluated) } }
            : {}),
        })
      }}
      onApplyFormula={(id, formula, row) => {
        const evaluated = safeEvalFormula(formula)
        const quantity = evaluated != null ? evaluated : row?.lengthM
        rememberQtyFormula(
          id,
          {
            formula,
            quantity,
            material: row?.material,
          },
          accountId,
        )
        patchSession({
          formulaOverrides: { ...(session.formulaOverrides || {}), [id]: formula },
          totalOverrides: {
            ...session.totalOverrides,
            ...(quantity != null ? { [id]: String(quantity) } : {}),
          },
        })
        pushMessages(
          makeMsg(
            'assistant',
            evaluated != null
              ? `Saved ${row?.material || id} formula for this account. Result = ${Number(evaluated).toFixed(3)} m.`
              : `Saved ${row?.material || id} formula text for this account.`,
          ),
        )
        return {
          quantity,
          message:
            evaluated != null
              ? `Saved · result ${Number(evaluated).toFixed(3)} m`
              : 'Formula text saved to memory',
        }
      }}
    />
  )

  return (
    <div className={`drawing-chat-session${project.drawing ? ' has-open-drawing' : ''}`}>
      {project.drawing ? (
        <div className="drawing-open-sticky" role="region" aria-label="Open uploaded drawing">
          <button type="button" className="drawing-open-sticky-btn" onClick={openDrawing}>
            {pdfDrawing ? 'Open drawing PDF' : 'Open drawing'}
          </button>
          <strong className="drawing-open-sticky-name" title={project.drawingName || ''}>
            {project.drawingName || (pdfDrawing ? 'Drawing.pdf' : 'Drawing')}
          </strong>
          <button
            type="button"
            className="drawing-open-sticky-btn drawing-delete-btn"
            onClick={() => clearUploadedDrawing()}
            aria-label="Delete uploaded drawing"
          >
            {session.busy ? 'Stop & delete' : 'Delete PDF'}
          </button>
        </div>
      ) : null}

      {showGeminiHelp ? (
        <div className="gemini-key-help" role="dialog" aria-label="Fortress cloud reading">
          <div className="gemini-key-help-card">
            <h2>Fortress cloud reading</h2>
            <p>
              Cloud drawing vision needs a free Google AI Studio key on the server. After that
              key is set, upload the drawing again.
            </p>
            <ol>
              <li>
                Open{' '}
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                  aistudio.google.com/apikey
                </a>{' '}
                (also opened in a new tab).
              </li>
              <li>Sign in with Google → <strong>Create API key</strong> → copy the key.</li>
              <li>
                Local: put <code>GEMINI_API_KEY=your_key</code> in the project <code>.env</code>, then
                restart <code>npm run dev</code>.
              </li>
              <li>
                Live (Vercel): Project → Settings → Environment Variables → add{' '}
                <code>GEMINI_API_KEY</code> → Redeploy.
              </li>
              <li>Upload the drawing again for sharper cloud vision.</li>
            </ol>
            <div className="gemini-key-help-actions">
              <button type="button" className="fab-next-btn" onClick={() => openGeminiKeyWalkthrough()}>
                Open Google AI Studio
              </button>
              <button type="button" className="drawing-open-sticky-btn" onClick={() => setShowGeminiHelp(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <header className="drawing-chat-head">
        <div>
          <div className="fab-title-row">
            <p className="eyebrow">Drawing session</p>
          </div>
          <h1>{project.name || 'Untitled project'}</h1>
          {project.jobType ? (
            <p className="fab-note">{jobTypeLabel?.(project.jobType, project.drawingType)}</p>
          ) : (
            <p className="fab-note">Upload a plan to begin. Type next after each explanation.</p>
          )}
        </div>
      </header>

      {phase === 'upload' || !project.drawing ? (
        <section className="drawing-upload-card">
          <label className="fab-field">
            Upload photo / PDF (CAD, scan, or hand-drawn sketch)
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              onChange={onFileChange}
              disabled={session.busy || uploadWaitSec > 0}
            />
          </label>
          {uploadWaitSec > 0 ? (
            <p className="fab-freemium-alert" role="status">
              You have reached 10 drawing uploads in one minute. Wait {uploadWaitSec} seconds, then you can upload again.
            </p>
          ) : null}
          <p className="fab-note">
            Choose one PDF or up to 8. Steel drawings around 4 MB are read in full. Hand-drawn plans work too.
          </p>
          {session.error ? <p className="form-error">{session.error}</p> : null}
        </section>
      ) : null}

      {showStacked && blocked ? (
        <section className="drawing-extraction-error" role="alert">
          <h2>Extraction error</h2>
          <p>Fortress stopped this take-off because a quantity could not be calculated.</p>
          {views.extractionErrors.map((error) => (
            <p key={error.message}>
              {error.message} Proof: {error.crop}.{' '}
              <button type="button" className="drawing-length-cell" onClick={() => showProofCrop(error.crop)}>
                Show proof crop
              </button>
            </p>
          ))}
          {proofCrop ? <img src={proofCrop} alt="Proof crop from the drawing" /> : null}
        </section>
      ) : null}

      {sketch && showStacked && !blocked && ['length_audit', 'template_script', 'boq'].includes(stage) ? (
        <section className="drawing-templates" aria-label="Sketch take-off">
          <SketchTakeoff
            views={views}
            project={project}
            imageSrc={pdfDrawing ? sketchPage : project.drawing}
            onConfirm={(next) => applySketch(next, true)}
            onWeight={(id, value) => patchSession({ weightOverrides: { ...session.weightOverrides, [id]: value } })}
            onSize={setSketchSize}
            showStages={stage !== 'length_audit'}
            readOnly={Boolean(project.quoteSaved)}
          />
        </section>
      ) : null}

      {!sketch && showStacked && !blocked && stage === 'length_audit' ? (
        <section className="drawing-templates" aria-label="Length template">
          <TakeoffProof
            views={views}
            project={project}
            locked={locked}
            onEdit={(id) => totalById(id) && openLengthAudit(totalById(id))}
            onChoose={(id, changed) => saveMemberEdits(totalById(id)?.lineIds?.[0], id, changed)}
            onChooseDefault={chooseConflictDefault}
          />
          <details className="takeoff-template">
          <summary>Edit template</summary>
          <table className="drawing-material-table drawing-stage-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Measurement</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {views.totals.map((row) => (
                <Fragment key={row.id}>
                <tr>
                  <td>
                    <input
                      value={row.material}
                      disabled={locked || Boolean(sketch)}
                      aria-label={`${row.material} name`}
                      onChange={(event) =>
                        patchSession({
                          materialNames: { ...(session.materialNames || {}), [row.id]: event.target.value },
                          corrected: { ...(session.corrected || {}), [row.id]: true },
                        })
                      }
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="drawing-length-cell"
                      disabled={locked}
                      aria-label={row.rcEngine ? `${row.material} formula` : undefined}
                      onClick={() => openLengthAudit(row)}
                    >
                      {row.rcEngine && row.memberKind ? `${Number(row.lengthM).toFixed(3)} m3` : lengthMeasureLabel(row)}
                    </button>
                  </td>
                  <td><TakeoffStatus status={row.status} /></td>
                </tr>
                {dimensionRowsFor(row).map((dim) => (
                  <tr key={dim.field} className="drawing-subrow">
                    <td>{dim.label}</td>
                    <td>
                      <button
                        type="button"
                        className="drawing-length-cell"
                        disabled={locked}
                        aria-label={`${row.material} ${dim.label} ${dim.display}`}
                        onClick={() => openLengthAudit(row, dim.field)}
                      >
                        {dim.display}
                      </button>
                    </td>
                    <td />
                  </tr>
                ))}
                </Fragment>
              ))}
              {(project.memberTakeoff?.members || [])
                .filter((member) => !(member.total > 0))
                .filter((member) => {
                  const hay = `${member.name || ''} ${member.size || ''}`.toLowerCase()
                  return !(views.totals || []).some((row) => {
                    const name = String(row.material || '').toLowerCase()
                    return name && (hay.includes(name) || name.includes(String(member.name || '').toLowerCase()))
                  })
                })
                .map((member) => (
                  <tr key={`unclear-${member.name}`}>
                    <td>{member.size ? `${member.name} ${member.size}` : member.name}</td>
                    <td>{Number(member.total || 0).toFixed(2)} m</td>
                    <td><TakeoffStatus status="ASSUMED" /></td>
                  </tr>
                ))}
            </tbody>
          </table>
          </details>
        </section>
      ) : null}

      {showStacked && stage === 'weight_audit' ? (
        <section className="drawing-templates" aria-label="Weight template">
          <h2>Weight</h2>
          <table className="drawing-material-table drawing-stage-table">
            <thead>
              <tr>
                <th>Material description</th>
                <th>Unit weight</th>
                <th>Total length</th>
                <th>Total weight</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {views.weightRows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <input
                      value={row.material}
                      disabled={locked || Boolean(sketch)}
                      aria-label={`${row.material} description`}
                      onChange={(event) =>
                        patchSession({
                          materialNames: { ...(session.materialNames || {}), [row.id]: event.target.value },
                          corrected: { ...(session.corrected || {}), [row.id]: true },
                        })
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      value={row.kgPerM ?? ''}
                      disabled={locked}
                      aria-label={`${row.material} unit weight`}
                      onChange={(event) =>
                        patchSession({
                          weightOverrides: { ...session.weightOverrides, [row.id]: event.target.value },
                          corrected: { ...(session.corrected || {}), [row.id]: true },
                        })
                      }
                    />
                  </td>
                  <td>{row.kind && row.kind !== 'linear' ? `${row.qty || 0} pcs` : `${Number(row.lengthM || 0).toFixed(2)} m`}</td>
                  <td>
                    <button
                      type="button"
                      className="drawing-length-cell"
                      disabled={locked}
                      onClick={() => {
                        const auditRows = weightAuditFor(row)
                        setAudit({
                          kind: 'weight',
                          id: row.id,
                          formula: auditRows.formula,
                          rows: auditRows.rows,
                          resultLabel: `${Number(row.totalKg || 0).toFixed(2)} kg`,
                        })
                      }}
                    >
                      {Number(row.totalKg || 0).toFixed(2)} kg
                    </button>
                  </td>
                  <td><TakeoffStatus status={row.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <StageProof stage="weight_audit" views={views} project={project} />
        </section>
      ) : null}

      {showStacked && stage === 'price_audit' ? (
        <section className="drawing-templates" aria-label="Price template">
          <h2>Unit price</h2>
          <table className="drawing-material-table drawing-stage-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Quantity</th>
                <th>{usesWeightPath(project.jobType) && !views.totals.some((row) => row.rcEngine) ? 'Price/kg' : 'Price'}</th>
                <th>Total price</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {views.priceRows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <input
                      value={row.material}
                      disabled={locked || Boolean(sketch)}
                      aria-label={`${row.material} name`}
                      onChange={(event) =>
                        patchSession({
                          materialNames: { ...(session.materialNames || {}), [row.id]: event.target.value },
                          corrected: { ...(session.corrected || {}), [row.id]: true },
                        })
                      }
                    />
                  </td>
                  <td>
                    {views.totals.find((item) => item.id === row.id)?.extra ? (
                      <input
                        type="number"
                        value={row.quantity ?? ''}
                        disabled={locked}
                        aria-label={`${row.material} quantity`}
                        onChange={(event) => {
                          const quantity = event.target.value
                          if (usesWeightPath(project.jobType)) {
                            const lengthM = views.weightRows.find((item) => item.id === row.id)?.lengthM || 0
                            patchSession({
                              extraRows: (session.extraRows || []).map((item) =>
                                item.id === row.id
                                  ? {
                                      ...item,
                                      weightKg: Number(quantity) || 0,
                                      kgPerM: lengthM > 0 ? Number(quantity) / lengthM : item.kgPerM,
                                    }
                                  : item,
                              ),
                              corrected: { ...(session.corrected || {}), [row.id]: true },
                            })
                          } else {
                            patchSession({
                              extraRows: (session.extraRows || []).map((item) =>
                                item.id === row.id ? { ...item, lengthM: Number(quantity) || 0 } : item,
                              ),
                              totalOverrides: { ...session.totalOverrides, [row.id]: quantity },
                              corrected: { ...(session.corrected || {}), [row.id]: true },
                            })
                          }
                        }}
                      />
                    ) : (
                      row.quantityLabel
                    )}
                  </td>
                  <td>
                    <PriceInput
                      value={row.unitPriceInput ?? row.unitPrice ?? ''}
                      disabled={locked}
                      label={`${row.material} unit price`}
                      onChange={(value) => patchSession(userPricePatch(session, row.id, value))}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="drawing-length-cell"
                      disabled={locked}
                      onClick={() => {
                        const auditRows = priceAuditFor(row)
                        setAudit({
                          kind: 'price',
                          id: row.id,
                          formula: auditRows.formula,
                          rows: auditRows.rows,
                          resultLabel: formatMoney(row.totalPrice),
                        })
                      }}
                    >
                      {formatMoney(row.totalPrice)}
                    </button>
                  </td>
                  <td><TakeoffStatus status={row.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {sketch ? null : <button
            type="button"
            className="drawing-add-row"
            disabled={locked}
            onClick={() =>
              patchSession({
                extraRows: [
                  ...(session.extraRows || []),
                  { id: `extra-${Date.now()}`, material: 'New material', lengthM: 0, kgPerM: 0 },
                ],
              })
            }
          >
            +
          </button>}
          <p className="fab-note">Material total: {formatMoney(views.materialCost)}</p>
          <StageProof stage="price_audit" views={views} project={project} />
        </section>
      ) : null}

      {!sketch && showStacked && (stage === 'template_script' || stage === 'boq') ? (
        <section className="drawing-templates" aria-label="Take-off script">
          <TakeoffProof views={views} project={project} showStages />
        </section>
      ) : null}

      {audit ? (
        <FormulaAuditPopup
          key={`${audit.kind}-${audit.id}`}
          title={audit.title || 'Formula'}
          view={audit.view}
          basis={audit.basis}
          origin={audit.origin}
          dims={audit.dims}
          options={audit.options}
          fixedTotal={audit.fixedTotal}
          focusField={audit.focusField}
          onSaveDims={saveDimensions}
          rows={audit.rows}
          formula={audit.formula}
          resultLabel={audit.resultLabel}
          onClose={() => setAudit(null)}
          onSaveRow={(opened, formula) => {
            if (audit.kind !== 'length') {
              const evaluated = safeEvalFormula(formula)
              if (audit.kind === 'weight' && evaluated != null) {
                const lengthM = views.weightRows.find((row) => row.id === audit.id)?.lengthM || 0
                if (lengthM > 0) {
                  patchSession({
                    weightOverrides: { ...session.weightOverrides, [audit.id]: String(evaluated / lengthM) },
                    corrected: { ...(session.corrected || {}), [audit.id]: true },
                  })
                }
              }
              if (audit.kind === 'price' && evaluated != null) {
                const priced = views.priceRows.find((row) => row.id === audit.id)
                const quantity = priced?.quantity || 0
                if (quantity > 0 && roundMoney(evaluated / quantity) !== priced.unitPrice) {
                  patchSession(userPricePatch(session, audit.id, roundMoney(evaluated / quantity).toFixed(2)))
                }
              }
              setAudit(null)
              return
            }
            if (audit.fixedTotal) return setAudit(null)
            const evaluated = safeEvalFormula(formula)
            if (evaluated == null) return
            const nextRows = audit.rows.map((row) => (row.id === opened.id ? { ...row, lengthM: evaluated } : row))
            if (audit.basis && formula === opened.formula) return setAudit(null)
            saveLengthFormula(audit.id, nextRows.map((row) => Number(row.lengthM || 0).toFixed(audit.basis ? 3 : 2)).join(' + '))
          }}
          onSave={(formula) => {
            if (audit.kind === 'length') saveLengthFormula(audit.id, formula)
            else if (audit.kind === 'weight') {
              const evaluated = safeEvalFormula(formula)
              if (evaluated != null) {
                const lengthM = views.weightRows.find((row) => row.id === audit.id)?.lengthM || 0
                if (lengthM > 0) {
                  const kgPerM = evaluated / lengthM
                  setSession((prev) => ({
                    ...prev,
                    weightOverrides: { ...prev.weightOverrides, [audit.id]: String(kgPerM) },
                    corrected: { ...(prev.corrected || {}), [audit.id]: true },
                    messages: [
                      ...prev.messages,
                      makeMsg('assistant', `Saved ${audit.id} weight as ${Number(evaluated).toFixed(2)} kg for this account.`),
                    ],
                  }))
                }
              }
              setAudit(null)
            } else if (audit.kind === 'price') {
              const evaluated = safeEvalFormula(formula)
              const priced = views.priceRows.find((row) => row.id === audit.id)
              const quantity = priced?.quantity || 0
              if (evaluated != null && quantity > 0 && roundMoney(evaluated / quantity) !== priced.unitPrice) {
                const unitPrice = roundMoney(evaluated / quantity).toFixed(2)
                setSession((prev) => ({
                  ...prev,
                  ...userPricePatch(prev, audit.id, unitPrice),
                  messages: [
                    ...prev.messages,
                    makeMsg('assistant', `Saved ${audit.id} price for this account.`),
                  ],
                }))
              }
              setAudit(null)
            } else {
              setAudit(null)
            }
          }}
        />
      ) : null}

      <DrawingExplainPane
        messages={session.messages}
        busy={session.busy}
        busyLabel={online && readOnline() ? readLabel : 'Reading the drawing…'}
        followEnd={!showStacked}
      >
        {showLengthsTable ? (
          <EditableMaterialTable
            mode="lengths"
            title="Editable lengths"
            rows={views.lines}
            onChangeLength={(id, value) =>
              patchSession({ lengthOverrides: { ...session.lengthOverrides, [id]: value } })
            }
          />
        ) : null}
        {showTotalsTable ? totalsTable('Editable totals') : null}
        {showWeightsTable ? (
          <EditableMaterialTable
            mode="weights"
            title="Editable unit weights"
            rows={views.weightRows}
            onChangeWeight={(id, value) =>
              patchSession({ weightOverrides: { ...session.weightOverrides, [id]: value } })
            }
          />
        ) : null}
        {showPricesTable ? (
          <EditableMaterialTable
            mode={usesWeightPath(project.jobType) ? 'prices-weight' : 'prices-length'}
            title="Unit prices"
            rows={views.priceRows}
            onChangeUnitPrice={(id, value) =>
              patchSession(userPricePatch(session, id, value))
            }
          />
        ) : null}
        {showBoq ? (
          <BoqSummary
            boq={views.boq}
            priceRows={views.priceRows}
            projectName={project.name}
            onChangePercent={(key, value) => {
              patchSession({ [key]: value })
              onPersistPricing?.({
                labourPercent: key === 'labourPercent' ? value : String(session.labourPercent),
                consumablesPercent:
                  key === 'consumablesPercent' ? value : String(session.consumablesPercent),
                transportPercent:
                  key === 'transportPercent' ? value : String(session.transportPercent),
                marginPercent:
                  key === 'transportPercent' ? value : String(session.transportPercent),
              })
            }}
            onPrintPdf={printBoqPdf}
            onSave={saveQuote}
            onOpenSavedPdf={
              project.quotePdfDataUrl
                ? () => openStoredQuotePdf(project.quotePdfDataUrl)
                : undefined
            }
          />
        ) : null}
      </DrawingExplainPane>

      <DrawingChatBar
        busy={session.busy}
        disabled={false}
        onSend={onSend}
        onNext={() => {
          if (!usesStackedTemplates(project)) pushMessages(makeMsg('user', 'next'))
          advancePhase()
        }}
        showNext={!sketchPending && (phase !== 'upload' || Boolean(project.drawing))}
      />
    </div>
  )
}

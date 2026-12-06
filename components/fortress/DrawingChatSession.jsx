import { useEffect, useMemo, useRef, useState } from 'react'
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
  formatWeightProductsSummary,
  formatWeightScheduleSummary,
  getNextPhase,
  isNextCommand,
  linesFromSchedule,
  pricingPatchFromUnitPrices,
  rememberQtyFormula,
  syncScheduleFromLines,
  usesWeightPath,
} from './drawingSession'
import { looksLikeUserQuestion } from './fabBrain'
import { safeEvalFormula } from './gateSession'
import { readOnline } from './offline'
import { drawingLimitWarning, extractSteelSchedule } from './steelVision'
import { exportQuotePdf, openStoredQuotePdf, quotePdfDataUrl } from './quotePdf'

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
      return null
    }
  }
  return null
}

export default function DrawingChatSession({
  project,
  pricing,
  online,
  onUpdateProject,
  onApplyExtraction,
  onPersistPricing,
  onSaveQuote,
  onNeedOnline,
  onOpenDrawing,
  onGuardUpload,
  onConsumeFreeUpload,
  onRequireSubscription,
  canUploadDrawing = true,
  freeDrawsLeft = 0,
  subscriptionActive = false,
  freemiumNote = '',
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
  const [session, setSession] = useState(() => {
    const base = createEmptyDrawingSession()
    const withPercents =
      pricing?.transportPercent != null && pricing.transportPercent !== ''
        ? {
            ...base,
            labourPercent: String(pricing.labourPercent ?? base.labourPercent),
            consumablesPercent: String(pricing.consumablesPercent ?? base.consumablesPercent),
            transportPercent: String(pricing.transportPercent),
          }
        : base
    // A saved quote opens on the priced BOQ, which is the last page.
    if (project?.quoteSaved && project?.jobType) {
      const lines = linesFromSchedule(project.schedule || [], project.jobType, project.gate)
      return {
        ...withPercents,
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
      const lines = linesFromSchedule(project.schedule || [], project.jobType, project.gate)
      return {
        ...withPercents,
        phase: 'explain',
        lines,
        messages: [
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
    () => deriveSessionViews(session, project, pricing),
    [session, project, pricing],
  )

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
    onUpdateProject?.({
      drawing: '',
      drawingName: '',
      drawingFingerprint: '',
      drawingKind: '',
      drawingType: '',
      jobType: '',
      schedule: [],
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
    { corrections = '', drawingName = '', fingerprint = '', drawingFile = null, drawingFiles = null, signal } = {},
  ) => {
    // Gemini whenever this device is online. Tesseract runs only offline, or after Gemini fails.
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
          ? 'Reading the drawing on this device (offline / local OCR)…'
          : 'Trying Fortress...',
      ),
    )
    try {
      const extracted = await extractSteelSchedule(dataUrl, {
        provider: preferLocal ? 'tesseract' : 'gemini',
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
      if (extracted?.needsApiKey || extracted?.offline) {
        pushMessages(
          makeMsg(
            'assistant',
            extracted?.needsApiKey
              ? 'Fortress cloud reading is not set up (or unreachable). I read this drawing on-device with Tesseract OCR using the same take-off logic.'
              : 'Google was unreachable — I read this drawing on-device with Tesseract OCR using the same schedule logic. Check quantities against the plan.',
          ),
        )
      }
      const nextProject = onApplyExtraction?.(extracted, {
        dataUrl,
        drawingName,
        fingerprint,
        corrections,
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
    if (!canUploadDrawing || onGuardUpload?.() === false) {
      event.target.value = ''
      onRequireSubscription?.()
      pushMessages(
        makeMsg(
          'assistant',
          'Free drawing uploads are used up. Open Subscriptions and pay $100/month to upload more plans.',
        ),
      )
      return
    }
    // Upload always proceeds locally; vision falls back to Tesseract when Gemini/network fails.
    const consumed = onConsumeFreeUpload?.()
    if (consumed && consumed.ok === false) {
      event.target.value = ''
      return
    }
    const leftAfter = consumed && typeof consumed.left === 'number' ? consumed.left : null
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
        signal: controller.signal,
      })
      if (!nextProject || controller.signal.aborted) return
      const explanation = buildDrawingExplanation(nextProject)
      refreshLinesFromProject(nextProject, { phase: 'explain' })
      let freemiumLine = ''
      if (!subscriptionActive && leftAfter != null) {
        if (leftAfter === 2) {
          freemiumLine = '\n\n⚠ 2 free uses left — after that you need a subscription to upload more drawings.'
        } else if (leftAfter === 0) {
          freemiumLine = '\n\nThat was your last free drawing upload. Subscribe to upload more plans.'
        } else if (leftAfter > 0) {
          freemiumLine = `\n\n(${leftAfter} free drawing upload${leftAfter === 1 ? '' : 's'} left.)`
        }
      }
      pushMessages(
        makeMsg(
          'assistant',
          `Recognised as ${jobTypeLabel?.(nextProject.jobType, nextProject.drawingType) || nextProject.jobType}.\n\n${explanation}${freemiumLine}`,
        ),
      )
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
    const derived = deriveSessionViews(nextSession, project, pricing)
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
      confirmNotes: project.confirmNotes || '',
      descriptionConfirmed: true,
    })
    derived.schedule = schedule2
    return derived
  }

  const advancePhase = () => {
    if (!project.drawing && session.phase === 'upload') {
      pushMessages(makeMsg('assistant', 'Upload a drawing first, then type next.'))
      return
    }
    if (!project.jobType && session.phase !== 'upload') {
      pushMessages(makeMsg('assistant', 'I still need to recognise the drawing type.'))
      return
    }

    const jobType = project.jobType
    const from = session.phase
    const to = getNextPhase(from, jobType)
    if (to === from) {
      pushMessages(makeMsg('assistant', 'You are already on the final BOQ. You can save or export PDF.'))
      return
    }

    // Persist length edits into lines before leaving edit phases
    let nextSession = { ...session, phase: to }
    if (from === 'edit_lengths' || from === 'edit_length_totals') {
      const derived = deriveSessionViews(session, project, pricing)
      nextSession = { ...nextSession, lines: derived.lines }
      syncProjectFromViews(nextSession)
    }
    if (from === 'edit_weights') {
      syncProjectFromViews(nextSession)
    }
    if (from === 'unit_prices') {
      const derived = deriveSessionViews(session, project, pricing)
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
    if (to === 'materials_lengths') {
      const derived = deriveSessionViews(nextSession, project, pricing)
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
      const derived = deriveSessionViews(nextSession, project, pricing)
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
      const derived = deriveSessionViews(nextSession, project, pricing)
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
      const derived = deriveSessionViews(nextSession, project, pricing)
      msgs.push(
        makeMsg(
          'assistant',
          `Length × unit weight for each material:\n\n${formatWeightProductsSummary(derived.weightRows)}`,
        ),
      )
    } else if (to === 'unit_prices') {
      const derived = deriveSessionViews(nextSession, project, pricing)
      const seeded = { ...(nextSession.unitPrices || {}) }
      derived.priceRows.forEach((row) => {
        if (seeded[row.id] == null || seeded[row.id] === '') {
          seeded[row.id] = String(row.unitPrice ?? '')
        }
      })
      nextSession = { ...nextSession, unitPrices: seeded }
      msgs.push(
        makeMsg(
          'assistant',
          usesWeightPath(jobType)
            ? 'Enter unit price for each material. Total price = weight × unit price. Saved prices carry to the next similar drawing.'
            : 'Enter unit price for each material. Total price = length × unit price. Saved prices carry to the next similar drawing.',
        ),
      )
    } else if (to === 'cost_summary') {
      const derived = deriveSessionViews(nextSession, project, pricing)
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
          `BOQ ready. Material cost $${derived.boq.materials.toFixed(2)}. Adjust labour, consumables, and transport percentages anytime. Total estimated price $${derived.boq.total.toFixed(2)}.`,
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
    // Corrections run locally with Tesseract when offline / Gemini is down — do not block.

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
        `Updated from your note.\n\n${explanation}\n\nYou are still on the current step — type next to continue, or send another correction.`,
      ),
    )
  }

  const onSend = async (text) => {
    if (isNextCommand(text)) {
      pushMessages(makeMsg('user', text))
      advancePhase()
      return
    }
    if (looksLikeUserQuestion(text)) {
      const derived = deriveSessionViews(session, project, pricing)
      pushMessages(
        makeMsg('user', text),
        makeMsg('assistant', answerDrawingQuestion(text, { project, derived })),
      )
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
    const derived = deriveSessionViews(session, project, pricing)
    try {
      const quotePdfDataUrl = exportQuotePdf(quotePdfPayload(derived))
      onUpdateProject?.({ quotePdfDataUrl, quotePdfHtml: buildQuotePdfHtml(derived) })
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
          `<tr><td>${row.description || row.material}</td><td>${row.quantityLabel}</td><td>${Number(
            row.unitPrice,
          ).toFixed(2)}</td><td>${Number(row.totalPrice).toFixed(2)}</td></tr>`,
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
      <tr class="sub"><td colspan="3">Material cost</td><td>$${boq.materials.toFixed(2)}</td></tr>
      </tbody></table>
      <h2>Add-ons</h2>
      <p>Labour ${boq.labourPercent}%: $${boq.labour.toFixed(2)}</p>
      <p>Consumables ${boq.consumablesPercent}%: $${boq.consumables.toFixed(2)}</p>
      <p>Transport ${boq.transportPercent}%: $${boq.transport.toFixed(2)}</p>
      <p class="tot"><strong>Total estimated price: $${boq.total.toFixed(2)}</strong></p>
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
      lines: derived.priceRows.map((row) => ({
        name: row.description || row.material,
        detail: row.quantityLabel,
        cost: row.totalPrice,
      })),
    })
    pushMessages(
      makeMsg(
        'assistant',
        `Quote saved at $${derived.boq.total.toFixed(2)}. This page is the bill of quantities with materials and prices. Open the same quote from Projects on the home page.`,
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
          {!subscriptionActive ? <span className="fab-freemium-sticker fab-freemium-sticker-sm">Freemium</span> : null}
        </div>
      ) : null}

      {showGeminiHelp ? (
        <div className="gemini-key-help" role="dialog" aria-label="Fortress cloud reading">
          <div className="gemini-key-help-card">
            <h2>Fortress cloud reading</h2>
            <p>
              Cloud drawing vision needs a free Google AI Studio key on the server. While you set that
              up, uploads still run with on-device Tesseract OCR.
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
            {!subscriptionActive ? <span className="fab-freemium-sticker fab-freemium-sticker-sm">Freemium</span> : null}
          </div>
          <h1>{project.name || 'Untitled project'}</h1>
          {project.jobType ? (
            <p className="fab-note">{jobTypeLabel?.(project.jobType, project.drawingType)}</p>
          ) : (
            <p className="fab-note">Upload a plan to begin. Type next after each explanation.</p>
          )}
          {!subscriptionActive ? (
            <p className="fab-freemium-meter" role="status">
              $100/month. Pay first, or use an active 14 day trial.
            </p>
          ) : null}
          {freemiumNote ? <p className="fab-freemium-alert">{freemiumNote}</p> : null}
        </div>
      </header>

      {phase === 'upload' || !project.drawing ? (
        <section className="drawing-upload-card">
          {canUploadDrawing ? (
            <>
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
            </>
          ) : (
            <div className="drawing-paywall">
              <p className="fab-freemium-alert">
                The fabrication calculator is $100/month. Pay first, or use an active 14 day trial.
              </p>
              <button type="button" className="fab-next-btn" onClick={() => onRequireSubscription?.()}>
                View subscriptions
              </button>
            </div>
          )}
          {session.error ? <p className="form-error">{session.error}</p> : null}
        </section>
      ) : null}

      <DrawingExplainPane
        messages={session.messages}
        busy={session.busy}
        busyLabel={online && readOnline() ? readLabel : 'Reading the drawing…'}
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
        {showTotalsTable ? (
          <EditableMaterialTable
            mode="totals"
            title="Editable totals"
            note="Click a quantity to open the formula box. Edit it, then Apply & remember to save it in system memory."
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
              rememberQtyFormula(id, {
                formula,
                quantity,
                material: row?.material,
              })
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
                    ? `Saved ${row?.material || id} formula to system memory. Result = ${Number(evaluated).toFixed(3)} m.`
                    : `Saved ${row?.material || id} formula text to system memory.`,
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
        ) : null}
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
              patchSession({ unitPrices: { ...session.unitPrices, [id]: value } })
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
          pushMessages(makeMsg('user', 'next'))
          advancePhase()
        }}
        showNext={phase !== 'upload' || Boolean(project.drawing)}
      />
    </div>
  )
}

/** Intelligent steel-drawing brain: Vision extract → master template → auto schedule */

import { storage } from './storage.js'
import { apiUrl } from './native.js'
import { readOnline } from './offline.js'
import {
  buildRcColumnSchedule,
  isRcColumnDrawingType,
  formatRcColumnScript,
} from './rcColumnFormula.js'
import { matchProductPrice } from './productPriceList.js'
import { buildDrawingSignature, lookupDrawingMemory, rememberDrawingMemory } from './drawingMemory.js'

export const FAB_MASTER_KEY = 'fortress-fab-master-template-v1'

const GATE_DRAWING_TYPES = new Set(['gate', 'burglar'])

/** Map vision/memory drawing_type → calc jobType (`gate` | `structure` | `rc_columns`). */
export const jobTypeFromDrawingType = (drawingType = '', hints = {}) => {
  const type = String(drawingType || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
  if (GATE_DRAWING_TYPES.has(type)) return 'gate'
  if (isRcColumnDrawingType(type)) return 'rc_columns'
  const blob = `${hints.notes || ''} ${hints.name || ''} ${hints.label || ''}`.toLowerCase()
  if (/\bgate\b|burglar|palisade|sliding\s*gate|swing\s*gate/.test(blob)) return 'gate'
  if (
    /\bd0[12]\b|column\s*layout|fixing\s*detail|bar\s*bending|rebar|\by8\b|\by16\b|c20\s*\/?\s*25|rc\s*column/.test(
      blob,
    )
  ) {
    return 'rc_columns'
  }
  if (type && type !== 'unknown') return 'structure'
  return 'structure'
}

export const normalizeGateType = (value) => {
  const v = String(value || '')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
  if (v === 'sliding') return 'sliding'
  if (['swing-double', 'double', 'double-swing', 'double-leaf'].includes(v)) return 'swing-double'
  if (['swing-single', 'single', 'single-swing', 'swing', 'pedestrian'].includes(v)) return 'swing-single'
  return ''
}

export const normalizeGateDesign = (value) => {
  const v = String(value || '').toLowerCase()
  if (/palisade|spear|vertical\s*tube|25\s*[x×]\s*25/.test(v)) return 'palisade'
  if (/solid|private|ibr|sheet|clad|no\s*see/.test(v)) return 'solid'
  if (/half/.test(v)) return 'half'
  return ''
}

export const inferDrawingTypeFromText = (text = '') => {
  const t = String(text || '').toLowerCase()
  if (/burglar/.test(t)) return 'burglar'
  if (/\bgate\b|palisade|sliding\s*gate|swing\s*gate|driveway\s*gate/.test(t)) return 'gate'
  if (
    /\bd0[12]\b|column\s*layout|columns?\s*fixing|bar\s*bending\s*schedule|ground\s*floor\s*columns|y8\s*.*y16|c20\s*\/?\s*25/.test(
      t,
    )
  ) {
    return 'rc_columns'
  }
  if (/carport/.test(t)) return 'carport'
  if (/warehouse/.test(t)) return 'warehouse'
  if (/workshop/.test(t)) return 'workshop'
  if (/stair|staircase|stringer|tread/.test(t)) return 'staircase'
  if (/roof\s*plan/.test(t)) return 'roof_plan'
  if (/steel\s*schedule|purlin|girt|rafter|pfc\s*\d|h\s*\d{2,3}/.test(t)) return 'steel_structure'
  return 'unknown'
}

const SECTION_ALIASES = [
  { test: /h\s*120|120\s*[x×]\s*120/i, priceKey: 'h120PerM', defaultRate: '18', role: 'Columns' },
  { test: /pfc\s*150|150\s*[x×]\s*75/i, priceKey: 'pfc150PerM', defaultRate: '14', role: 'Rafters' },
  { test: /lc\s*150|150\s*lip|c\s*150/i, priceKey: 'lc150PerM', defaultRate: '7.50', role: 'Purlins' },
  { test: /lc\s*125|125\s*lip|c\s*125/i, priceKey: 'lc125PerM', defaultRate: '6.50', role: 'Purlins' },
  { test: /lc\s*100|100\s*lip|c\s*100/i, priceKey: 'lc100PerM', defaultRate: '5.20', role: 'Girts' },
  { test: /l\s*50|50\s*[x×]\s*50/i, priceKey: 'angle50PerM', defaultRate: '3.50', role: 'Braces' },
  { test: /plate|200\s*[x×]\s*200|base\s*plate/i, priceKey: 'platePerKg', defaultRate: '1.80', role: 'Plates' },
  { test: /m16.*8\.8|8\.8.*m16/i, priceKey: 'boltM16_88', defaultRate: '1.20', role: 'Bolts M16 8.8' },
  { test: /m16.*hd|hd.*m16|m16/i, priceKey: 'boltM16', defaultRate: '1.20', role: 'Bolts M16' },
  { test: /m12/i, priceKey: 'boltM12', defaultRate: '0.80', role: 'Bolts M12' },
]

export const emptyMasterTemplate = () => ({
  learned_from: '6x4.7m Workshop',
  learned_count: 1,
  patterns: {
    columns: 'H 120x120',
    rafters: 'PFC 150x75',
    purlins: 'LC 125',
    girts: 'LC 100',
    braces: 'L 50x50x5',
    has_steel_schedule: true,
    has_base_plates: true,
    formula: 'Total_Material = SUM(length * price) * 1.10',
    known_sections: [
      'H 120x120',
      'PFC 150x75',
      'LC 125',
      'LC 100',
      'L 50x50x5',
      '200x200x10',
      'M16 HD',
      'M16 8.8',
      'M12',
    ],
  },
  extractions: [],
  updatedAt: Date.now(),
})

export const loadMasterTemplate = () => {
  if (typeof window === 'undefined') return emptyMasterTemplate()
  try {
    return { ...emptyMasterTemplate(), ...JSON.parse(storage.getItem(FAB_MASTER_KEY) || '{}') }
  } catch {
    return emptyMasterTemplate()
  }
}

export const saveMasterTemplate = (master) => {
  try {
    storage.setItem(FAB_MASTER_KEY, JSON.stringify(master))
  } catch {
    /* ignore */
  }
}

const slugId = (text) =>
  String(text || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24) || 'item'

export const matchSectionMeta = (size = '', roleHint = '') => {
  const hay = `${roleHint} ${size}`
  const listed = matchProductPrice(hay)
  if (listed) {
    return {
      priceKey: listed.priceKey,
      defaultRate: String(listed.price),
      role: roleHint || listed.name,
      unit: listed.unit || '',
    }
  }
  const hit = SECTION_ALIASES.find((item) => item.test.test(hay) || item.test.test(size))
  if (hit) return hit
  const key = `custom_${slugId(size)}`
  return {
    priceKey: key,
    defaultRate: '5.00',
    role: roleHint || 'Steel member',
    custom: true,
  }
}

const scheduleRowKey = (row = {}) => {
  const mark = String(row.mark || '')
    .trim()
    .toLowerCase()
  // Keep distinct marks / grid lines (A vs B, C1 vs C2) as separate rows.
  return `${row.role}|${row.section}|${row.priceKey}|${mark}`
}

const addNumericFields = (a = '', b = '') => {
  const left = Number(a)
  const right = Number(b)
  if (Number.isFinite(left) && Number.isFinite(right) && (left || right)) {
    const sum = left + right
    return Number.isInteger(sum) ? String(sum) : String(Number(sum.toFixed(3)))
  }
  return b || a || ''
}

const flattenExtracted = (extracted = {}) => {
  const rows = []
  const pushGroup = (list, role) => {
    ;(list || []).forEach((item, index) => {
      const size = item.size || item.section || item.grade || 'Unknown'
      const mark = String(item.mark || '').trim()
      const qty = Number(item.qty) || 0
      const total =
        Number(item.total_m) ||
        (Number(item.length_m) && qty ? Number(item.length_m) * qty : 0) ||
        0
      const meta = matchSectionMeta(size, role)
      const isPlate = /plate/i.test(role) || /plate|200x200/i.test(size)
      const isBolt = /bolt/i.test(role) || /^m\d+/i.test(size)
      rows.push({
        id: `${slugId(role)}-${slugId(mark || size)}-${index}`,
        role: meta.role || role,
        mark,
        section: size,
        unit: isPlate ? 'kg' : isBolt ? 'qty' : 'm',
        qty: String(qty || ''),
        meters: String(total || ''),
        kgEach: isPlate ? '3.14' : '',
        priceKey: meta.priceKey,
        defaultRate: meta.defaultRate,
        custom: Boolean(meta.custom),
      })
    })
  }
  pushGroup(extracted.columns, 'Columns')
  pushGroup(extracted.rafters, 'Rafters')
  pushGroup(extracted.purlins, 'Purlins')
  pushGroup(extracted.girts, 'Girts')
  pushGroup(extracted.braces, 'Braces')
  pushGroup(extracted.plates, 'Plates')
  pushGroup(extracted.bolts, 'Bolts')
  ;(extracted.other || []).forEach((item, index) => {
    const size = item.size || 'Other'
    const mark = String(item.mark || '').trim()
    const meta = matchSectionMeta(size, item.role || 'Other')
    rows.push({
      id: `other-${slugId(mark || size)}-${index}`,
      role: item.role || meta.role,
      mark,
      section: size,
      unit: item.unit || 'm',
      qty: String(item.qty || ''),
      meters: String(item.total_m || ''),
      kgEach: '',
      priceKey: meta.priceKey,
      defaultRate: meta.defaultRate,
      custom: Boolean(meta.custom),
    })
  })
  return rows
}

export const mergeScheduleWithExtraction = (extracted, previousSchedule = [], { replace = false } = {}) => {
  const drawingType = extracted?.drawing_type || extracted?.drawingType || ''
  if (isRcColumnDrawingType(drawingType) || extracted?.rebar?.length || extracted?.storeys?.length) {
    const rc = buildRcColumnSchedule(extracted)
    return {
      schedule: rc.schedule,
      addedSections: rc.schedule.map((row) => row.section).filter(Boolean),
      pricingUpdates: rc.pricingUpdates,
      building: extracted?.building || null,
      gate: null,
      drawingType: 'rc_columns',
      source: extracted?.source || 'schedule_read',
      notes: rc.notes || extracted?.notes || '',
      rcMeta: {
        netSteelKg: rc.netSteelKg,
        concreteM3: rc.concreteM3,
        formworkM2: rc.formworkM2,
        floorHeightM: rc.floorHeightM,
        storeys: rc.storeys,
      },
    }
  }
  const extractedRows = flattenExtracted(extracted)
  if (!extractedRows.length) {
    return {
      schedule: replace ? [] : previousSchedule,
      addedSections: [],
      pricingUpdates: {},
      building: extracted?.building || null,
      gate: extracted?.gate || null,
      drawingType: extracted?.drawing_type || extracted?.drawingType || '',
      source: extracted?.source || 'schedule_read',
      notes: extracted?.notes || '',
    }
  }
  const byKey = new Map()
  if (!replace) {
    previousSchedule.forEach((row) => {
      byKey.set(scheduleRowKey(row), row)
    })
  }
  const addedSections = []
  const pricingUpdates = {}
  extractedRows.forEach((row) => {
    const key = scheduleRowKey(row)
    const prev = byKey.get(key)
    if (prev) {
      // Same mark + size again (e.g. two schedule tables): add totals, do not drop the first.
      byKey.set(key, {
        ...prev,
        ...row,
        id: prev.id || row.id,
        mark: row.mark || prev.mark || '',
        qty: addNumericFields(prev.qty, row.qty),
        meters: addNumericFields(prev.meters, row.meters),
        kgEach: row.kgEach || prev.kgEach || '',
      })
    } else {
      byKey.set(key, row)
      addedSections.push(row.section)
    }
    if (row.priceKey) pricingUpdates[row.priceKey] = row.defaultRate
  })
  return {
    schedule: [...byKey.values()],
    addedSections: [...new Set(addedSections)],
    pricingUpdates,
    building: extracted?.building || null,
    gate: extracted?.gate || null,
    drawingType: extracted?.drawing_type || extracted?.drawingType || '',
    source: extracted?.source || 'schedule_read',
    notes: extracted?.notes || '',
  }
}

/** Human-readable take-off script for the confirm step (linked to meta / template). */
export const formatDrawingScript = ({
  drawingType = '',
  jobType = '',
  roofLength = '',
  roofWidth = '',
  wallArea = '',
  foundationPads = '',
  gate = null,
  schedule = [],
  notes = '',
  name = '',
  client = '',
  confirmNotes = '',
  rcStoreys = null,
} = {}) => {
  if (jobType === 'rc_columns' || isRcColumnDrawingType(drawingType)) {
    return formatRcColumnScript({
      name,
      client,
      schedule,
      confirmNotes: confirmNotes || notes,
      rcStoreys,
    })
  }
  const lines = []
  const type = drawingType || (jobType === 'gate' ? 'gate' : 'steel_structure')
  lines.push(`Drawing type: ${type.replace(/_/g, ' ')}.`)
  if (jobType === 'gate') {
    lines.push(
      `Opening size: ${gate?.width || '—'} m wide × ${gate?.height || '—'} m high.`,
    )
    if (gate?.gateType) lines.push(`Gate type: ${gate.gateType}.`)
    if (gate?.design) lines.push(`Design: ${gate.design}.`)
  } else {
    lines.push(`Overall dimensions: ${roofLength || '—'} m × ${roofWidth || '—'} m.`)
    if (wallArea) lines.push(`Wall / cladding area: ${wallArea} sqm.`)
    if (foundationPads) lines.push(`Foundation pads: ${foundationPads}.`)
  }
  lines.push('')
  lines.push('Materials from this drawing:')
  const rows = schedule || []
  if (!rows.length && jobType !== 'gate') {
    lines.push('— No steel members listed yet.')
  }
  rows.forEach((row) => {
    const label = row.mark
      ? `${row.role || 'Member'} ${row.mark}: ${row.section || '—'}`
      : `${row.role || 'Member'}: ${row.section || '—'}`
    const bits = [label]
    if (row.qty !== '' && row.qty != null) bits.push(`qty ${row.qty}`)
    if (row.unit === 'm' || row.meters) bits.push(`${row.meters || '—'} m total`)
    if (row.unit === 'kg' || row.kgEach) bits.push(`${row.kgEach || '—'} kg each`)
    if (row.unit === 'qty' && !row.meters) bits.push('each')
    lines.push(`• ${bits.join(' · ')}`)
  })
  if (notes) {
    lines.push('')
    lines.push(`Reader notes: ${notes}`)
  }
  return lines.join('\n')
}

export const projectToExtraction = (project = {}) => {
  const buckets = {
    columns: [],
    rafters: [],
    purlins: [],
    girts: [],
    braces: [],
    plates: [],
    bolts: [],
    other: [],
  }
  const roleBucket = (role = '') => {
    const r = String(role).toLowerCase()
    if (/column|stanchion/.test(r)) return 'columns'
    if (/rafter|beam/.test(r)) return 'rafters'
    if (/purlin/.test(r)) return 'purlins'
    if (/girt|rail/.test(r)) return 'girts'
    if (/brace|angle|cleat/.test(r)) return 'braces'
    if (/plate|base/.test(r)) return 'plates'
    if (/bolt/.test(r)) return 'bolts'
    return 'other'
  }
  ;(project.schedule || []).forEach((row) => {
    const bucket = roleBucket(row.role)
    const mark = String(row.mark || '').trim()
    const qty = Number(row.qty) || 0
    const total_m = Number(row.meters) || 0
    const length_m = qty > 0 && total_m ? Number((total_m / qty).toFixed(3)) : 0
    if (bucket === 'plates') {
      buckets.plates.push({ mark, size: row.section, qty, thickness_mm: null })
      return
    }
    if (bucket === 'bolts') {
      buckets.bolts.push({ grade: '', size: row.section, qty })
      return
    }
    if (bucket === 'other') {
      buckets.other.push({
        role: row.role || 'Steel member',
        mark,
        size: row.section,
        qty,
        total_m: total_m || null,
        unit: row.unit || 'm',
      })
      return
    }
    buckets[bucket].push({ mark, size: row.section, qty, length_m, total_m })
  })
  return {
    drawing_type: project.drawingType || 'steel_structure',
    source: 'confirmed',
    building: {
      length_m: Number(project.roofLength) || null,
      width_m: Number(project.roofWidth) || null,
      height_m: null,
      name: project.name || project.drawingName || null,
    },
    gate: null,
    ...buckets,
    notes: project.confirmNotes || project.drawingScript || '',
  }
}

export const FAB_NATURE_PRICES_KEY = 'fortress-fab-nature-prices-v1'

export const drawingNatureKey = ({ drawingType = '', building = {}, schedule = [] } = {}) => {
  const L = Math.round((Number(building?.length_m) || Number(building?.roofLength) || 0) * 2) / 2
  const W = Math.round((Number(building?.width_m) || Number(building?.roofWidth) || 0) * 2) / 2
  const type = String(drawingType || 'steel')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '') || 'steel'
  const sections = (schedule || [])
    .map((row) => String(row.section || '').toLowerCase().replace(/\s+/g, ''))
    .filter(Boolean)
    .sort()
    .slice(0, 14)
    .join('|')
  return `${type}|${L}x${W}|${sections}`
}

export const loadNaturePrices = () => {
  if (typeof window === 'undefined') return []
  try {
    const rows = JSON.parse(storage.getItem(FAB_NATURE_PRICES_KEY) || '[]')
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}

export const saveNaturePrices = (rows) => {
  try {
    storage.setItem(FAB_NATURE_PRICES_KEY, JSON.stringify(rows.slice(0, 60)))
  } catch {
    /* ignore */
  }
}

export const findNaturePriceMemory = (natureKey, { drawingType = '', schedule = [] } = {}) => {
  const rows = loadNaturePrices()
  if (!rows.length) return null
  const exact = rows.find((row) => row.natureKey === natureKey)
  if (exact) return { ...exact, match: 'exact' }

  const type = String(drawingType || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
  const sections = new Set(
    (schedule || []).map((row) => String(row.section || '').toLowerCase().replace(/\s+/g, '')).filter(Boolean),
  )
  let best = null
  let bestScore = 0
  rows.forEach((row) => {
    const rowType = String(row.drawingType || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
    if (type && rowType && type !== rowType) return
    const known = (row.sections || []).map((s) => String(s).toLowerCase().replace(/\s+/g, ''))
    if (!known.length || !sections.size) return
    let hit = 0
    known.forEach((section) => {
      if (sections.has(section)) hit += 1
    })
    const score = hit / Math.max(known.length, sections.size)
    if (score > bestScore) {
      bestScore = score
      best = row
    }
  })
  if (best && bestScore >= 0.75) return { ...best, match: 'similar', score: bestScore }
  return null
}

export const rememberNaturePrices = ({
  natureKey,
  drawingType = '',
  label = '',
  pricing = {},
  schedule = [],
  building = null,
} = {}) => {
  if (!natureKey) return
  const sections = (schedule || []).map((row) => row.section).filter(Boolean)
  const entry = {
    natureKey,
    drawingType,
    label,
    pricing: { ...pricing },
    sections,
    building,
    at: Date.now(),
  }
  const next = [entry, ...loadNaturePrices().filter((row) => row.natureKey !== natureKey)]
  saveNaturePrices(next)
  return entry
}

export const updateMasterFromExtraction = (master, extracted, label = 'New drawing') => {
  const next = {
    ...emptyMasterTemplate(),
    ...master,
    patterns: { ...emptyMasterTemplate().patterns, ...(master?.patterns || {}) },
  }
  const known = new Set(next.patterns.known_sections || [])
  const rows = flattenExtracted(extracted)
  rows.forEach((row) => {
    if (row.section) known.add(row.section)
  })
  if (extracted?.columns?.[0]?.size) next.patterns.columns = extracted.columns[0].size
  if (extracted?.rafters?.[0]?.size) next.patterns.rafters = extracted.rafters[0].size
  if (extracted?.purlins?.[0]?.size) next.patterns.purlins = extracted.purlins[0].size
  if (extracted?.girts?.[0]?.size) next.patterns.girts = extracted.girts[0].size
  if (extracted?.braces?.[0]?.size) next.patterns.braces = extracted.braces[0].size
  next.patterns.has_steel_schedule = true
  next.patterns.has_base_plates = Boolean(extracted?.plates?.length || next.patterns.has_base_plates)
  next.patterns.known_sections = [...known]
  next.patterns.formula = 'Total_Material = SUM(length * price) * 1.10'
  next.learned_from = extracted?.building?.name || label || next.learned_from
  next.learned_count = (next.learned_count || 0) + 1
  next.extractions = [
    {
      at: Date.now(),
      label: next.learned_from,
      building: extracted?.building || null,
      sections: rows.map((row) => row.section),
    },
    ...(next.extractions || []).slice(0, 19),
  ]
  next.updatedAt = Date.now()
  saveMasterTemplate(next)
  return next
}

/**
 * Parse a drawing data URL. Large PDFs may be stored as a mime stub
 * (`data:application/pdf;base64,` with empty payload) plus a File / blob URL —
 * empty base64 is allowed so upload does not throw "Invalid drawing data".
 */
const splitDataUrl = (dataUrl) => {
  const raw = String(dataUrl || '').trim()
  const match = raw.match(/^data:([^;,]+(?:;charset=[^;,]+)?)(;base64)?,([\s\S]*)$/i)
  if (!match) throw new Error('Invalid drawing data')
  const mime = match[1]
  const isBase64 = Boolean(match[2])
  const payload = match[3] || ''
  return {
    mime,
    base64: isBase64 ? payload : '',
    stub: Boolean(isBase64 && !payload && /pdf/i.test(mime)),
  }
}

const requirePdfDrawingFile = (drawingFiles, index = 0) => {
  const file = drawingFiles?.[index]
  if (file instanceof File && file.size > 0) return file
  if (file && typeof file.size === 'number' && file.size > 0) return file
  const err = new Error('PDF drawing bytes are missing. Re-upload the plan and try again.')
  err.code = 'DRAWING_BYTES_MISSING'
  throw err
}

const visionExtractUrl = () => {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_VISION_API_URL) {
      return String(import.meta.env.VITE_VISION_API_URL)
    }
  } catch {
    /* ignore */
  }
  return apiUrl('/api/vision-extract')
}

const visionUploadUrl = () => {
  const url = visionExtractUrl()
  const uploadUrl = url.replace(/\/vision-extract(?=\?|$)/, '/vision-upload')
  if (uploadUrl === url) throw new Error('Vision upload endpoint is not configured.')
  return uploadUrl
}

const visionUploadChunkUrl = () => {
  const url = visionExtractUrl()
  const chunkUrl = url.replace(/\/vision-extract(?=\?|$)/, '/vision-upload-chunk')
  if (chunkUrl === url) throw new Error('Vision upload endpoint is not configured.')
  return chunkUrl
}

export const MAX_VISION_PDF_BYTES = 50 * 1024 * 1024
/** Gemini File API accepts one PDF up to this many pages. Past that, warn and do not send it. */
export const MAX_GEMINI_PDF_PAGES = 1000
/** Keeps the photo's data URL under the vision server's inline size cap. */
export const MAX_VISION_IMAGE_BYTES = 8 * 1024 * 1024
const VISION_PDF_CHUNK_BYTES = 4 * 1024 * 1024
const TESSERACT_PDF_PAGES = 4

const emptyVisionBuckets = () => ({
  columns: [],
  rafters: [],
  purlins: [],
  girts: [],
  braces: [],
  plates: [],
  bolts: [],
  other: [],
})

export const GEMINI_CONNECTION_MESSAGE = 'No connection to Fortress, check WiFi and upload again'
const BIG_PDF_BYTES = 1_500_000
/** A normal steel drawing is about 4 MB. Send the whole PDF up to 8 MB, not the first 4 pages. */
const WHOLE_PDF_BYTES = 8 * 1024 * 1024

/** A finished read that did not throw. The screen shows `warning` and stays open. */
export const visionWarningSchedule = (warning) => ({
  drawing_type: 'unknown',
  source: 'warning',
  warning: String(warning || 'This drawing could not be read. The app is still open.'),
  notes: String(warning || ''),
  building: { length_m: null, width_m: null, height_m: null, name: null },
  gate: null,
  ...emptyVisionBuckets(),
})

export const drawingLimitWarning = (file) => {
  if (!file || typeof file.size !== 'number') return ''
  const isPdf = /pdf/i.test(file.type || '') || /\.pdf$/i.test(file.name || '')
  if (isPdf && file.size > MAX_VISION_PDF_BYTES) {
    return 'This PDF is larger than 50 MB. Fortress stops there so the app does not crash. Split or compress the PDF, then upload again.'
  }
  if (!isPdf && file.size > MAX_VISION_IMAGE_BYTES) {
    return 'This photo is larger than 8 MB. Fortress reads photos up to 8 MB so the page stays open. Compress the image and upload again.'
  }
  return ''
}

const isCapacityError = (error, payload = null) => {
  const msg = String(error?.message || payload?.error || '')
  return (
    error?.status === 413 ||
    error?.code === 'FILE_TOO_LARGE' ||
    payload?.status === 413 ||
    /too large|50 MB|8 MB|1000 pages|fewer PDF pages|payload size|exceeds the maximum/i.test(msg)
  )
}

const friendlyReadError = (error) => {
  const msg = String(error?.message || '')
  if (/invalid code length|unexpected end of file|traineddata|gunzip/i.test(msg)) {
    return 'On-device reading could not open this drawing. Upload a clearer PDF or photo. The app is still open.'
  }
  if (isCapacityError(error)) return msg
  if (!msg || msg === 'Google unreachable' || msg === 'Vision server failed') {
    return 'Fortress could not read this drawing, and on-device reading could not finish it either. Try a smaller PDF or a clearer photo. The app is still open.'
  }
  return `${msg} The app is still open.`
}

const throwIfAborted = (signal) => {
  if (signal?.aborted) {
    const err = new Error('Drawing upload cancelled.')
    err.name = 'AbortError'
    throw err
  }
}

/**
 * Upload PDF bytes to Gemini via the Fortress server.
 * Returns { fileUri } on success, or { fallback: true } when Google is unreachable.
 */
export const uploadVisionPdf = async (file, { signal } = {}) => {
  if (!file || file.size <= 0 || file.size > MAX_VISION_PDF_BYTES) {
    throw new Error('PDFs must be between 1 byte and 50 MB.')
  }
  throwIfAborted(signal)

  if (!readOnline()) {
    return { fallback: true, reason: 'offline' }
  }

  let initResponse
  try {
    initResponse = await fetch(visionUploadUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: file.name,
        size: file.size,
        mimeType: 'application/pdf',
      }),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    return { fallback: true, reason: 'vision_server_unreachable' }
  }
  const initPayload = await initResponse.json().catch(() => ({}))
  if (initPayload?.fallback || initPayload?.error === 'Google unreachable') {
    return { fallback: true, reason: 'google_unreachable' }
  }
  if (!initResponse.ok || typeof initPayload.uploadToken !== 'string') {
    throw new Error(initPayload?.error || 'Could not prepare the PDF upload.')
  }

  let fileUri = ''
  for (let offset = 0; offset < file.size; offset += VISION_PDF_CHUNK_BYTES) {
    throwIfAborted(signal)
    const end = Math.min(offset + VISION_PDF_CHUNK_BYTES, file.size)
    const command = end === file.size ? 'upload, finalize' : 'upload'
    let uploadResponse
    try {
      uploadResponse = await fetch(visionUploadChunkUrl(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Fortress-Upload-Token': initPayload.uploadToken,
          'X-Goog-Upload-Offset': String(offset),
          'X-Goog-Upload-Command': command,
        },
        body: file.slice(offset, end),
        signal,
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      return { fallback: true, reason: 'chunk_unreachable' }
    }
    const uploadPayload = await uploadResponse.json().catch(() => ({}))
    if (uploadPayload?.fallback || uploadPayload?.error === 'Google unreachable') {
      return { fallback: true, reason: 'google_unreachable' }
    }
    if (!uploadResponse.ok) {
      throw new Error(uploadPayload?.error || 'Fortress could not upload a PDF chunk.')
    }
    if (command === 'upload, finalize') {
      fileUri = uploadPayload?.file?.uri || ''
    }
  }
  if (!fileUri) return { fallback: true, reason: 'missing_file_uri' }
  return { fileUri }
}

const dataUrlToPdfFile = (dataUrl, fileName) => {
  const { mime, base64, stub } = splitDataUrl(dataUrl)
  if (stub || !base64) {
    const err = new Error('PDF drawing bytes are missing. Re-upload the plan and try again.')
    err.code = 'DRAWING_BYTES_MISSING'
    throw err
  }
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new File([bytes], fileName || 'drawing.pdf', { type: mime || 'application/pdf' })
}

const blobToDataUrl = async (blob, mime) => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const step = 0x8000
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step))
  }
  return `data:${mime || blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
}

/** Phone photos are several megabytes. A 1600px JPEG is enough to read a schedule and returns in a few seconds. */
const shrinkImageDataUrl = (dataUrl, { maxEdge = 1800, quality = 0.84 } = {}) =>
  new Promise((resolve) => {
    if (typeof document === 'undefined' || !/^data:image\//i.test(String(dataUrl || ''))) {
      resolve(dataUrl)
      return
    }
    const image = new Image()
    image.onload = () => {
      const longest = Math.max(image.width || 1, image.height || 1)
      const scale = Math.min(1, maxEdge / longest)
      if (scale > 0.92 && String(dataUrl).length < 700_000) {
        resolve(dataUrl)
        return
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const context = canvas.getContext('2d', { alpha: false })
      if (context) {
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
      }
      resolve(canvas.toDataURL('image/jpeg', quality))
    }
    image.onerror = () => resolve(dataUrl)
    image.src = dataUrl
  })

const fortressDeviceId = () => {
  const key = 'fortress-device-id'
  try {
    const existing = window.localStorage.getItem(key)
    if (existing) return existing
    const created =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(key, created)
    return created
  } catch {
    return 'device'
  }
}

const postVisionExtract = async (visionInputs, { corrections = '', signal, bigPdf = false } = {}) => {
  const waitMs = bigPdf ? 85_000 : 55_000
  const timer = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(waitMs) : null
  const combined =
    signal && timer && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timer]) : signal || timer
  try {
    const response = await fetch(visionExtractUrl(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visionInputs,
        corrections: String(corrections || '').trim() || undefined,
        bigPdf: Boolean(bigPdf),
        deviceId: fortressDeviceId(),
      }),
      signal: combined || undefined,
    })
    const payload = await response.json().catch(() => ({}))
    if (payload?.code === 'FORTRESS_BUSY') {
      const busy = new Error(
        payload?.error || 'Fortress is busy reading other drawings. Wait a few seconds and upload again.',
      )
      busy.code = 'FORTRESS_BUSY'
      throw busy
    }
    if (response.status === 429 || payload?.code === 'RATE_LIMIT') {
      const retryAfterSec = Math.max(
        1,
        Number(payload?.retryAfterSec || response.headers.get('Retry-After') || 60),
      )
      const limited = new Error(
        payload?.error ||
          `You have reached 10 drawing uploads in one minute. Wait ${retryAfterSec} seconds, then you can upload again.`,
      )
      limited.code = 'RATE_LIMIT'
      limited.retryAfterSec = retryAfterSec
      throw limited
    }
    return { response, payload }
  } catch (error) {
    if (signal?.aborted) throw error
    if (timer?.aborted || error?.name === 'TimeoutError' || error?.code === 'GEMINI_TIMEOUT') {
      const timeout = new Error('Drawing read timed out')
      timeout.code = 'GEMINI_TIMEOUT'
      throw timeout
    }
    throw error
  }
}

const VISION_LIST_KEYS = [
  'columns',
  'rafters',
  'purlins',
  'girts',
  'braces',
  'plates',
  'bolts',
  'other',
  'rebar',
  'storeys',
  'columns_rc',
  'takeoff_trace',
]

/** Several drawings of one job become one take-off. Same members on a later sheet are kept. */
const mergeVisionSchedules = (parts) => {
  const good = parts.filter((part) => part && part.source !== 'warning')
  if (!good.length) return parts.find((part) => part?.source === 'warning') || parts[0]
  const merged = { ...good[0] }
  for (const key of VISION_LIST_KEYS) merged[key] = []
  const notes = []
  for (const part of good) {
    for (const key of VISION_LIST_KEYS) {
      if (Array.isArray(part[key])) merged[key].push(...part[key])
    }
    if (part.notes) notes.push(part.notes)
  }
  merged.notes = notes.filter(Boolean).join(' ')
  if (good.length > 1) {
    merged.notes = `${merged.notes} Read ${good.length} drawings as one take-off.`.trim()
  }
  return merged
}

/** Calls Fortress backend — Gemini API key never leaves the server. Limit: 10 drawings / min. */
export const extractSteelScheduleWithGemini = async (
  dataUrl,
  { corrections = '', dataUrls, visionInputs, drawingFiles, signal, onProgress } = {},
) => {
  throwIfAborted(signal)
  let sourceInputs =
    Array.isArray(visionInputs) && visionInputs.length
      ? visionInputs
      : (Array.isArray(dataUrls) && dataUrls.length ? dataUrls : [dataUrl])
          .filter(Boolean)
          .map((item) => ({ dataUrl: item }))
  if (Array.isArray(drawingFiles) && drawingFiles.length > sourceInputs.length) {
    sourceInputs = []
    for (const file of drawingFiles.slice(0, 8)) {
      const pdf = /pdf/i.test(file?.type || '') || /\.pdf$/i.test(file?.name || '')
      sourceInputs.push({
        dataUrl: pdf ? 'data:application/pdf;base64,' : await blobToDataUrl(file, file.type || 'image/jpeg'),
      })
    }
  }
  if (!sourceInputs.length || sourceInputs.length > 8) {
    throw new Error('Upload between 1 and 8 drawing files at a time.')
  }

  if (!readOnline()) {
    return visionWarningSchedule(GEMINI_CONNECTION_MESSAGE)
  }

  const groups = []
  for (let index = 0; index < sourceInputs.length; index += 1) {
    throwIfAborted(signal)
    const item = sourceInputs[index]
    if (item.fileUri) {
      if (!String(item.fileUri).startsWith('https://generativelanguage.googleapis.com/')) {
        throw new Error('Invalid uploaded drawing file.')
      }
      groups.push({ inputs: [item], bigPdf: true, note: '' })
      continue
    }
    const { mime, stub } = splitDataUrl(item.dataUrl)
    if (!/pdf/i.test(mime)) {
      const shrunk = await shrinkImageDataUrl(item.dataUrl)
      if (String(shrunk || '').length > 12_000_000) {
        return visionWarningSchedule(
          'This photo is too large for Fortress. Compress it to under 8 MB and upload again. The app is still open.',
        )
      }
      groups.push({ inputs: [{ dataUrl: shrunk }], bigPdf: false, note: '' })
      continue
    }

    const file = stub
      ? requirePdfDrawingFile(drawingFiles, index)
      : drawingFiles?.[index] || dataUrlToPdfFile(item.dataUrl, `drawing-${index + 1}.pdf`)
    const tooBig = drawingLimitWarning(file)
    if (tooBig) return visionWarningSchedule(tooBig)
    const bigPdf = file.size >= BIG_PDF_BYTES
    // Steel drawings are often about 4 MB. Send the whole file up to 8 MB.
    if (file.size > 0 && file.size <= WHOLE_PDF_BYTES) {
      groups.push({
        inputs: [{ dataUrl: await blobToDataUrl(file, 'application/pdf') }],
        bigPdf,
        note: '',
      })
      continue
    }
    const { pdfFirstPagesAsDataUrls } = await import('./pdfPageImages.js')
    const pageUrls = await pdfFirstPagesAsDataUrls(file, {
      maxPages: 4,
      scale: 1.4,
      maxEdge: 1800,
      quality: 0.84,
      signal,
    })
    if (!pageUrls.length) {
      if (file.size > 0 && file.size <= WHOLE_PDF_BYTES) {
        groups.push({
          inputs: [{ dataUrl: await blobToDataUrl(file, 'application/pdf') }],
          bigPdf,
          note: '',
        })
        continue
      }
      return visionWarningSchedule(
        'This PDF could not be opened for reading. Try a smaller or clearer file. The app is still open.',
      )
    }
    const pageInputs = pageUrls.map((pageUrl) => ({ dataUrl: pageUrl }))
    const note = pageUrls.truncated
      ? `The first ${pageUrls.length} pages were read. Later pages in this PDF were not included.`
      : ''
    groups.push({ inputs: pageInputs, bigPdf: true, note })
  }

  const readGroup = async (group) => {
    let response
    let payload
    try {
      ;({ response, payload } = await postVisionExtract(group.inputs, {
        corrections,
        signal,
        bigPdf: group.bigPdf,
      }))
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      if (error?.code === 'GEMINI_TIMEOUT' || error?.code === 'RATE_LIMIT' || error?.code === 'FORTRESS_BUSY') throw error
      const unreachable = new Error('Google unreachable')
      unreachable.code = 'GOOGLE_UNREACHABLE'
      unreachable.fallback = true
      throw unreachable
    }

    if (payload?.code === 'GEMINI_TIMEOUT') {
      const timeout = new Error(payload?.error || 'Drawing read timed out')
      timeout.code = 'GEMINI_TIMEOUT'
      throw timeout
    }
    if (shouldFallbackToTesseract(null, payload) || payload?.error === 'Fortress is unreachable' || payload?.error === 'Google unreachable') {
      const unreachable = new Error(payload?.error || 'Google unreachable')
      unreachable.code = payload?.code || (payload?.needsApiKey ? 'GEMINI_NOT_CONFIGURED' : 'GOOGLE_UNREACHABLE')
      unreachable.fallback = true
      unreachable.needsApiKey = Boolean(payload?.needsApiKey)
      throw unreachable
    }
    if (!response.ok) {
      if (isCapacityError(null, payload) || response.status === 413) {
        return visionWarningSchedule(
          payload?.error ||
            'This drawing is larger than Fortress can read in one go. Use a smaller photo or fewer PDF pages. The app is still open.',
        )
      }
      const err = new Error(payload?.error || 'Vision server failed')
      if (shouldFallbackToTesseract(err, payload)) {
        err.fallback = true
        err.code = payload?.code || 'GOOGLE_UNREACHABLE'
        err.needsApiKey = Boolean(payload?.needsApiKey)
      }
      throw err
    }
    if (!payload?.schedule) {
      return visionWarningSchedule(
        'Fortress did not return a take-off for this drawing. You can mark it as a gate or steel structure and continue. The app is still open.',
      )
    }
    if (group.note) {
      payload.schedule.notes = `${payload.schedule.notes || ''} ${group.note}`.trim()
    }
    return payload.schedule
  }

  const schedules = []
  const misses = []
  for (let index = 0; index < groups.length; index += 1) {
    throwIfAborted(signal)
    onProgress?.({ index, total: groups.length })
    try {
      const schedule = await readGroup(groups[index])
      if (schedule?.source === 'warning') {
        misses.push(schedule.warning)
        continue
      }
      schedules.push(schedule)
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      if (isGeminiConnectionFailure(error)) {
        if (!schedules.length) throw error
        misses.push(GEMINI_CONNECTION_MESSAGE)
        break
      }
      throw error
    }
  }

  if (!schedules.length) {
    return visionWarningSchedule(
      misses[0] ||
        'Fortress did not return a take-off for this drawing. You can mark it as a gate or steel structure and continue. The app is still open.',
    )
  }
  const merged = mergeVisionSchedules(schedules)
  if (misses.length) {
    merged.notes = `${merged.notes || ''} ${misses.join(' ')}`.trim()
    merged.warning = misses.join(' ')
  }
  return merged
}

/** Pull steel schedule rows from OCR / table text (Tesseract). */
export const parseSteelScheduleFromOcrText = (rawText = '') => {
  const text = String(rawText || '')
    .replace(/\r/g, '\n')
    .replace(/[×✕✖]/g, 'x')
    .replace(/[–—]/g, '-')
  const lines = text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)

  const buckets = {
    columns: [],
    rafters: [],
    purlins: [],
    girts: [],
    braces: [],
    plates: [],
    bolts: [],
    other: [],
  }

  const building = { length_m: null, width_m: null, height_m: null, name: null }
  const dimHit = text.match(
    /(?:span|size|building|footprint|overall)?\s*(\d+(?:\.\d+)?)\s*m\s*[x×]\s*(\d+(?:\.\d+)?)\s*m(?:\s*[x×]\s*(\d+(?:\.\d+)?)\s*m)?/i,
  )
  if (dimHit) {
    building.length_m = Number(dimHit[1]) || null
    building.width_m = Number(dimHit[2]) || null
    building.height_m = dimHit[3] ? Number(dimHit[3]) || null : null
  }
  const nameHit = text.match(/(?:project|building|workshop|carport|warehouse)[:\s-]+([A-Za-z0-9 /-]{3,40})/i)
  if (nameHit) building.name = nameHit[1].trim()

  const sectionRe =
    /\b((?:H|UB|UC|PFC|CHS|RHS|SHS|LC|L|EA|UA)\s*\d{2,3}(?:\s*[x×]\s*\d{2,3}(?:\s*[x×]\s*\d{1,2}(?:\.\d)?)?)?|\d{2,3}\s*[x×]\s*\d{2,3}(?:\s*[x×]\s*\d{1,2}(?:\.\d)?)?|Y\s*\d{1,2}|M\s*\d{1,2}(?:\s*(?:HD|8\.8))?)\b/i
  const numsRe = /(\d+(?:\.\d+)?)/g

  const roleFromHint = (line, size) => {
    const hay = `${line} ${size}`.toLowerCase()
    if (/column|col\b|stanchion/.test(hay) || /^h\s*\d/i.test(size) || /^ub|uc/i.test(size)) return 'columns'
    if (/rafter|beam|pfc/.test(hay)) return 'rafters'
    if (/purlin/.test(hay) || /lc\s*1[25]/i.test(size)) return 'purlins'
    if (/girt|rail/.test(hay) || /lc\s*100/i.test(size)) return 'girts'
    if (/brace|angle|cleat/.test(hay) || /^l\s*\d/i.test(size)) return 'braces'
    if (/plate|base\s*pl/.test(hay) || /\d+\s*[x×]\s*\d+\s*[x×]\s*\d+/i.test(size)) return 'plates'
    if (/bolt|m\s*\d{1,2}/i.test(hay) || /^m\s*\d/i.test(size)) return 'bolts'
    if (/^y\s*\d/i.test(size) || /rebar|column/.test(hay)) return 'other'
    const meta = matchSectionMeta(size, '')
    if (/column/i.test(meta.role)) return 'columns'
    if (/rafter/i.test(meta.role)) return 'rafters'
    if (/purlin/i.test(meta.role)) return 'purlins'
    if (/girt/i.test(meta.role)) return 'girts'
    if (/brace/i.test(meta.role)) return 'braces'
    if (/plate/i.test(meta.role)) return 'plates'
    if (/bolt/i.test(meta.role)) return 'bolts'
    return 'other'
  }

  lines.forEach((line) => {
    if (/steel schedule|material list|bill of|drawing no|rev\b|sheet\b/i.test(line) && !sectionRe.test(line)) {
      return
    }
    // Side-by-side schedule columns often OCR as one line with several sizes — parse every match.
    const sizeMatches = [...line.matchAll(new RegExp(sectionRe.source, 'gi'))]
    if (!sizeMatches.length) return
    sizeMatches.forEach((sizeMatch, matchIndex) => {
      const size = sizeMatch[1].replace(/\s+/g, ' ').trim()
      const start = sizeMatch.index
      const end = start + sizeMatch[0].length
      const nextStart = sizeMatches[matchIndex + 1]?.index ?? line.length
      const after = line.slice(end, nextStart)
      const before = line.slice(matchIndex === 0 ? 0 : sizeMatches[matchIndex - 1].index + sizeMatches[matchIndex - 1][0].length, start)
      // Only numbers after the section size (before the next size) are qty / length / total.
      const nums = [...after.matchAll(numsRe)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n))
      let qty = 0
      let length_m = 0
      let total_m = 0
      if (nums.length >= 3) {
        qty = nums[0]
        length_m = nums[1]
        total_m = nums[2]
      } else if (nums.length === 2) {
        qty = nums[0]
        total_m = nums[1]
        length_m = qty ? Number((total_m / qty).toFixed(3)) : 0
      } else if (nums.length === 1) {
        qty = nums[0]
      }
      const bucket = roleFromHint(`${before} ${after}`, size)
      const markHit =
        before.match(/\b(?:grid|line|col(?:umn)?|mark)?\s*([A-Z]{1,3}\d{0,3})\b/i) ||
        before.match(/\b([A-Z]{1,3}\d{0,3})\b/)
      const row = {
        mark: markHit ? String(markHit[1]).toUpperCase() : '',
        size,
        qty: qty || 0,
        length_m: length_m || 0,
        total_m: total_m || (qty && length_m ? qty * length_m : 0),
      }
      if (bucket === 'plates') {
        buckets.plates.push({
          mark: row.mark,
          size,
          qty: row.qty,
          thickness_mm: (size.match(/[x×]\s*(\d{1,2}(?:\.\d)?)\s*$/) || [])[1]
            ? Number((size.match(/[x×]\s*(\d{1,2}(?:\.\d)?)\s*$/) || [])[1])
            : null,
        })
        return
      }
      if (bucket === 'bolts') {
        buckets.bolts.push({ grade: /8\.8/i.test(size) ? '8.8' : /hd/i.test(size) ? 'HD' : '', size, qty: row.qty })
        return
      }
      if (bucket === 'other') {
        buckets.other.push({
          role: 'Steel member',
          mark: row.mark,
          size,
          qty: row.qty,
          total_m: row.total_m,
          unit: 'm',
        })
        return
      }
      buckets[bucket].push(row)
    })
  })

  const found =
    buckets.columns.length +
    buckets.rafters.length +
    buckets.purlins.length +
    buckets.girts.length +
    buckets.braces.length +
    buckets.plates.length +
    buckets.bolts.length +
    buckets.other.length

  const drawing_type = inferDrawingTypeFromText(text)

  if (!found) {
    if (GATE_DRAWING_TYPES.has(drawing_type)) {
      return {
        drawing_type,
        source: 'schedule_read',
        building,
        gate: {
          width_m: building.width_m || building.length_m,
          height_m: building.height_m,
          gate_type: null,
          design: /palisade/.test(text.toLowerCase())
            ? 'palisade'
            : /ibr|sheet|solid/.test(text.toLowerCase())
              ? 'solid'
              : /half/.test(text.toLowerCase())
                ? 'half'
                : null,
        },
        columns: [],
        rafters: [],
        purlins: [],
        girts: [],
        braces: [],
        plates: [],
        bolts: [],
        other: [],
        notes: 'Gate / burglar detected on-device. Confirm opening size, type, and design.',
      }
    }
    return visionWarningSchedule(
      'On-device reading could not find steel sizes in this drawing. Use a clearer photo of the schedule, or upload it again while online so Fortress can read it. The app is still open.',
    )
  }

  return {
    drawing_type: drawing_type === 'unknown' ? 'steel_structure' : drawing_type,
    source: 'schedule_read',
    building,
    gate: null,
    ...buckets,
    notes: 'Parsed on-device with Tesseract OCR (free). Check quantities against the drawing.',
  }
}

/** Browser ESM bundle + /public/tesseract assets — avoids Node worker → node-fetch → whatwg-url. */
const recognizeImagesWithTesseract = async (imageDataUrls, { signal } = {}) => {
  const { recognizeImagesWithTesseract: run } = await import('./tesseractOcr.js')
  return run(imageDataUrls, { signal })
}

/** Offline, a Gemini 503, or a read that timed out. Not a bad drawing. */
export const isGeminiConnectionFailure = (error, payload = null) => {
  if (error?.needsApiKey || error?.code === 'GEMINI_NOT_CONFIGURED' || payload?.needsApiKey) return false
  if (error?.code === 'GEMINI_TIMEOUT' || payload?.code === 'GEMINI_TIMEOUT') return true
  if (error?.code === 'GOOGLE_UNREACHABLE' || payload?.code === 'GOOGLE_UNREACHABLE') return true
  const status = Number(error?.status || payload?.status || 0)
  if (status === 503 || status === 504) return true
  const msg = String(error?.message || payload?.error || '')
  return /offline|unreachable|failed to fetch|network|timed out|timeout|\b503\b/i.test(msg)
}

/** True when Gemini/network failed in a way that on-device OCR can continue. */
export const shouldFallbackToTesseract = (error, payload = null) => {
  if (error?.code === 'GEMINI_TIMEOUT' || payload?.code === 'GEMINI_TIMEOUT') return true
  if (payload?.fallback || payload?.needsApiKey) return true
  if (error?.fallback || error?.code === 'GOOGLE_UNREACHABLE' || error?.code === 'GEMINI_NOT_CONFIGURED') {
    return true
  }
  const msg = String(error?.message || payload?.error || '')
  return /google unreachable|offline|vision server|fetch failed|not configured|GEMINI_API_KEY|no longer available|not found for API version|Failed to resolve module specifier|network|503|502|failed to fetch/i.test(
    msg,
  )
}

export const extractSteelScheduleWithTesseract = async (
  dataUrl,
  { drawingFiles, fingerprint = '', signal } = {},
) => {
  throwIfAborted(signal)
  const { mime, stub } = splitDataUrl(dataUrl)
  let text = ''
  let pageCount = 1
  let cacheKey = fingerprint

  if (/pdf/i.test(mime)) {
    const { fingerprintPdfBytes, pdfFirstPagesAsDataUrls } = await import('./pdfPageImages.js')
    const { readCachedPdfOcr, writeCachedPdfOcr } = await import('./pdfOcrCache.js')
    const file = stub
      ? requirePdfDrawingFile(drawingFiles, 0)
      : drawingFiles?.[0] || dataUrlToPdfFile(dataUrl, 'drawing.pdf')
    if (!cacheKey) cacheKey = await fingerprintPdfBytes(file)
    const cached = await readCachedPdfOcr(cacheKey)
    if (cached?.text) {
      text = cached.text
      pageCount = cached.pageCount || 2
    } else {
      const { pdfPageCount } = await import('./pdfPageImages.js')
      const totalPages = await pdfPageCount(file, { signal })
      const pages = await pdfFirstPagesAsDataUrls(file, { maxPages: TESSERACT_PDF_PAGES, signal })
      if (!pages.length) {
        return visionWarningSchedule(
          'On-device reading could not open this PDF. Upload a clearer file, or try again online so Fortress can read it. The app is still open.',
        )
      }
      pageCount = pages.length
      text = await recognizeImagesWithTesseract(pages, { signal })
      if (totalPages > TESSERACT_PDF_PAGES) {
        text = `${text}\n\n[Only the first ${TESSERACT_PDF_PAGES} of ${totalPages} pages were read on this device.]`
      }
      await writeCachedPdfOcr(cacheKey, { text, pageCount, source: 'tesseract' })
    }
  } else {
    if (stub || !dataUrl || dataUrl.endsWith('base64,')) {
      return visionWarningSchedule('Drawing image data is missing. Re-upload the plan and try again. The app is still open.')
    }
    text = await recognizeImagesWithTesseract([dataUrl], { signal })
  }

  if (!String(text || '').trim()) {
    return visionWarningSchedule(
      'On-device reading could not read any text from this drawing. Try a clearer photo, or upload again online so Fortress can read it. The app is still open.',
    )
  }

  const schedule = parseSteelScheduleFromOcrText(text)
  if (schedule?.source === 'warning') return schedule
  const pageNote =
    pageCount > 0 && /Only the first/.test(text)
      ? ` Only the first ${TESSERACT_PDF_PAGES} pages were read on this device.`
      : ''
  return {
    ...schedule,
    notes: `${schedule.notes || ''} On-device OCR (Tesseract) — same take-off logic as cloud vision; check quantities against the drawing.${pageNote}`.trim(),
    source: schedule.source || 'schedule_read',
    offline: true,
    warning: pageNote.trim() || undefined,
  }
}

const scheduleMemberCount = (schedule) =>
  ['columns', 'rafters', 'purlins', 'girts', 'braces', 'plates', 'bolts', 'other', 'rebar'].reduce(
    (sum, key) => sum + (Array.isArray(schedule?.[key]) ? schedule[key].length : 0),
    0,
  )

const rememberedSchedule = (memory, signature) => {
  if (!memory?.memory?.extraction) return null
  if (memory.hit === 'exact' || memory.hit === 'visual') {
    const sameFile = memory.hit === 'exact'
    return {
      ...memory.memory.extraction,
      source: sameFile ? 'memory_exact' : 'memory_visual',
      fromMemory: true,
      notes: sameFile
        ? 'This drawing is already in Fortress memory, so it was read without Gemini.'
        : 'Fortress memory recognised this sheet from a drawing it has already read. Gemini was not used.',
    }
  }
  if (memory.hit !== 'elements' || !signature?.text) return null
  const parsed = parseSteelScheduleFromOcrText(signature.text)
  if (!parsed || parsed.source === 'warning' || scheduleMemberCount(parsed) < 2) return null
  const lesson = memory.memory.corrections
    ? ` User correction kept in memory: ${memory.memory.corrections}`
    : ''
  return {
    ...parsed,
    source: 'memory_elements',
    fromMemory: true,
    notes: `Fortress memory recognised these elements from drawings it has already learned. Gemini was not used.${lesson}`.trim(),
  }
}

export const extractSteelSchedule = async (
  dataUrl,
  { provider = 'tesseract', corrections = '', drawingFiles, fingerprint, signal, onProgress } = {},
) => {
  const mode = provider === 'openai' ? 'gemini' : provider || 'tesseract'
  const limit = drawingLimitWarning(drawingFiles?.[0])
  if (limit) return visionWarningSchedule(limit)
  if (!readOnline()) return visionWarningSchedule(GEMINI_CONNECTION_MESSAGE)

  try {
    if (mode === 'tesseract') {
      return await extractSteelScheduleWithTesseract(dataUrl, { drawingFiles, fingerprint, signal })
    }
    let signature = null
    try {
      signature = await buildDrawingSignature({
        dataUrl,
        file: drawingFiles?.[0] || null,
        fingerprint,
      })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
    }
    if (!String(corrections || '').trim()) {
      const memory = await lookupDrawingMemory(signature || { fingerprint })
      const remembered = rememberedSchedule(memory, signature)
      if (remembered) return remembered
    }
    try {
      const schedule = await extractSteelScheduleWithGemini(dataUrl, { corrections, drawingFiles, signal, onProgress })
      if (schedule?.source !== 'warning' && (fingerprint || signature?.fingerprint)) {
        void rememberDrawingMemory({
          fingerprint: fingerprint || signature?.fingerprint,
          fileName: signature?.fileName || drawingFiles?.[0]?.name || '',
          visual: signature?.visual || [],
          tokens: signature?.tokens || [],
          extraction: schedule,
          corrections,
        })
      }
      return schedule
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      if (error?.code === 'FORTRESS_BUSY') {
        return visionWarningSchedule(
          error.message || 'Fortress is busy reading other drawings. Wait a few seconds and upload again. The app is still open.',
        )
      }
      if (error?.code === 'RATE_LIMIT') {
        const seconds = Math.max(1, Number(error.retryAfterSec) || 60)
        const schedule = visionWarningSchedule(
          error.message ||
            `You have reached 10 drawing uploads in one minute. Wait ${seconds} seconds, then you can upload again.`,
        )
        schedule.rateLimited = true
        schedule.retryAfterSec = seconds
        return schedule
      }
      if (isCapacityError(error)) return visionWarningSchedule(friendlyReadError(error))
      if (isGeminiConnectionFailure(error)) return visionWarningSchedule(GEMINI_CONNECTION_MESSAGE)
      // Missing key or a retired model can still use on-device Tesseract.
      if (shouldFallbackToTesseract(error)) {
        const schedule = await extractSteelScheduleWithTesseract(dataUrl, {
          drawingFiles,
          fingerprint,
          signal,
        })
        if (schedule?.source === 'warning') return schedule
        if (error?.needsApiKey || error?.code === 'GEMINI_NOT_CONFIGURED') {
          schedule.needsApiKey = true
          schedule.notes = `${schedule.notes || ''} Fortress cloud reading is not set up; OCR ran locally for now.`.trim()
        }
        return schedule
      }
      return visionWarningSchedule(friendlyReadError(error))
    }
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    return visionWarningSchedule(friendlyReadError(error))
  }
}

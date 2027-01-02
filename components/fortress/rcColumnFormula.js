import { buildBendingSchedule, formatBendingSchedule } from '@/lib/vision/bendingSchedule'
import { isRcDetailRead, isStrippedRcRead, rcReadFromGeneric } from '@/lib/vision/rcCropMerge'
import { averagePrice } from '@/lib/averagePrice'
import { RC_MISSING_ITEMS, calculateRcTakeoff } from '@/lib/vision/rcTakeoff'

/**
 * D01 / D02 — RC Column Layout & Fixing Details
 * Example: Shopping Mall & Lodges, Stand 5660 Kwekwe (LAD 100)
 *
 * Pricing build-up (Zim QS): Steel + Concrete + Formwork/Labour
 * Weight (kg) = Unit Weight × Length
 * Unit weight ≈ dia² / 162  (Y = High Yield Grade 410 Type 2)
 */

export const RC_COLUMN_DRAWING_TYPES = new Set([
  'rc_columns',
  'column_layout',
  'd01',
  'd02',
  'rc_column',
])

/** Unit weights kg/m from the drawing / physics (dia²/162). */
export const REBAR_UNIT_WEIGHT = {
  Y8: 0.395,
  Y10: 0.617,
  Y12: 0.888,
  Y16: 1.58,
  Y20: 2.469,
  Y25: 3.858,
  Y32: 6.313,
}

/** Default Zim retail / labour rates used in the Mhare shopping-mall example. */
export const RC_COLUMN_DEFAULT_RATES = {
  rebarPerKg: '1.25',
  rebarFixPerKg: '0.30',
  concreteC25PerM3: '140',
  formworkPerM2: '15',
  rcWasteFactor: '1.10',
  rcMarginPercent: '15',
}

/** Standard stock length contractors buy in Zim (except Y8 coils). */
export const REBAR_STOCK_LENGTH_M = 12

/**
 * Worked example — D02 actual quantities from all 4 floors (no wastage yet).
 * Lengths/weights are SUMS across Ground + First + Second + Roof tables.
 */
export const D02_EXAMPLE = {
  project: 'Shopping Mall & Lodges, Stand 5660 Kwekwe — Client Mr Mhare',
  sheet: 'LAD 100 · Scale 1:50 · A2',
  drawing: 'D02 - Column Layout & Fixing Details for Ground Floor to Roof',
  grids: 'A–L × 1–10',
  columnSizes: {
    main: '230x460',
    circular: 'D300',
    special: ['500x250', '460x230'],
  },
  concreteGrade: 'C20/25',
  coverMm: { columns: 40, bases: 50 },
  links: 'Y8 @ 180mm c/c',
  floorHeightM: 3.0,
  /**
   * Grand totals = sum of the 4 floor tables (before 10% wastage).
   * Y8 weight = 4137.5 × 0.395 = 1,634.6 kg (floor rows 586.2+379.1+326.2+343.1).
   */
  totals: {
    Y8: { totalLengthM: 4137.5, weightKg: 1634.6 },
    Y16: { totalLengthM: 2709.9, weightKg: 4282.3 },
    Y20: { totalLengthM: 219.6, weightKg: 542.1 },
    Y25: { totalLengthM: 148.2, weightKg: 571.8 },
    grandLengthM: 7215.2,
    grandWeightKg: 7030.8,
  },
  storeys: [
    {
      id: 'ground',
      label: 'Ground Floor',
      storey: 1,
      steelKg: 2708.3,
      rebar: [
        { size: 'Y8', unitWeight: 0.395, totalLengthM: 1483.7, weightKg: 586.2 },
        { size: 'Y16', unitWeight: 1.58, totalLengthM: 1065.6, weightKg: 1683.9 },
        { size: 'Y20', unitWeight: 2.469, totalLengthM: 112.8, weightKg: 278.5 },
        { size: 'Y25', unitWeight: 3.858, totalLengthM: 41.4, weightKg: 159.7 },
      ],
    },
    {
      id: 'first',
      label: 'First Floor',
      storey: 2,
      steelKg: 1546.8,
      rebar: [
        { size: 'Y8', unitWeight: 0.395, totalLengthM: 959.6, weightKg: 379.1 },
        { size: 'Y16', unitWeight: 1.58, totalLengthM: 647.1, weightKg: 1022.6 },
        { size: 'Y20', unitWeight: 2.469, totalLengthM: 22.2, weightKg: 54.8 },
        { size: 'Y25', unitWeight: 3.858, totalLengthM: 23.4, weightKg: 90.3 },
      ],
    },
    {
      id: 'second',
      label: 'Second Floor',
      storey: 3,
      steelKg: 1479.0,
      rebar: [
        { size: 'Y8', unitWeight: 0.395, totalLengthM: 825.7, weightKg: 326.2 },
        { size: 'Y16', unitWeight: 1.58, totalLengthM: 511.2, weightKg: 807.8 },
        { size: 'Y20', unitWeight: 2.469, totalLengthM: 66.6, weightKg: 164.4 },
        { size: 'Y25', unitWeight: 3.858, totalLengthM: 46.8, weightKg: 180.6 },
      ],
    },
    {
      id: 'roof',
      label: 'Roof',
      storey: 4,
      steelKg: 1296.8,
      rebar: [
        { size: 'Y8', unitWeight: 0.395, totalLengthM: 868.5, weightKg: 343.1 },
        { size: 'Y16', unitWeight: 1.58, totalLengthM: 486.0, weightKg: 768.0 },
        { size: 'Y20', unitWeight: 2.469, totalLengthM: 18.0, weightKg: 44.4 },
        { size: 'Y25', unitWeight: 3.858, totalLengthM: 36.6, weightKg: 141.2 },
      ],
    },
  ],
  /** Approx take-off assumptions used with the worked example. */
  assumedColumnCountPerFloor: 30,
  assumedMainSize: '230x460',
}

/** How many 12m stock bars (or Y8 coil kg) to buy for a total length. */
export const barsFromLength = (size, totalLengthM, { wasteFactor = 1 } = {}) => {
  const key = normalizeRebarSize(size)
  const length = money(totalLengthM) * (money(wasteFactor) || 1)
  const uw = unitWeightForSize(key)
  const weightKg = Number((length * uw).toFixed(1))
  if (key === 'Y8') {
    // Y8 is sold in coils in Zim — still show 12m-equivalent count for reference
    const eq12m = Math.ceil(length / REBAR_STOCK_LENGTH_M)
    const coils140 = Math.ceil(weightKg / 140)
    return {
      size: key,
      totalLengthM: Number(length.toFixed(1)),
      weightKg,
      stockBars12m: eq12m,
      buyBars12m: eq12m,
      coils140,
      soldAs: 'coil',
      label: `∼${coils140} coils (140kg) · ${eq12m} × 12m equiv.`,
    }
  }
  const exact = length / REBAR_STOCK_LENGTH_M
  const stockBars12m = Math.ceil(exact)
  const buyBars12m = Math.max(stockBars12m, Math.ceil(exact))
  return {
    size: key,
    totalLengthM: Number(length.toFixed(1)),
    weightKg,
    stockBars12m,
    buyBars12m,
    coils140: null,
    soldAs: '12m_bar',
    label: `${buyBars12m} bars × 12m`,
  }
}

/** Aggregate D02 example rebar across all floors (actual drawing totals). */
export const d02TotalsBySize = () => {
  const bySize = new Map()
  D02_EXAMPLE.storeys.forEach((storey) => {
    ;(storey.rebar || []).forEach((r) => {
      const prev = bySize.get(r.size) || {
        size: r.size,
        unitWeight: r.unitWeight || unitWeightForSize(r.size),
        totalLengthM: 0,
        weightKg: 0,
      }
      prev.totalLengthM = Number((prev.totalLengthM + money(r.totalLengthM)).toFixed(1))
      prev.weightKg = Number((prev.weightKg + money(r.weightKg)).toFixed(1))
      bySize.set(r.size, prev)
    })
  })
  // Prefer the published grand totals when present (avoids 0.1 kg float drift)
  Object.entries(D02_EXAMPLE.totals || {}).forEach(([size, row]) => {
    if (!/^Y\d+/.test(size) || !row) return
    bySize.set(size, {
      size,
      unitWeight: unitWeightForSize(size),
      totalLengthM: money(row.totalLengthM),
      weightKg: money(row.weightKg),
    })
  })
  return bySize
}

export const normalizeRebarSize = (raw = '') => {
  const t = String(raw || '')
    .toUpperCase()
    .replace(/\s+/g, '')
  const hit = t.match(/([YR])\s*(\d{1,2})/) || t.match(/^(\d{1,2})$/)
  if (!hit) return String(raw || '').toUpperCase()
  if (hit[1] === 'R' || hit[1] === 'Y') return `${hit[1]}${hit[2]}`
  return `Y${hit[1]}`
}

export const unitWeightForSize = (size = '') => {
  const key = normalizeRebarSize(size)
  if (REBAR_UNIT_WEIGHT[key] != null) return REBAR_UNIT_WEIGHT[key]
  const dia = Number(String(key).replace(/\D/g, ''))
  if (!(dia > 0)) return 0
  return Number(((dia * dia) / 162).toFixed(3))
}

export const weightFromLength = (size, lengthM) => {
  const uw = unitWeightForSize(size)
  const len = Number(lengthM) || 0
  return Number((uw * len).toFixed(1))
}

/** Parse column tag like `1C1 (230x460) 6Y16-4`. */
export const parseColumnTag = (tag = '') => {
  const text = String(tag || '').trim()
  const mark = (text.match(/^([0-9A-Z]+C[0-9A-Z]+)/i) || [])[1] || text.split(/\s+/)[0] || ''
  const size =
    (text.match(/\((\d+\s*[x×]\s*\d+|D\s*=?\s*\d+)\)/i) || [])[1]?.replace(/\s+/g, '') ||
    (text.match(/(\d+\s*[x×]\s*\d+)/i) || [])[1]?.replace(/\s*[x×]\s*/i, 'x') ||
    ''
  const bars = (text.match(/(\d+)\s*Y\s*(\d+)/i) || null)
  return {
    mark,
    size: size ? size.replace(/×/g, 'x').toUpperCase().replace(/^D=/i, 'D') : '',
    barCount: bars ? Number(bars[1]) : null,
    barSize: bars ? `Y${bars[2]}` : null,
    formRef: (text.match(/-\s*(\d+)\s*$/) || [])[1] || null,
    raw: text,
  }
}

export const parseColumnSectionMm = (size = '') => {
  const s = String(size || '')
    .toUpperCase()
    .replace(/\s+/g, '')
  const circ = s.match(/^D=?(\d+)/)
  if (circ) {
    const d = Number(circ[1]) / 1000
    return { kind: 'circular', widthM: d, depthM: d, diameterM: d }
  }
  const rect = s.match(/(\d+)\s*[X×]\s*(\d+)/)
  if (!rect) return null
  const a = Number(rect[1]) / 1000
  const b = Number(rect[2]) / 1000
  return { kind: 'rect', widthM: Math.min(a, b), depthM: Math.max(a, b) }
}

export const concreteVolumeM3 = (size, heightM, qty = 1) => {
  const sec = parseColumnSectionMm(size)
  const h = Number(heightM) || 0
  const n = Number(qty) || 0
  if (!sec || !(h > 0) || !(n > 0)) return 0
  if (sec.kind === 'circular') {
    const r = sec.diameterM / 2
    return Number((Math.PI * r * r * h * n).toFixed(3))
  }
  return Number((sec.widthM * sec.depthM * h * n).toFixed(3))
}

export const formworkAreaM2 = (size, heightM, qty = 1) => {
  const sec = parseColumnSectionMm(size)
  const h = Number(heightM) || 0
  const n = Number(qty) || 0
  if (!sec || !(h > 0) || !(n > 0)) return 0
  if (sec.kind === 'circular') {
    return Number((Math.PI * sec.diameterM * h * n).toFixed(2))
  }
  const peri = 2 * (sec.widthM + sec.depthM)
  return Number((peri * h * n).toFixed(2))
}

const money = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

/**
 * Build editable schedule rows for the fab wizard from a vision extract.
 * Missing drawing values stay empty. Do not fill another project's sizes or totals.
 */
const memberLabel = (kind, row = {}) => {
  const mark = row.mark || ''
  const level = row.level ? ` ${row.level}` : ''
  if (kind === 'base') return `Base ${mark}${level}`.trim()
  if (kind === 'column') return `Column ${mark}${level}`.trim()
  if (['beam', 'slab', 'wall'].includes(kind)) return `${kind[0].toUpperCase()}${kind.slice(1)} ${mark}${level}`.trim()
  return 'Staircase'
}

const sumFormula = (parts) => parts.map((part) => part.lengthM).join(' + ')

const totalRow = ({ id, role, group, unit, value, result, basis, conflicts = [], subtotal = false }) => {
  const concrete = group === 'concrete'
  const priceKey = concrete ? 'concreteC25PerM3' : 'formworkPerM2'
  const ids = new Set(result.parts.map((part) => part.memberId).filter(Boolean))
  const notes = result.status === 'CONFLICT' ? conflicts.filter((c) => !ids.size || ids.has(c.memberId)).map((c) => c.message).join(' ') : ''
  const breakdown = (result.groups || []).map((g) => `${g.label} ${g.volumeM3}`).join(' + ')
  return {
    id,
    role,
    mark: '',
    section: role,
    unit,
    qty: String(value),
    meters: String(value),
    priceKey,
    defaultRate: RC_COLUMN_DEFAULT_RATES[priceKey],
    group,
    rcEngine: true,
    rcMeta: { subtotal, total: !subtotal },
    basis,
    status: result.status,
    lengthFormula: sumFormula(result.parts),
    assumption: `${basis}. ${breakdown ? `${breakdown} = ${value} ${unit}.` : ''} ${notes}`.replace(/\s+/g, ' ').trim(),
    proof: result.parts.map((part) => `${part.label}: ${part.formula} = ${part.lengthM} ${unit}`).join('\n'),
    memberParts: result.parts,
  }
}

/** Template rows for an RC detail drawing. `edits` are the user's dimension changes. */
export const buildRcDetailSchedule = (extracted = {}, edits = {}) => {
  const input = isRcDetailRead(extracted) ? extracted : rcReadFromGeneric(extracted)
  const t = calculateRcTakeoff(input, edits)
  const schedule = []

  for (const m of t.members) {
    const { count, lengthM, widthM, heightM } = m.dims
    const part = t.concrete.parts.find((p) => p.memberId === m.id)
    const volume = part ? part.lengthM : Number((count * lengthM * widthM * heightM).toFixed(3))
    const formula = `${count} × ${lengthM} × ${widthM} × ${heightM}`
    const origin = m.edited
      ? 'Dimensions edited in this template.'
      : m.source === 'schedule'
        ? `Taken from the ${m.kind} schedule${m.toc || m.levelValue ? ` (level ${m.toc || m.levelValue})` : ''}.`
        : 'Taken from the detail on the drawing.'
    const assumption = [
      m.conflict ? m.conflict.message : '',
      m.heightIssue ? m.heightIssue.message : '',
      ...m.warnings.map((w) => `CONFLICT: ${w}`),
      m.assumed.length ? `Not found on the drawing, so Fortress assumed ${m.assumed.join(', ')}.` : '',
      m.kind === 'staircase' && m.flightCount > 1 ? `Length is the combined going of ${m.flightCount} flights.` : '',
      origin,
    ]
      .filter(Boolean)
      .join(' ')
    schedule.push({
      id: m.id,
      role: memberLabel(m.kind, m),
      mark: m.mark || '',
      section: `${m.length_mm}x${m.width_mm}x${m.depth_mm || m.height_mm}`,
      unit: 'm3',
      qty: String(count),
      meters: String(volume),
      kgEach: '',
      weightKg: '',
      group: 'member',
      rcEngine: true,
      rcMeta: { options: [...(m.conflict?.options || []), ...(m.heightIssue?.options || [])] },
      memberKind: m.kind,
      dimLengthM: lengthM,
      dimWidthM: widthM,
      dimHeightM: heightM,
      status: m.status,
      basis: 'Volume = count × length × width × height',
      lengthFormula: formula,
      assumption,
      proof: assumption,
      source: m.crop,
      memberParts: [{ id: `${m.id}-volume`, label: memberLabel(m.kind, m), formula, lengthM: volume, note: assumption }],
    })
  }

  const issues = [...t.conflicts, ...t.heightConflicts]
  if (t.members.length) {
    schedule.push(totalRow({ id: 'concrete-c25', role: 'Total concrete', group: 'concrete', unit: 'm3', value: t.concrete.volumeM3, result: t.concrete, basis: 'Total concrete = sum of all members (count × length × width × height)', conflicts: issues }))
    for (const f of t.formworkGroups) {
      schedule.push(totalRow({ id: f.id, role: f.label, group: 'formwork', unit: 'm2', value: f.areaM2, result: f, basis: f.basis, conflicts: issues, subtotal: true }))
    }
    schedule.push(totalRow({ id: 'formwork-total', role: 'Total formwork', group: 'formwork', unit: 'm2', value: t.formwork.areaM2, result: t.formwork, basis: 'Total formwork = sum of all formwork subtotals', conflicts: issues }))
  }

  let netSteelKg = 0
  for (const r of t.rebar) {
    const kgEach = unitWeightForSize(r.size)
    const weightKg = Number((r.lengthM * kgEach).toFixed(2))
    netSteelKg += weightKg
    const columnMain = r.parts.filter((p) => p.kind === 'column' && p.role === 'main').reduce((sum, p) => sum + p.lengthM, 0)
    schedule.push({
      id: `rebar-${r.size.toLowerCase()}`,
      role: `Rebar ${r.size}`,
      mark: r.size,
      section: r.size,
      unit: 'm',
      qty: String(weightKg),
      meters: String(r.lengthM),
      kgEach: String(kgEach),
      weightKg: String(weightKg),
      priceKey: 'rebarPerKg',
      defaultRate: RC_COLUMN_DEFAULT_RATES.rebarPerKg,
      group: 'steel',
      rcEngine: true,
      status: r.status,
      basis: 'Rebar length = bars per member × members × cut length (mm) / 1000',
      lengthFormula: sumFormula(r.parts),
      weightFormula: `${r.lengthM} × ${kgEach}`,
      assumption: `${r.assumed
        ? `${r.bars} bars. Cut lengths or counts that were not written are assumed from the member sizes, as shown in each formula.`
        : `${r.bars} bars with cut lengths from the drawing.`}${columnMain ? ` Includes ${Number(columnMain.toFixed(2))} m of column main bars.` : ''}${r.rangeM ? ` Range with ASSUMED bar extents: ${r.rangeM[0].toFixed(2)}–${r.rangeM[1].toFixed(2)} m.` : ''}`,
      proof: r.proofs.join('\n'),
      memberParts: r.parts,
    })
  }

  const missing = [...new Set([...(extracted.missing || []), ...RC_MISSING_ITEMS])].filter(
    (item) => !/storey height|roof overhang|link spacing|schedule vs detail|schedule total vs detail/i.test(item),
  )
  return {
    schedule,
    netSteelKg: Number(netSteelKg.toFixed(1)),
    concreteM3: t.concrete.volumeM3,
    formworkM2: t.formwork.areaM2,
    floorHeightM: 0,
    storeys: [],
    bendingSchedule: null,
    missing,
    errors: t.errors,
    checks: [...issues.map((c) => c.message), ...t.checks.map((c) => c.message)],
    warnings: [
      ...t.missingRebar.map((c) => ({ status: 'CONFLICT', message: c.message.replace(/^CONFLICT: /, '') })),
      ...t.conflicts.map((c) => ({ status: 'CONFLICT', memberId: c.memberId, message: c.message.replace(/^CONFLICT on /, '') })),
      ...t.heightConflicts.map((c) => ({ status: 'CONFLICT', memberId: c.memberId, message: c.message.replace(/^CONFLICT on /, '') })),
      ...t.checks.filter((c) => c.kind === 'totals' || (c.kind === 'height' && !c.ok)).map((c) => ({ status: 'WARNING', message: c.message.replace(/^Warning: /, '') })),
    ],
    conflictDefault: t.conflicts.some((c) => c.values) ? t.defaultChoice : '',
    pricingUpdates: { ...RC_COLUMN_DEFAULT_RATES },
    notes: extracted?.notes || (missing.length ? `Missing on this drawing: ${missing.join(', ')}.` : ''),
  }
}

/** Whole-sheet RC reads with members but no printed totals go through the same engine. */
const genericNeedsEngine = (extracted = {}) => {
  const bars = Array.isArray(extracted?.bar_marks) ? extracted.bar_marks : []
  if (bars.some((bar) => Number(bar.cutting_mm) > 0 && Number(bar.qty) > 0)) return false
  if (extracted?.rebar?.length || extracted?.storeys?.length) return false
  if (Number(extracted?.concrete?.volume_m3) > 0) return false
  return Boolean(bars.length || extracted?.columns_rc?.length || extracted?.rc_columns?.length || extracted?.bases?.length)
}

export const buildRcColumnSchedule = (extracted = {}, edits = {}) => {
  if ((isRcDetailRead(extracted) && !isStrippedRcRead(extracted)) || genericNeedsEngine(extracted)) {
    return buildRcDetailSchedule(extracted, edits)
  }
  const bending = extracted?.bar_marks?.length ? buildBendingSchedule(extracted) : null
  const recognisedBars = Array.isArray(extracted?.bar_marks) ? extracted.bar_marks : []
  if (bending) {
    extracted = {
      ...extracted,
      rebar: bending.sizes.map((size) => ({
        size: size.size,
        unit_weight: size.unitWeight,
        total_length_m: size.lengthM,
        weight_kg: size.weightKg,
      })),
      storeys: bending.storeys.map((storey) => ({
        id: storey.label,
        label: storey.label,
        steel_kg: storey.weightKg,
        rebar: [],
      })),
    }
  }
  const floorHeight =
    money(extracted?.building?.height_m) ||
    money(extracted?.floor_height_m) ||
    0
  const missing = [...(Array.isArray(extracted?.missing) ? extracted.missing : [])]
  if (!(floorHeight > 0) && !missing.includes('storey height')) missing.push('storey height')
  if (!(money(extracted?.link_spacing_mm) > 0) && !missing.includes('link spacing')) missing.push('link spacing')
  if (!(money(extracted?.cover_mm) > 0) && !missing.includes('cover')) missing.push('cover')

  const storeys = Array.isArray(extracted?.storeys) && extracted.storeys.length
    ? extracted.storeys
    : null

  const rebarFromExtract = []
  /** Read Size / Unit Weight / Total Length / Weight from the drawing take-off table. */
  const pushRebar = (item, storeyLabel = '') => {
    const size = normalizeRebarSize(item.size || item.bar_size || item.grade)
    const uw =
      money(item.unit_weight) || money(item.unitWeight) || unitWeightForSize(size)
    // Prefer TOTAL length fields — ignore tiny "unit weight" values mistaken as length.
    let lengthM =
      money(item.total_length_m) ||
      money(item.totalLengthM) ||
      money(item.total_m) ||
      0
    if (!(lengthM > 0)) {
      const single = money(item.length_m) || money(item.lengthM) || 0
      const qtyBars = money(item.qty) || money(item.quantity) || 0
      // length_m ≈ unit weight (e.g. 0.395) is NOT a bar length
      if (single > 1 || (single > 0 && qtyBars > 1)) {
        lengthM = single * (qtyBars > 0 ? qtyBars : 1)
      }
    }
    // PRIMARY: Weight column on the drawing (T.Weight / Weight kg). Do not invent over it.
    let weightKg = money(item.weight_kg) || money(item.weightKg) || money(item.weight) || 0
    const weightFromDrawing = weightKg > 0
    // Fallback only when the Weight cell was blank/unreadable
    if (!weightFromDrawing && lengthM > 0 && uw > 0) {
      weightKg = Number((uw * lengthM).toFixed(1))
    } else if (weightFromDrawing && !(lengthM > 0) && uw > 0) {
      lengthM = Number((weightKg / uw).toFixed(1))
    }
    if (!(weightKg > 0) && !(lengthM > 0)) return
    rebarFromExtract.push({
      size,
      unitWeight: uw,
      totalLengthM: lengthM,
      weightKg,
      weightFromDrawing,
      storey: storeyLabel || item.storey || item.floor || '',
    })
  }

  if (Array.isArray(extracted?.rebar) && extracted.rebar.length) {
    extracted.rebar.forEach((item) => pushRebar(item))
  } else if (recognisedBars.length && !bending) {
    recognisedBars.forEach((bar) => {
      const size = normalizeRebarSize(bar.size)
      if (!size) return
      rebarFromExtract.push({
        size,
        unitWeight: unitWeightForSize(size),
        totalLengthM: 0,
        weightKg: 0,
        weightFromDrawing: false,
        storey: bar.storey || bar.location || '',
        mark: bar.mark,
        qty: bar.qty,
        spacing_mm: bar.spacing_mm,
        role: bar.role,
      })
    })
  } else if (storeys) {
    storeys.forEach((storey) => {
      ;(storey.rebar || []).forEach((item) => pushRebar(item, storey.label || storey.id || ''))
    })
  }

  // Aggregate by bar size — sum Weight and Length from every floor table on the sheet.
  const bySize = new Map()
  const addInto = (r) => {
    const size = normalizeRebarSize(r.size)
    const uw = money(r.unitWeight) || unitWeightForSize(size)
    let addLen = money(r.totalLengthM)
    let addKg = money(r.weightKg)
    const fromDrawing = Boolean(r.weightFromDrawing) && addKg > 0
    // Keep drawing Weight; only fill missing side from the other
    if (addKg > 0 && !(addLen > 0) && uw > 0) addLen = Number((addKg / uw).toFixed(1))
    if (addLen > 0 && !(addKg > 0) && uw > 0) addKg = Number((uw * addLen).toFixed(1))
    if (!(addLen > 0) && !(addKg > 0) && !r.mark) return
    const prev = bySize.get(size) || {
      size,
      unitWeight: uw,
      totalLengthM: 0,
      weightKg: 0,
      weightFromDrawing: false,
      marks: [],
    }
    prev.unitWeight = uw
    prev.totalLengthM = Number((prev.totalLengthM + addLen).toFixed(1))
    prev.weightKg = Number((prev.weightKg + addKg).toFixed(1))
    prev.weightFromDrawing = prev.weightFromDrawing || fromDrawing
    if (r.mark) prev.marks.push(r)
    bySize.set(size, prev)
  }

  rebarFromExtract.forEach(addInto)

  // Fill only missing length or weight — never overwrite a Weight read from the drawing table
  bySize.forEach((row, size) => {
    const uw = row.unitWeight || unitWeightForSize(size)
    if (row.weightKg > 0 && !(row.totalLengthM > 0) && uw > 0) {
      row.totalLengthM = Number((row.weightKg / uw).toFixed(1))
    } else if (!(row.weightKg > 0) && row.totalLengthM > 0 && uw > 0) {
      row.weightKg = Number((uw * row.totalLengthM).toFixed(1))
    }
    row.unitWeight = uw
    bySize.set(size, row)
  })

  const netSteelKg = [...bySize.values()].reduce((s, r) => s + r.weightKg, 0)
  const wasteFactor = money(RC_COLUMN_DEFAULT_RATES.rcWasteFactor) || 1.1

  // Concrete + formwork from the drawing, or from column sizes and height on THIS extract
  let concreteM3 = money(extracted?.concrete?.volume_m3)
  let formworkM2 = money(extracted?.formwork?.area_m2)
  const height = floorHeight
  const colList = extracted?.columns_rc || extracted?.rc_columns || []
  if ((!concreteM3 || !formworkM2) && Array.isArray(colList) && colList.length) {
    colList.forEach((col) => {
      const size = col.size || ''
      const qty = money(col.qty) || 1
      const h = money(col.height_m) || height
      if (!size || !(h > 0)) return
      concreteM3 += concreteVolumeM3(size, h, qty)
      formworkM2 += formworkAreaM2(size, h, qty)
    })
  }
  for (const base of extracted?.bases || []) {
    const lengthM = Number(base.length_mm) / 1000
    const widthM = Number(base.width_mm) / 1000
    const depthM = Number(base.depth_mm) / 1000
    const qty = money(base.qty)
    if (!(lengthM > 0 && widthM > 0 && depthM > 0 && qty > 0)) continue
    if (!money(extracted?.concrete?.volume_m3)) concreteM3 += lengthM * widthM * depthM * qty
    if (!money(extracted?.formwork?.area_m2)) formworkM2 += 2 * (lengthM + widthM) * depthM * qty
  }
  concreteM3 = Number(concreteM3.toFixed(3))
  formworkM2 = Number(formworkM2.toFixed(2))

  const storeyLines =
    storeys?.map((s) => ({
      id: s.id || s.label,
      label: s.label || s.id,
      steelKg: money(s.steel_kg || s.steelKg),
      rebar: (s.rebar || []).map((r) => ({
        size: normalizeRebarSize(r.size),
        totalLengthM: money(r.total_length_m || r.totalLengthM),
        weightKg: money(r.weight_kg || r.weightKg),
      })),
    })) || []

  const schedule = [...bySize.values()]
    .sort((a, b) => Number(String(a.size).replace(/\D/g, '')) - Number(String(b.size).replace(/\D/g, '')))
    .map((r) => {
      // Buy bars from drawing length when present; else from weight ÷ kg/m
      const lengthForBuy =
        r.totalLengthM > 0
          ? r.totalLengthM
          : r.unitWeight > 0
            ? r.weightKg / r.unitWeight
            : 0
      const netBuy = barsFromLength(r.size, lengthForBuy, { wasteFactor: 1 })
      const withWaste = barsFromLength(r.size, lengthForBuy, { wasteFactor })
      // Order kg prefers drawing Weight × wastage
      const orderKg = Number((r.weightKg * wasteFactor).toFixed(1))
      return {
        id: `rebar-${r.size.toLowerCase()}`,
        role: `Rebar ${r.size} (all floors)`,
        mark: netBuy.label,
        section: r.size,
        unit: 'kg',
        qty: String(r.weightKg),
        meters: String(r.totalLengthM),
        kgEach: String(r.unitWeight),
        weightKg: String(r.weightKg),
        weightFromDrawing: Boolean(r.weightFromDrawing),
        bars12m: String(netBuy.buyBars12m),
        orderKg: String(orderKg),
        orderBars12m: String(withWaste.buyBars12m),
        orderLabel: withWaste.label,
        priceKey: 'rebarPerKg',
        defaultRate: RC_COLUMN_DEFAULT_RATES.rebarPerKg,
        group: 'steel',
        lengthFormula: bending?.sizes.find((size) => size.size === r.size)?.marksFormula || '',
        weightFormula: bending?.sizes.find((size) => size.size === r.size)?.weightFormula || '',
        status: r.totalLengthM > 0 ? 'CALCULATED' : 'ASSUMED',
        proof: (r.marks || []).map((mark) => `${mark.mark} @ ${mark.storey || mark.location || 'drawing'}`).join('; '),
        assumption:
          r.totalLengthM > 0
            ? ''
            : `${r.size} is recognised on the drawing. The cutting length was not written, so Fortress has not turned the spacing into a length.`,
        memberParts: (bending?.marks || [])
          .filter((mark) => mark.size === r.size)
          .map((mark, index) => ({
            id: `rebar-${r.size.toLowerCase()}-${index}`,
            label: `${mark.storey} mark ${mark.mark} ${mark.role}: ${mark.lengthFormula} = ${mark.lengthM.toFixed(2)} m`,
            lengthM: mark.lengthM,
          }))
          .concat(
            r.totalLengthM > 0
              ? []
              : (r.marks || []).map((mark, index) => ({
                  id: `rebar-${r.size.toLowerCase()}-mark-${index}`,
                  label: `${mark.storey || ''} ${mark.mark || ''} ${mark.role || ''}`.trim(),
                  lengthM: 0,
                })),
          ),
      }
    })

  for (const base of extracted?.bases || []) {
    const lengthM = Number(base.length_mm) / 1000
    const widthM = Number(base.width_mm) / 1000
    const depthM = Number(base.depth_mm) / 1000
    const volume = lengthM > 0 && widthM > 0 && depthM > 0 ? Number((lengthM * widthM * depthM * (Number(base.qty) || 0)).toFixed(3)) : 0
    schedule.push({
      id: `base-${String(base.mark || 'base').toLowerCase()}`,
      role: `Base ${base.mark || ''}`.trim(),
      mark: base.mark || '',
      section: `${base.length_mm || ''}x${base.width_mm || ''}x${base.depth_mm || ''}`,
      unit: 'm3',
      qty: String(base.qty || ''),
      meters: String(volume),
      kgEach: '',
      weightKg: '',
      group: 'member',
      status: 'CALCULATED',
      assumption: `${base.qty || 0} × ${lengthM} × ${widthM} × ${depthM} = ${volume} m3 from the written base size.`,
    })
  }
  for (const column of extracted?.columns_rc || []) {
    schedule.push({
      id: `column-${String(column.mark || 'column').toLowerCase()}-${schedule.length}`,
      role: `Column ${column.mark || ''}`.trim(),
      mark: column.mark || '',
      section: column.size || '',
      unit: 'qty',
      qty: String(column.qty || ''),
      meters: '',
      kgEach: '',
      weightKg: '',
      group: 'member',
      status: 'CONFIRMED',
      assumption: `${column.qty || 0} columns, size ${column.size || 'not written'}. ${column.bars || ''}`.trim(),
    })
  }
  if (extracted?.stairs?.flights?.length || extracted?.stairs?.count) {
    schedule.push({
      id: 'staircase',
      role: 'Staircase',
      mark: '',
      section: extracted.stairs.waist_mm ? `waist ${extracted.stairs.waist_mm} mm` : '',
      unit: 'qty',
      qty: String(extracted.stairs.count || ''),
      meters: '',
      kgEach: '',
      weightKg: '',
      group: 'member',
      status: 'CONFIRMED',
      assumption: `${extracted.stairs.count || ''} staircases. ${extracted.stairs.risers || ''} risers, ${extracted.stairs.treads || ''} treads, waist ${extracted.stairs.waist_mm || ''} mm.`.trim(),
    })
  }

  schedule.push({
    id: 'concrete-c25',
    role: extracted?.concrete?.grade ? `Concrete ${extracted.concrete.grade}` : 'Concrete',
    mark: '',
    section: extracted?.concrete?.grade || '',
    unit: 'm3',
    qty: String(concreteM3),
    meters: '',
    kgEach: '',
    weightKg: '',
    priceKey: 'concreteC25PerM3',
    defaultRate: RC_COLUMN_DEFAULT_RATES.concreteC25PerM3,
    group: 'concrete',
  })

  schedule.push({
    id: 'formwork-cols',
    role: 'Formwork',
    mark: '',
    section: 'Column formwork',
    unit: 'm2',
    qty: String(formworkM2),
    meters: '',
    kgEach: '',
    weightKg: '',
    priceKey: 'formworkPerM2',
    defaultRate: RC_COLUMN_DEFAULT_RATES.formworkPerM2,
    group: 'formwork',
  })

  return {
    schedule,
    netSteelKg: Number(netSteelKg.toFixed(1)),
    concreteM3,
    formworkM2,
    floorHeightM: height,
    storeys: storeyLines,
    bendingSchedule: bending,
    missing,
    pricingUpdates: { ...RC_COLUMN_DEFAULT_RATES },
    notes:
      extracted?.notes ||
      (missing.length ? `Missing on this drawing: ${missing.join(', ')}.` : ''),
  }
}

export const formatRcColumnScript = (project = {}) => {
  if (project.bendingSchedule?.marks?.length) return formatBendingSchedule(project.bendingSchedule)
  const lines = []
  lines.push('Drawing type: RC column layout & fixing details (D01 / D02).')
  lines.push('Pricing: Steel + Concrete + Formwork (Zim QS build-up).')
  lines.push('Formula: Weight (kg) = Unit Weight × Length  ·  Unit weight ≈ dia²/162.')
  lines.push('Lengths below are TOTALS for all floors (Ground→Roof), not a single bar.')
  if (project.name || project.client) {
    lines.push(`Project: ${project.name || '—'}${project.client ? ` · Client ${project.client}` : ''}.`)
  }
  lines.push('')
  lines.push('Per floor (weight):')
  const storeys = project.rcStoreys?.length ? project.rcStoreys : []
  let steelSum = 0
  storeys.forEach((s) => {
    const kg = money(s.steelKg ?? s.steel_kg)
    steelSum += kg
    if (kg > 0) lines.push(`• ${s.label || s.id}: ${kg.toLocaleString()} kg`)
  })
  lines.push('')
  lines.push('TOTAL FOR ALL FLOORS (drawing — no wastage yet):')
  let lengthSum = 0
  ;(project.schedule || [])
    .filter((row) => row.group === 'steel' || /^Y\d+/i.test(row.section))
    .forEach((row) => {
      const len = money(row.meters)
      const kg = money(row.qty || row.weightKg)
      lengthSum += len
      const bars = row.bars12m || barsFromLength(row.section, len).buyBars12m
      lines.push(
        `• ${row.section}: ${len.toLocaleString()} m · ${kg.toLocaleString()} kg · buy ${row.mark || `${bars} × 12m`}`,
      )
    })
  if (steelSum > 0 || lengthSum > 0) {
    lines.push(
      `• GRAND TOTAL: ${lengthSum ? `${lengthSum.toLocaleString()} m · ` : ''}${steelSum.toLocaleString()} kg`,
    )
  }
  lines.push('')
  lines.push('Order with 10% wastage/laps:')
  ;(project.schedule || [])
    .filter((row) => row.group === 'steel' || /^Y\d+/i.test(row.section))
    .forEach((row) => {
      lines.push(
        `• ${row.section}: ${row.orderKg || '—'} kg · ${row.orderLabel || row.orderBars12m || '—'}`,
      )
    })
  const orderKg = (project.schedule || [])
    .filter((row) => row.group === 'steel')
    .reduce((sum, row) => sum + money(row.orderKg), 0)
  if (orderKg > 0) lines.push(`• Total to order ≈ ${orderKg.toLocaleString()} kg`)
  lines.push('')
  lines.push('Concrete & formwork:')
  ;(project.schedule || []).forEach((row) => {
    if (row.group === 'concrete' || /concrete/i.test(row.role)) {
      lines.push(`• Concrete ${row.section}: ${row.qty} m³`)
    } else if (row.rcMeta?.subtotal) {
      lines.push(`• ${row.role}: ${row.qty} m²`)
    } else if (row.group === 'formwork' || /formwork/i.test(row.role)) {
      lines.push(`• Formwork: ${row.qty} m²`)
    }
  })
  if (project.confirmNotes) {
    lines.push('')
    lines.push(`Reader notes: ${project.confirmNotes}`)
  }
  return lines.join('\n')
}

/**
 * Refresh buy/order labels. Prefer Weight from the drawing table (qty/weightKg).
 * Only recompute weight from length × kg/m when weight is blank or caller asks.
 */
export const refreshRcSteelRow = (row = {}, wasteFactor = 1.1, { recomputeWeight = false } = {}) => {
  const size = normalizeRebarSize(row.section || row.size)
  const uw = money(row.kgEach) || unitWeightForSize(size)
  let lengthM = money(row.meters)
  let weightKg = money(row.qty || row.weightKg)
  const fromDrawing = Boolean(row.weightFromDrawing) && weightKg > 0 && !recomputeWeight
  if (recomputeWeight && lengthM > 0 && uw > 0) {
    weightKg = Number((uw * lengthM).toFixed(1))
  } else if (weightKg > 0 && !(lengthM > 0) && uw > 0) {
    lengthM = Number((weightKg / uw).toFixed(1))
  } else if (!(weightKg > 0) && lengthM > 0 && uw > 0) {
    weightKg = Number((uw * lengthM).toFixed(1))
  }
  const lengthForBuy = lengthM > 0 ? lengthM : uw > 0 ? weightKg / uw : 0
  const netBuy = barsFromLength(size, lengthForBuy, { wasteFactor: 1 })
  const withWaste = barsFromLength(size, lengthForBuy, { wasteFactor })
  const orderKg = Number((weightKg * (money(wasteFactor) || 1.1)).toFixed(1))
  return {
    ...row,
    section: size || row.section,
    kgEach: String(uw),
    meters: String(lengthM || ''),
    qty: String(weightKg || ''),
    weightKg: String(weightKg || ''),
    weightFromDrawing: fromDrawing || Boolean(row.weightFromDrawing),
    bars12m: String(netBuy.buyBars12m),
    mark: netBuy.label,
    orderKg: String(orderKg),
    orderBars12m: String(withWaste.buyBars12m),
    orderLabel: withWaste.label,
    group: row.group || 'steel',
    unit: 'kg',
  }
}

/**
 * QS quote: Steel supply (+10% waste) + steel fixing labour + concrete + formwork + contractor %.
 */
export const rcColumnQuote = (project, pricing = {}) => {
  if (!project || project.jobType !== 'rc_columns') return null

  const wasteFactor = money(pricing.rcWasteFactor) || 1.1
  const marginPercent =
    money(project.marginPercent) || money(pricing.rcMarginPercent) || money(pricing.marginPercent) || 15
  const rebarRate = averagePrice(pricing.rebarPerKg) || 1.25
  const fixRate = averagePrice(pricing.rebarFixPerKg) || 0.3
  const concRate = averagePrice(pricing.concreteC25PerM3) || 140
  const formRate = averagePrice(pricing.formworkPerM2) || 15

  const steelRows = (project.schedule || [])
    .filter((row) => row.group === 'steel' || (/^Y\d+/i.test(row.section) && row.unit === 'kg'))
    .map((row) => refreshRcSteelRow(row, wasteFactor))
  const concreteRow = (project.schedule || []).find(
    (row) => row.group === 'concrete' || /concrete/i.test(row.role),
  )
  const formRow = (project.schedule || []).find(
    (row) => !row.rcMeta?.subtotal && (row.group === 'formwork' || /formwork/i.test(row.role)),
  )

  const netSteelKg = steelRows.reduce((sum, row) => sum + money(row.qty || row.weightKg), 0)
  const supplyKg = Number((netSteelKg * wasteFactor).toFixed(1))
  const concreteM3 = money(concreteRow?.qty)
  const formworkM2 = money(formRow?.qty)

  const lines = []
  lines.push({
    section: 'steel',
    name: 'Y8–Y25 steel supply (incl. wastage/laps)',
    detail: `${supplyKg.toLocaleString()} kg × ${rebarRate.toFixed(2)}/kg  (net ${netSteelKg.toLocaleString()} kg × ${wasteFactor})`,
    cost: supplyKg * rebarRate,
    raw: supplyKg * rebarRate,
  })
  lines.push({
    section: 'steel',
    name: 'Steel fixing labour (cut, bend, fix)',
    detail: `${netSteelKg.toLocaleString()} kg × ${fixRate.toFixed(2)}/kg`,
    cost: netSteelKg * fixRate,
    raw: netSteelKg * fixRate,
  })
  lines.push({
    section: 'concrete',
    name: `Concrete ${concreteRow?.section || ''}`.trim(),
    detail: `${concreteM3} m³ × ${concRate.toFixed(2)}/m³`,
    cost: concreteM3 * concRate,
    raw: concreteM3 * concRate,
  })
  lines.push({
    section: 'formwork',
    name: 'Formwork (timber + labour)',
    detail: `${formworkM2} m² × ${formRate.toFixed(2)}/m²`,
    cost: formworkM2 * formRate,
    raw: formworkM2 * formRate,
  })

  const direct = lines.reduce((sum, line) => sum + line.raw, 0)
  const margin = direct * (marginPercent / 100)
  const total = direct + margin
  const allInPerM3 = concreteM3 > 0 ? total / concreteM3 : 0

  return {
    kind: 'rc_columns',
    title: project.name || 'RC columns (D01/D02)',
    client: project.client,
    lines,
    sections: {
      steel: lines.filter((l) => l.section === 'steel').reduce((s, l) => s + l.cost, 0),
      concrete: lines.filter((l) => l.section === 'concrete').reduce((s, l) => s + l.cost, 0),
      formwork: lines.filter((l) => l.section === 'formwork').reduce((s, l) => s + l.cost, 0),
    },
    netSteelKg,
    supplyKg,
    wasteFactor,
    concreteM3,
    formworkM2,
    materials: direct,
    labour: netSteelKg * fixRate,
    consumables: 0,
    subtotal: direct,
    margin,
    labourPercent: 0,
    consumablesPercent: 0,
    marginPercent,
    allInPerM3,
    total,
    quote: total,
  }
}

export const isRcColumnDrawingType = (drawingType = '') => {
  const t = String(drawingType || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
  if (RC_COLUMN_DRAWING_TYPES.has(t)) return true
  return /rc_?col|column_layout|d0[12]|reinforc|rebar|fixing\s*detail/.test(t)
}

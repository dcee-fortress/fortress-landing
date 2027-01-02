/**
 * Chat-driven drawing take-off session: phase machine + derived views.
 * Used for D01/D02, steel structure, and gates that have a drawing.
 */

import { storage } from './storage.js'
import { unitWeightForSize, normalizeRebarSize, buildRcColumnSchedule, RC_COLUMN_DEFAULT_RATES } from './rcColumnFormula.js'
import { formatDrawingScript } from './steelVision.js'
import { resolveMaterialRate, stockLengthQuantity } from './productPriceList.js'
import { formatMemberSuggestions, steelKgPerMetre } from '@/lib/vision/memberTakeoff'
import { calculateSketch } from '@/lib/vision/sketchTakeoff'
import { answerBendingQuestion } from '@/lib/vision/bendingSchedule'
import { libraryItemById, libraryKgPrice, libraryPercentsFor, matchRcLibrary, savedLibraryItem } from '@/lib/materialLibraries'
import { PRICE_BASIS, USER_PRICE, averagePrice, formatMoney, parsePrice, priceFromRange, priceRow, roundMoney } from '@/lib/averagePrice'

/** Remembered take-off formulas (system memory) for drawing totals. */
export const QTY_FORMULA_MEMORY_KEY = 'fortress-fab-qty-formulas-v1'

const qtyFormulaMemoryKey = (accountId = '') =>
  accountId ? `${QTY_FORMULA_MEMORY_KEY}::${accountId}` : ''

export const loadQtyFormulaMemory = (accountId = '') => {
  if (typeof window === 'undefined') return {}
  const key = qtyFormulaMemoryKey(accountId)
  if (!key) return {}
  try {
    const raw = JSON.parse(storage.getItem(key) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

export const rememberQtyFormula = (materialId, entry = {}, accountId = '') => {
  if (!materialId) return loadQtyFormulaMemory(accountId)
  const key = qtyFormulaMemoryKey(accountId)
  const memory = loadQtyFormulaMemory(accountId)
  memory[materialId] = {
    formula: String(entry.formula || ''),
    quantity: entry.quantity != null && entry.quantity !== '' ? Number(entry.quantity) : null,
    material: entry.material || '',
    at: Date.now(),
  }
  if (!key) return memory
  try {
    storage.setItem(key, JSON.stringify(memory))
  } catch {
    /* ignore */
  }
  return memory
}

export const DRAWING_PHASES = Object.freeze([
  'upload',
  'length_audit',
  'weight_audit',
  'price_audit',
  'template_script',
  'explain',
  'materials_lengths',
  'edit_lengths',
  'length_totals',
  'edit_length_totals',
  'weight_schedule',
  'edit_weights',
  'weight_products',
  'unit_prices',
  'cost_summary',
  'boq',
])

export const DEFAULT_BOQ_PERCENTS = Object.freeze({
  labourPercent: '10',
  consumablesPercent: '15',
  transportPercent: '10',
})

const money = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : 0
}

const round = (n, places = 2) => {
  const f = 10 ** places
  return Math.round((Number(n) || 0) * f) / f
}

export const usesWeightPath = (jobType) => jobType === 'rc_columns'

/** Read drawings show their length, mass and price templates above the chat. */
export const usesStackedTemplates = (project) =>
  Boolean(project?.jobType) && (Boolean(project?.schedule?.length) || Boolean(project?.memberTakeoff?.sketch) || project.jobType === 'gate')

export const TEMPLATE_STAGES = Object.freeze(['length_audit', 'weight_audit', 'price_audit', 'template_script', 'boq'])

export const nextTemplateStage = (phase) => {
  const index = TEMPLATE_STAGES.indexOf(phase)
  if (index < 0) return 'length_audit'
  return TEMPLATE_STAGES[Math.min(index + 1, TEMPLATE_STAGES.length - 1)]
}

export const createEmptyDrawingSession = () => ({
  phase: 'upload',
  messages: [],
  lines: [],
  lengthOverrides: {},
  totalOverrides: {},
  formulaOverrides: {},
  dimensionEdits: {},
  weightOverrides: {},
  unitPrices: {},
  userPrices: {},
  materialNames: {},
  extraRows: [],
  corrected: {},
  locked: {},
  labourPercent: DEFAULT_BOQ_PERCENTS.labourPercent,
  consumablesPercent: DEFAULT_BOQ_PERCENTS.consumablesPercent,
  transportPercent: DEFAULT_BOQ_PERCENTS.transportPercent,
  busy: false,
  error: '',
})

/** Approximate gate take-off lengths when vision returned dims but no schedule. */
export const linesFromGateDraft = (gate = {}) => {
  const W = money(gate.width)
  const H = money(gate.height)
  if (!(W > 0 && H > 0)) return []
  const gateType = gate.gateType || 'swing-single'
  const design = gate.design || 'palisade'
  const spacing = money(gate.spacing) || 0.12
  const openingL = gateType === 'sliding' ? W + 0.4 : W
  const leaves = gateType === 'swing-double' ? 2 : 1
  const leafL = gateType === 'swing-double' ? openingL / 2 : openingL
  const frame50One = leafL * 2 + H * 2 + 3 * H + leafL
  const barCountOne = Math.floor(leafL / spacing + 1e-9)
  const barClearH = Math.max(0, H - 0.1)
  const sheetH = Math.min(0.9, H)
  const topH = Math.max(0, H - sheetH)
  let tube25One = 0
  let sheetOne = 0
  if (design === 'palisade') tube25One = barCountOne * barClearH * 1.1
  else if (design === 'solid') sheetOne = leafL * H
  else if (design === 'half') {
    sheetOne = leafL * sheetH
    tube25One = barCountOne * topH * 1.1
  }
  const rows = [
    {
      id: 'gate-tube50',
      material: '50x50 tube',
      description: 'Frame 50×50',
      section: '50x50',
      unit: 'm',
      lengthM: round(frame50One * leaves, 2),
      parts: [{ id: 'gate-tube50-p', label: 'Frame 50×50', lengthM: round(frame50One * leaves, 2) }],
      priceKey: 'tube50PerM',
      kgPerM: 0,
      weightKg: 0,
      scheduleId: 'gate-tube50',
    },
  ]
  if (tube25One > 0) {
    rows.push({
      id: 'gate-tube25',
      material: '25x25 tube',
      description: 'Infill 25×25',
      section: '25x25',
      unit: 'm',
      lengthM: round(tube25One * leaves, 2),
      parts: [{ id: 'gate-tube25-p', label: 'Infill 25×25', lengthM: round(tube25One * leaves, 2) }],
      priceKey: 'tube25PerM',
      kgPerM: 0,
      weightKg: 0,
      scheduleId: 'gate-tube25',
    })
  }
  if (sheetOne > 0) {
    rows.push({
      id: 'gate-sheet',
      material: 'Sheet',
      description: 'Cladding sheet',
      section: 'Sheet',
      unit: 'm',
      lengthM: round(sheetOne * leaves, 2),
      parts: [{ id: 'gate-sheet-p', label: 'Sheet area as length proxy', lengthM: round(sheetOne * leaves, 2) }],
      priceKey: 'sheetPerM2',
      kgPerM: 0,
      weightKg: 0,
      scheduleId: 'gate-sheet',
    })
  }
  if (gateType === 'sliding' && openingL > 0) {
    rows.push({
      id: 'gate-uchannel',
      material: 'U-channel',
      description: 'Sliding track',
      section: 'U-channel',
      unit: 'm',
      lengthM: round(openingL, 2),
      parts: [{ id: 'gate-uchannel-p', label: 'Track', lengthM: round(openingL, 2) }],
      priceKey: 'uChannelPerM',
      kgPerM: 0,
      weightKg: 0,
      scheduleId: 'gate-uchannel',
    })
  }
  return rows
}

/** Build editable material lines from a project schedule. */
export const linesFromSchedule = (schedule = [], jobType = 'structure', gate = null) => {
  const rows = Array.isArray(schedule) ? schedule : []
  if (!rows.length && jobType === 'gate') return linesFromGateDraft(gate || {})
  if (jobType === 'rc_columns') {
    return rows
      .filter(
        (row) =>
          row.group === 'steel' ||
          row.group === 'member' ||
          row.group === 'concrete' ||
          row.group === 'formwork' ||
          /^Y\d+/i.test(row.section || ''),
      )
      .map((row, index) => {
        const material =
          row.group === 'member' || row.group === 'concrete' || row.group === 'formwork'
            ? row.role || row.mark || row.section || `Item ${index + 1}`
            : normalizeRebarSize(row.section) || row.section || `Item ${index + 1}`
        const lengthM =
          row.group === 'member' && row.unit === 'm3'
            ? money(row.meters) || money(row.qty)
            : row.group === 'member'
              ? money(row.qty) || money(row.meters)
              : row.group === 'concrete' || row.group === 'formwork'
                ? money(row.qty)
                : money(row.meters)
        const parts = row.memberParts?.length
          ? row.memberParts
          : [{ id: row.id || `part-${index}`, label: row.role || material, lengthM }]
        return {
          id: row.id || `line-${material}-${index}`,
          material,
          description: row.role || `Rebar ${material}`,
          section: row.section || material,
          unit: row.group === 'steel' ? 'm' : row.unit || 'm',
          lengthM,
          parts,
          rcEngine: Boolean(row.rcEngine),
          rcMeta: row.rcMeta || null,
          basis: row.basis || '',
          source: row.source || '',
          priceKey: row.priceKey || matchRcLibrary(material)?.id || 'rebarPerKg',
          kgPerM:
            row.rcEngine && row.group !== 'steel'
              ? 0
              : money(row.kgEach) || matchRcLibrary(material)?.unitWeight || unitWeightForSize(material),
          weightKg: row.weightKg !== '' && row.weightKg != null ? money(row.weightKg) : row.group === 'steel' ? money(row.qty) : 0,
          scheduleId: row.id,
          formula: row.lengthFormula || '',
          weightFormula: row.weightFormula || '',
          status: row.status || 'ASSUMED',
          assumption: row.assumption || '',
          proof: row.proof || row.assumption || '',
          kind: row.group === 'steel' || row.unit === 'm' ? 'linear' : 'qty',
          qty: money(row.qty),
          memberKind: row.memberKind || '',
          dimLengthM: money(row.dimLengthM),
          dimWidthM: money(row.dimWidthM),
          dimHeightM: money(row.dimHeightM),
        }
      })
  }

  return rows.map((row, index) => {
    const material =
      row.mark && row.role && !String(row.role).toLowerCase().includes(String(row.mark).toLowerCase())
        ? `${row.mark} ${row.role}`
        : row.role || row.mark || row.section || `Item ${index + 1}`
    const lengthM =
      row.kind === 'plate' || row.kind === 'bolt' || row.unit === 'qty'
        ? money(row.qty)
        : money(row.meters)
    const memberParts = Array.isArray(row.memberParts) ? row.memberParts : []
    const partsTotal = round(memberParts.reduce((sum, part) => sum + money(part.lengthM), 0), 3)
    const parts =
      memberParts.length && Math.abs(partsTotal - lengthM) < 0.001
        ? memberParts
        : [
            {
              id: row.id || `part-${index}`,
              label: [row.role, row.mark].filter(Boolean).join(' ') || material,
              lengthM,
            },
          ]
    return {
      id: row.id || `line-${index}`,
      material,
      description:
        row.memberIndex != null ? material : [row.role, row.mark].filter(Boolean).join(' · ') || material,
      section: row.writtenSection || row.section || '',
      writtenSection: row.writtenSection || row.section || '',
      unit: row.unit === 'kg' ? 'kg' : row.unit === 'qty' ? 'qty' : 'm',
      lengthM,
      parts,
      priceKey: row.priceKey || '',
      kgPerM:
        money(row.kgEach) ||
        money(row.kgPerM) ||
        (jobType === 'structure' && row.memberIndex == null ? steelKgPerMetre(row.role, row.section) : 0),
      weightKg: row.unit === 'kg' ? money(row.qty) * (money(row.kgEach) || 1) : 0,
      scheduleId: row.id,
      status: row.status || 'ASSUMED',
      kind: row.kind || (row.unit === 'm' ? 'linear' : 'qty'),
      qty: money(row.qty),
      priceMin: money(row.priceMin),
      priceMax: money(row.priceMax),
      average_price: money(row.average_price),
      priceUnit: row.priceUnit || '',
      basis: row.basis || '',
      proof: row.proof || '',
      source: row.source || '',
      assumption: row.assumption || '',
      ...(row.sketch ? { sketch: true } : {}),
    }
  })
}

export const applyLengthOverrides = (lines = [], overrides = {}) =>
  lines.map((line) => {
    const raw = overrides[line.id]
    if (raw == null || raw === '') return line
    const lengthM = money(raw)
    return {
      ...line,
      lengthM,
      parts: [{ id: `${line.id}-override`, label: line.description || line.material, lengthM }],
    }
  })

/** Aggregate total length (or qty) by material key. */
export const aggregateLengthTotals = (lines = []) => {
  const map = new Map()
  lines.forEach((line) => {
    const key = String(line.material || line.section || line.id).trim() || line.id
    const prev = map.get(key) || {
      id: key,
      material: key,
      description: line.description || key,
      lengthM: 0,
      unit: line.unit || 'm',
      priceKey: line.priceKey || '',
      kgPerM: line.kgPerM || 0,
      formula: line.formula || '',
      weightFormula: line.weightFormula || '',
      status: line.status || '',
      kind: line.kind || 'linear',
      qty: line.qty || 0,
      priceMin: line.priceMin || 0,
      priceMax: line.priceMax || 0,
      average_price: line.average_price || 0,
      priceUnit: line.priceUnit || '',
      section: line.section || '',
      writtenSection: line.writtenSection || line.section || '',
      basis: line.basis || '',
      proof: line.proof || '',
      source: line.source || '',
      assumption: line.assumption || '',
      ...(line.sketch ? { sketch: true } : {}),
      rcEngine: Boolean(line.rcEngine),
      rcMeta: line.rcMeta || null,
      memberKind: line.memberKind || '',
      dimLengthM: line.dimLengthM || 0,
      dimWidthM: line.dimWidthM || 0,
      dimHeightM: line.dimHeightM || 0,
      parts: [],
      lineIds: [],
    }
    prev.lengthM = round(prev.lengthM + money(line.lengthM), 3)
    prev.parts = [
      ...prev.parts,
      ...(line.parts || []).map((p) => ({
        ...p,
        label: p.label || line.description || key,
      })),
    ]
    prev.lineIds.push(line.id)
    if (!prev.priceKey && line.priceKey) prev.priceKey = line.priceKey
    if (!(prev.kgPerM > 0) && line.kgPerM > 0) prev.kgPerM = line.kgPerM
    if (!prev.basis && line.basis) prev.basis = line.basis
    if (!prev.proof && line.proof) prev.proof = line.proof
    if (!prev.source && line.source) prev.source = line.source
    if (!prev.assumption && line.assumption) prev.assumption = line.assumption
    if (!prev.status && line.status) prev.status = line.status
    if (!prev.memberKind && line.memberKind) prev.memberKind = line.memberKind
    if (!(prev.dimLengthM > 0) && line.dimLengthM > 0) prev.dimLengthM = line.dimLengthM
    if (!(prev.dimWidthM > 0) && line.dimWidthM > 0) prev.dimWidthM = line.dimWidthM
    if (!(prev.dimHeightM > 0) && line.dimHeightM > 0) prev.dimHeightM = line.dimHeightM
    map.set(key, prev)
  })
  return [...map.values()]
}

export const applyTotalOverrides = (totals = [], overrides = {}, formulaOverrides = {}, accountId = '') =>
  totals.map((row) => {
    // RC engine rows belong to this drawing only, so another drawing's formula never applies.
    const remembered = row.rcEngine || row.sketch ? null : loadQtyFormulaMemory(accountId)[row.id]
    let formula =
      formulaOverrides[row.id] != null && formulaOverrides[row.id] !== ''
        ? String(formulaOverrides[row.id])
        : remembered?.formula || lengthFormula(row)
    let lengthM = money(row.lengthM)
    const raw = overrides[row.id]
    if (raw != null && raw !== '') {
      lengthM = money(raw)
    } else if (formulaOverrides[row.id] || remembered?.formula) {
      // lazy import-safe eval: only digits/operators after normalizing
      const cleaned = String(formula)
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .split('=')[0]
        .replace(/[^0-9+\-*/().\s]/g, '')
      if (cleaned.trim()) {
        try {
          const n = Function(`"use strict"; return (${cleaned})`)()
          if (Number.isFinite(n) && n >= 0) lengthM = n
        } catch {
          /* keep lengthM */
        }
      } else if (remembered?.quantity != null) {
        lengthM = money(remembered.quantity)
      }
    }
    return {
      ...row,
      lengthM: round(lengthM, 3),
      formula,
      fromMemory: Boolean(remembered?.formula || formulaOverrides[row.id]),
      formulaManual: raw != null && raw !== '',
    }
  })

/** Excel-like formula string for a total row's parts. */
export const lengthFormula = (totalRow = {}) => {
  if (totalRow.formula) return String(totalRow.formula)
  const parts = totalRow.parts || []
  if (!parts.length) return String(round(totalRow.lengthM, 3))
  const bits = parts.map((p) => round(money(p.lengthM), 3))
  const sum = round(
    bits.reduce((s, n) => s + n, 0),
    3,
  )
  return `${bits.join(' + ')} = ${sum}`
}

export const weightRowsFromTotals = (totals = [], weightOverrides = {}) =>
  totals.map((row) => {
    const material = row.material
    const sizeKey = normalizeRebarSize(row.section || row.id) || row.section || row.id
    const fromOverride = weightOverrides[row.id] ?? weightOverrides[sizeKey]
    const kgPerM =
      fromOverride != null && fromOverride !== ''
        ? money(fromOverride)
        : money(row.kgPerM) || matchRcLibrary(sizeKey)?.unitWeight || unitWeightForSize(sizeKey)
    const lengthM = money(row.lengthM)
    const totalKg = row.extra && money(row.weightKg) > 0 && !(lengthM > 0)
      ? round(row.weightKg, 2)
      : round(lengthM * kgPerM, 2)
    return {
      ...row,
      material,
      kgPerM,
      lengthM,
      totalKg,
      productLabel: `${round(lengthM, 2)} m × ${round(kgPerM, 3)} kg/m = ${totalKg} kg`,
      formula: row.weightFormula || `${round(lengthM, 2)}*${round(kgPerM, 3)}`,
    }
  })

const steelMassRows = (totals = [], weightOverrides = {}) =>
  totals.map((row) => {
    const override = weightOverrides[row.id]
    const kgPerM = override != null && override !== '' ? money(override) : money(row.kgPerM)
    const lengthM = money(row.lengthM)
    const pieceCount = money(row.qty) || (row.kind !== 'linear' ? lengthM : 0)
    const totalKg = row.kind === 'linear' || row.unit === 'm' ? round(lengthM * kgPerM, 2) : round(pieceCount * kgPerM, 2)
    return {
      ...row,
      kgPerM,
      lengthM,
      totalKg,
      productLabel:
        row.kind === 'linear' || row.unit === 'm'
          ? `${round(lengthM, 2)} m × ${round(kgPerM, 3)} kg/m = ${totalKg} kg`
          : `${pieceCount} × ${round(kgPerM, 3)} kg = ${totalKg} kg`,
    }
  })

const pricedFields = (priced, status) => ({
  ...priced,
  status: priced.userPrice ? USER_PRICE : status,
})

/** Record or clear a user's price on one session row. */
export const userPricePatch = (session = {}, id, value) => {
  const userPrices = { ...(session.userPrices || {}) }
  const unitPrices = { ...(session.unitPrices || {}) }
  delete unitPrices[id]
  if (value == null) delete userPrices[id]
  else userPrices[id] = String(value)
  return { userPrices, unitPrices }
}

export const priceRowsFromSession = ({
  jobType = 'structure',
  totals = [],
  weightRows = [],
  unitPrices = {},
  userPrices = {},
  pricing = {},
}) => {
  if (usesWeightPath(jobType)) {
    return weightRows.map((row) => {
      const library = matchRcLibrary(row.material || row.section)
      const key = row.extra ? row.priceKey || '' : library?.id || row.priceKey || 'rebarPerKg'
      const savedRc = library ? savedLibraryItem(library.id, pricing, 'rc') : null
      const kgPrice = savedRc ? libraryKgPrice(savedRc) : null
      const source = kgPrice?.average_price || kgPrice?.price_status
        ? kgPrice
        : parsePrice(key ? pricing[key] ?? pricing.rebarPerKg : 0)
      const weight = money(row.totalKg)
      const priced = priceRow({
        id: row.id,
        quantity: weight,
        source,
        userPrices,
        legacyPrices: unitPrices,
        legacyDefaults: library ? [library.priceKgMin] : [],
      })
      return {
        id: row.id,
        material: row.material,
        description: row.material || row.description,
        quantity: weight,
        quantityLabel: `${round(weight, 2)} kg`,
        unit: 'kg',
        priceKey: key,
        extra: Boolean(row.extra),
        ...pricedFields(priced, row.status || (savedRc?.estimated ? 'EST. PRICE' : 'CONFIRMED')),
        mode: 'weight',
      }
    })
  }

  return totals.map((row) => {
    const listed = resolveMaterialRate(`${row.material || ''} ${row.description || ''}${row.sketch ? ` ${row.writtenSection || ''}` : ''}`, row.priceKey, pricing)
    const library = row.priceKey ? savedLibraryItem(row.priceKey, pricing, 'steel') : null
    const key = library?.id || listed.priceKey || row.priceKey || ''
    const rowRange = money(row.priceMin) > 0 || money(row.priceMax) > 0
      ? priceFromRange(money(row.priceMin) || null, money(row.priceMax) || null)
      : null
    const source = library?.average_price || library?.price_status
      ? library
      : listed.price
        ? listed.source
        : (key && averagePrice(pricing[key])) ? parsePrice(pricing[key]) : rowRange || priceFromRange(0)
    const lengthM = money(row.lengthM)
    const stock = stockLengthQuantity(lengthM, listed.product)
    const pieceQty = money(row.qty) || lengthM
    const plateNums = String(row.writtenSection || row.section || '').match(/\d+(?:\.\d+)?/g)?.map(Number) || []
    const plateAreaM2 =
      row.kind === 'plate' && plateNums.length >= 2 ? round((plateNums[0] / 1000) * (plateNums[1] / 1000) * pieceQty, 3) : 0
    const quantity = stock
      ? stock.quantity
      : row.kind === 'linear' || row.unit === 'm'
        ? lengthM
        : row.kind === 'plate' && (library?.priceUnit === 'm2' || row.priceUnit === 'm2') && plateAreaM2 > 0
          ? plateAreaM2
          : pieceQty
    const priced = priceRow({
      id: row.id,
      quantity,
      source,
      userPrices,
      legacyPrices: unitPrices,
      legacyDefaults: [row.priceMin, library ? libraryItemById(library.id)?.priceMin : 0].filter(Boolean),
    })
    return {
      id: row.id,
      material: row.material,
      description: row.material || row.description,
      quantity,
      quantityLabel: stock
        ? stock.quantityLabel
        : row.kind === 'linear' || row.unit === 'm'
          ? `${round(lengthM, 2)} m`
          : `${pieceQty} pcs`,
      unit: stock ? 'length' : row.kind === 'linear' || row.unit === 'm' ? 'm' : 'qty',
      priceKey: key,
      priceUnit: stock?.priceUnit || library?.priceUnit || listed.product?.unit || '',
      ...pricedFields(priced, row.sketch && !library && !listed.product ? 'EST. PRICE' : row.status || 'ASSUMED'),
      basis: row.basis || '',
      proof: row.proof || '',
      source: row.source || '',
      mode: 'length',
    }
  })
}

export const materialCostTotal = (priceRows = []) =>
  roundMoney(priceRows.reduce((sum, row) => sum + averagePrice(row.totalPrice), 0))

export const computeBoq = ({
  materialCost = 0,
  labourPercent = DEFAULT_BOQ_PERCENTS.labourPercent,
  consumablesPercent = DEFAULT_BOQ_PERCENTS.consumablesPercent,
  transportPercent = DEFAULT_BOQ_PERCENTS.transportPercent,
} = {}) => {
  const materials = averagePrice(materialCost)
  const labourPct = money(labourPercent)
  const consumablesPct = money(consumablesPercent)
  const transportPct = money(transportPercent)
  const labour = roundMoney(materials * (labourPct / 100))
  const consumables = roundMoney(materials * (consumablesPct / 100))
  const transport = roundMoney(materials * (transportPct / 100))
  const total = roundMoney(materials + labour + consumables + transport)
  return {
    materials,
    labour,
    labourPercent: labourPct,
    consumables,
    consumablesPercent: consumablesPct,
    transport,
    transportPercent: transportPct,
    total,
  }
}

/** Advance phase; RC gets weight steps, structure/gate skip them. */
export const getNextPhase = (phase, jobType) => {
  const order = DRAWING_PHASES
  const idx = order.indexOf(phase)
  if (idx < 0) return 'upload'
  let next = order[idx + 1]
  if (!next) return phase
  if (!usesWeightPath(jobType)) {
    while (next && ['weight_schedule', 'edit_weights', 'weight_products'].includes(next)) {
      const i = order.indexOf(next)
      next = order[i + 1]
    }
  }
  return next || phase
}

export const getPrevPhase = (phase, jobType) => {
  const order = DRAWING_PHASES
  const idx = order.indexOf(phase)
  if (idx <= 0) return 'upload'
  let prev = order[idx - 1]
  if (!usesWeightPath(jobType)) {
    while (prev && ['weight_schedule', 'edit_weights', 'weight_products'].includes(prev)) {
      const i = order.indexOf(prev)
      prev = order[i - 1]
    }
  }
  return prev || 'upload'
}

export const isNextCommand = (text = '') => {
  const t = String(text).trim().toLowerCase()
  return t === 'next' || t === 'nxt' || t === 'continue' || t === '→' || t === '->'
}

/** ChatGPT-style prose explanation from project + schedule. */
export const buildDrawingExplanation = (project = {}) => {
  const jobType = project.jobType || 'structure'
  const typeLabel =
    jobType === 'rc_columns'
      ? 'an RC column layout drawing (D01/D02 style)'
      : jobType === 'gate'
        ? 'a gate / burglar fabrication drawing'
        : 'a steel structure fabrication drawing'

  const intro = [
    `I've reviewed ${project.drawingName ? `"${project.drawingName}"` : 'this drawing'}.`,
    `It reads as ${typeLabel}${project.name ? ` for ${project.name}` : ''}${
      project.client ? ` (client: ${project.client})` : ''
    }.`,
  ]

  const body = formatDrawingScript({
    drawingType: project.drawingType,
    jobType: project.jobType,
    roofLength: project.roofLength,
    roofWidth: project.roofWidth,
    wallArea: project.wallArea,
    foundationPads: project.foundationPads,
    gate: project.gate,
    schedule: project.schedule,
    notes: project.confirmNotes || '',
    name: project.name,
    client: project.client,
    confirmNotes: project.confirmNotes || '',
    rcStoreys: project.rcStoreys,
    bendingSchedule: project.bendingSchedule,
    memberTakeoff: project.memberTakeoff,
    suggestions: false,
  })

  if (jobType === 'structure' && project.memberTakeoff?.sketch) return body
  if (jobType === 'structure' && project.memberTakeoff?.members?.length) {
    const advice = formatMemberSuggestions(project.memberTakeoff)
    return [
      ...intro,
      '',
      body,
      '\nThese lengths are filled into the length, mass and price templates above. Type next for the BOQ, or tell me what looks wrong.',
      ...(advice ? ['', advice] : []),
    ].join('\n')
  }

  const outro = usesStackedTemplates(project)
    ? '\nThese quantities are filled into the templates above. Type next for the BOQ, or tell me what looks wrong.'
    : '\n\nNext I will list each material and its length. Type next when you are ready, or tell me what looks wrong.'

  return [...intro, '', body, outro].join('\n')
}

export const formatLengthsSummary = (lines = []) => {
  if (!lines.length) return 'No materials with lengths were found on this drawing yet.'
  return lines
    .map((line) => {
      const qty =
        line.unit === 'm' || !line.unit
          ? `${round(line.lengthM, 2)} m`
          : line.unit === 'kg'
            ? `${round(line.lengthM, 2)} kg`
            : `${round(line.lengthM, 2)}`
      return `${line.material} = ${qty}${line.description && line.description !== line.material ? ` · ${line.description}` : ''}`
    })
    .join('\n')
}

/** Sub-rows shown under each base, column and staircase. */
export const dimensionRowsFor = (row = {}) => {
  if (!row.rcEngine || !row.memberKind) return []
  const m = (value) => `${Number(value || 0).toFixed(3)} m`
  return [
    { field: 'lengthM', label: 'Length', value: row.dimLengthM, display: m(row.dimLengthM) },
    { field: 'widthM', label: 'Width', value: row.dimWidthM, display: m(row.dimWidthM) },
    { field: 'heightM', label: 'Height', value: row.dimHeightM, display: m(row.dimHeightM) },
    { field: 'count', label: 'Pcs', value: row.qty, display: `${row.qty} pcs` },
  ]
}

export const lengthMeasureLabel = (row = {}) => {
  const metres = (value, places = 3) => Number(value || 0).toFixed(places)
  if (row.rcEngine && row.memberKind) {
    return `${row.qty} pcs × ${metres(row.dimLengthM)} × ${metres(row.dimWidthM)} × ${metres(row.dimHeightM)} m = ${metres(row.lengthM)} m3`
  }
  if (row.memberKind === 'base') {
    return `Length ${metres(row.dimLengthM)} m, width ${metres(row.dimWidthM)} m, height ${metres(row.dimHeightM)} m`
  }
  if (row.memberKind === 'column') {
    return `${row.qty || 0} pcs, length ${metres(row.dimLengthM)} m`
  }
  if (row.memberKind === 'staircase') {
    return `${row.qty || 0} pcs, going ${metres(row.dimLengthM)} m, width ${metres(row.dimWidthM)} m, waist ${metres(row.dimHeightM)} m`
  }
  if (row.unit === 'm3') return `${metres(row.lengthM, 3)} m3`
  if (row.unit === 'm2') return `${metres(row.lengthM, 2)} m2`
  if (row.kind && row.kind !== 'linear' && row.unit !== 'm') return `${row.qty || row.lengthM} pcs`
  return `${metres(row.lengthM, 2)} m`
}

export const formatTotalsSummary = (totals = []) => {
  if (!totals.length) return 'No material totals yet.'
  return totals.map((row) => `${row.material}: ${lengthMeasureLabel(row)}.`).join('\n')
}

export const formatWeightScheduleSummary = (weightRows = []) => {
  if (!weightRows.length) return 'No weight schedule yet.'
  return weightRows
    .map((row) => `${row.material}: ${round(row.kgPerM, 3)} kg/m`)
    .join('\n')
}

export const formatWeightProductsSummary = (weightRows = []) => {
  if (!weightRows.length) return 'No weight products yet.'
  return weightRows.map((row) => `${row.material}: ${row.productLabel}`).join('\n')
}

const showNum = (n, places = 1) => {
  const text = round(n, places).toFixed(places)
  return text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
}

const askedKg = (text = '') => {
  const match = String(text).match(/(\d[\d,]*(?:\.\d+)?)\s*kg(?!\s*\/)/i)
  if (!match) return null
  const value = Number(match[1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

const askedMetres = (text = '') => {
  if (/\bkg\b/i.test(text) && !/\bmetres?\b|\bm\b/i.test(text.replace(/\bkg\/m\b/gi, ''))) return null
  const match = String(text).match(/(\d[\d,]*(?:\.\d+)?)\s*m(?!m|\s*²|2)\b/i)
  if (!match) return null
  const value = Number(match[1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

const sameFigure = (a, b) => Math.abs(money(a) - money(b)) <= 0.2

const materialToken = (value = '') => {
  const rebar = normalizeRebarSize(value)
  return rebar || String(value || '').trim()
}

const findAskedRow = (text, rows = []) => {
  const size = text.match(/\bY\s*(\d{1,2})\b/i)
  if (size) {
    const key = `Y${size[1]}`.toLowerCase()
    const hit = rows.find((row) => materialToken(row.material).toLowerCase() === key)
    if (hit) return hit
  }
  const lower = String(text).toLowerCase()
  const named = rows
    .filter((row) => {
      const name = String(row.material || '').trim()
      return name.length > 1 && lower.includes(name.toLowerCase())
    })
    .sort((a, b) => String(b.material).length - String(a.material).length)[0]
  if (named) return named
  const kg = askedKg(text)
  if (kg != null) {
    const byWeight = rows.find((row) => sameFigure(row.totalKg ?? row.weightKg ?? row.quantity, kg))
    if (byWeight) return byWeight
  }
  return null
}

const floorPiecesFor = (project, material) => {
  const key = materialToken(material).toLowerCase()
  const pieces = []
  ;(project?.rcStoreys || []).forEach((storey) => {
    ;(storey.rebar || []).forEach((bar) => {
      if (materialToken(bar.size).toLowerCase() !== key) return
      const lengthM = money(bar.totalLengthM ?? bar.total_length_m)
      const kgPerM = money(bar.unitWeight ?? bar.unit_weight) || unitWeightForSize(material)
      const weightKg = money(bar.weightKg ?? bar.weight_kg) || round(lengthM * kgPerM, 1)
      if (!(weightKg > 0) && !(lengthM > 0)) return
      pieces.push({
        label: storey.label || storey.id || 'Floor',
        lengthM,
        kgPerM,
        weightKg,
      })
    })
  })
  return pieces
}

const proofForRow = (row = {}, project = {}) => {
  const lines = []
  if (row.status) lines.push(`Status: ${row.status}.`)
  if (row.assumption) lines.push(row.assumption)
  if (row.basis && row.basis !== row.assumption) lines.push(`Basis: ${row.basis}`)
  if (row.proof && row.proof !== row.assumption) lines.push(`Proof: ${row.proof}`)
  if (project?.bendingSchedule?.marks?.length) {
    lines.push('The bending schedule on this drawing is the proof for each bar mark, quantity, and cutting length.')
  } else if (project?.extractionJson?.steel_schedule?.length) {
    lines.push('The figured dimensions and member labels on this drawing are the proof for this quantity.')
  }
  if (row.source) lines.push(`Source: ${row.source}`)
  const web = project?.extractionJson?.web_sources || project?.extractionJson?.sources
  if (Array.isArray(web) && web.length) lines.push(`Browser source: ${web.join('; ')}`)
  lines.push('If this figure is wrong, edit the template cell. Fortress will recalculate from the template.')
  return lines
}

/**
 * Answer only the figure the user asked about, from the quantities already read on the drawing.
 */
export const answerDrawingQuestion = (text, { project = {}, derived = {} } = {}) => {
  const bendingAnswer = answerBendingQuestion(text, project?.bendingSchedule)
  if (bendingAnswer) {
    return `${bendingAnswer}\n\nThe bending schedule is the proof for this quantity. If a cutting length or quantity is wrong, edit the template.`
  }
  if (project?.memberTakeoff?.members?.length && askedKg(text) == null) {
    const totals = derived.totals || []
    const lower = String(text).toLowerCase()
    const hit =
      findAskedRow(text, totals) ||
      totals.find((row) => {
        const name = String(row.material || '').toLowerCase()
        const words = name.split(/[^a-z0-9]+/).filter((word) => word.length > 3)
        return name && (lower.includes(name) || words.some((word) => lower.includes(word) || lower.includes(word.replace(/s$/, ''))))
      })
    if (hit) {
      const parts = hit.parts || []
      return [
        `${hit.material} is ${
          Number(hit.lengthM) > 0
            ? `${showNum(hit.lengthM, 2)} m`
            : hit.kind && hit.kind !== 'linear'
              ? `${hit.qty || 0} pcs`
              : `${showNum(hit.lengthM, 2)} m`
        }.`,
        '',
        ...parts.map((part) => `• ${part.label || hit.material}: ${showNum(part.lengthM, 2)} m`),
        '',
        `${parts.map((part) => showNum(part.lengthM, 2)).join(' + ')} = ${showNum(hit.lengthM, 2)} m`,
        '',
        ...proofForRow(hit, project),
      ].join('\n')
    }
    const names = totals.map((item) => item.material).filter(Boolean)
    return `Which material do you mean?${names.length ? ` I have ${names.join(', ')}.` : ''}`
  }
  const rows = derived.weightRows?.length
    ? derived.weightRows
    : derived.priceRows?.length
      ? derived.priceRows
      : derived.totals || derived.lines || []
  const row = findAskedRow(text, rows)
  const kg = askedKg(text)

  if (!row && kg != null) {
    const grand = round(
      (derived.weightRows || []).reduce((sum, item) => sum + money(item.totalKg), 0),
      1,
    )
    if (derived.weightRows?.length && sameFigure(grand, kg)) {
      const lines = derived.weightRows.map(
        (item) =>
          `${item.material}: ${showNum(item.lengthM, 1)} m × ${showNum(item.kgPerM, 3)} kg/m = ${showNum(item.totalKg, 1)} kg`,
      )
      const sum = derived.weightRows.map((item) => showNum(item.totalKg, 1)).join(' + ')
      return [
        `${showNum(kg, 1)} kg is the steel total on this drawing. It is each bar size added together.`,
        '',
        ...lines,
        '',
        `${sum} = ${showNum(grand, 1)} kg`,
      ].join('\n')
    }
  }

  if (!row) {
    const names = rows.map((item) => item.material).filter(Boolean)
    const hint = names.length ? ` I have ${names.join(', ')}.` : ''
    return `Which figure do you mean? Ask it the way it appears, for example “how did you get Y8 as 1789.1 kg”, and I will show the quantity from each material that adds up to it.${hint}`
  }

  const material = materialToken(row.material) || row.material
  const floorPieces = floorPiecesFor(project, material)
  const floorSum = round(
    floorPieces.reduce((total, piece) => total + money(piece.weightKg), 0),
    1,
  )
  const kgPerM = money(row.kgPerM) || unitWeightForSize(material)
  const lengthM = money(row.lengthM)
  const totalKg = money(row.totalKg ?? row.weightKg) || round(lengthM * kgPerM, 1)
  const floorsMatchSheet =
    floorPieces.length > 1 && Math.abs(floorSum - totalKg) <= Math.max(1, totalKg * 0.01)
  const pieces = floorsMatchSheet ? floorPieces : []
  const explainedKg = pieces.length ? floorSum : totalKg
  const stated = kg
  const statedMatches = stated != null && Math.abs(stated - explainedKg) <= Math.max(0.2, explainedKg * 0.002)
  const opening = stated != null && !statedMatches
    ? `${material} on this drawing is ${showNum(explainedKg, 1)} kg, not ${showNum(stated, 1)} kg. Here is where ${showNum(explainedKg, 1)} kg comes from.`
    : `${material} is ${showNum(explainedKg, 1)} kg. That is the sum of the ${material} quantities read on the drawing.`

  if (pieces.length > 1) {
    const detail = pieces.map((piece) => {
      const pieceKg = money(piece.weightKg) || round(piece.lengthM * (piece.kgPerM || kgPerM), 1)
      return `${piece.label}: ${showNum(piece.lengthM, 1)} m × ${showNum(piece.kgPerM || kgPerM, 3)} kg/m = ${showNum(pieceKg, 1)} kg`
    })
    const sum = pieces
      .map((piece) => showNum(money(piece.weightKg) || round(piece.lengthM * (piece.kgPerM || kgPerM), 1), 1))
      .join(' + ')
    const added = round(
      pieces.reduce((total, piece) => total + (money(piece.weightKg) || piece.lengthM * (piece.kgPerM || kgPerM)), 0),
      1,
    )
    return [opening, '', ...detail, '', `${sum} = ${showNum(added, 1)} kg`].join('\n')
  }

  const parts = (row.parts || []).filter((part) => money(part.lengthM) > 0)
  if (parts.length > 1 && kgPerM > 0) {
    const detail = parts.map((part) => {
      const partKg = round(money(part.lengthM) * kgPerM, 1)
      return `${part.label || material}: ${showNum(part.lengthM, 1)} m × ${showNum(kgPerM, 3)} kg/m = ${showNum(partKg, 1)} kg`
    })
    const sum = parts.map((part) => showNum(round(money(part.lengthM) * kgPerM, 1), 1)).join(' + ')
    return [
      opening,
      '',
      ...detail,
      '',
      `${sum} = ${showNum(totalKg, 1)} kg`,
    ].join('\n')
  }

  if (kgPerM > 0 && lengthM > 0) {
    return [
      opening,
      '',
      `${showNum(lengthM, 1)} m × ${showNum(kgPerM, 3)} kg/m = ${showNum(totalKg, 1)} kg`,
      '',
      `The ${showNum(lengthM, 1)} m is the ${material} length taken from the drawing, and ${showNum(kgPerM, 3)} kg/m is its unit weight.`,
      '',
      ...proofForRow(row, project),
    ].join('\n')
  }

  const metres = askedMetres(text)
  if (parts.length > 1) {
    const bits = parts.map((part) => `${part.label || material}: ${showNum(part.lengthM, 1)} m`)
    const sum = parts.map((part) => showNum(part.lengthM, 1)).join(' + ')
    const total = round(parts.reduce((acc, part) => acc + money(part.lengthM), 0), 1)
    const lead =
      metres != null && !sameFigure(metres, total)
        ? `${material} is ${showNum(total, 1)} m on this drawing, not ${showNum(metres, 1)} m.`
        : `${material} is ${showNum(metres != null ? metres : total, 1)} m. That length is the quantities of ${material} added together.`
    return [lead, '', ...bits, '', `${sum} = ${showNum(total, 1)} m`, '', ...proofForRow(row, project)].join('\n')
  }

  return [
    `${material} is ${row.quantityLabel || row.productLabel || `${showNum(lengthM || totalKg, 1)}`} on this drawing.`,
    '',
    ...proofForRow(row, project),
  ].join('\n')
}

export const formatCostSummary = (priceRows = []) => {
  if (!priceRows.length) return 'No material costs yet.'
  return priceRows
    .map((row) => `${row.material} = ${formatMoney(row.totalPrice)}`)
    .join('\n')
}

export const syncScheduleFromLines = (schedule = [], lines = [], jobType = 'structure') => {
  const byId = new Map(lines.map((l) => [l.scheduleId || l.id, l]))
  return (schedule || []).map((row) => {
    const line = byId.get(row.id)
    if (!line) return row
    if (row.rcEngine && row.group !== 'steel') {
      const shared = {
        meters: String(line.lengthM),
        status: line.status,
        assumption: line.assumption,
        proof: line.proof,
        lengthFormula: line.formula,
        memberParts: line.parts,
      }
      return row.group === 'member'
        ? { ...row, ...shared, qty: String(line.qty), section: line.section, dimLengthM: line.dimLengthM, dimWidthM: line.dimWidthM, dimHeightM: line.dimHeightM }
        : { ...row, ...shared, qty: String(line.lengthM) }
    }
    if (jobType === 'rc_columns' && (row.group === 'steel' || /^Y\d+/i.test(row.section || ''))) {
      const lengthM = money(line.lengthM)
      const kgPerM = money(line.kgPerM) || unitWeightForSize(row.section)
      const weightKg = money(line.weightKg) || round(lengthM * kgPerM, 1)
      return {
        ...row,
        meters: String(lengthM),
        kgEach: String(kgPerM),
        qty: String(weightKg),
        weightKg: String(weightKg),
      }
    }
    if (row.sketch && row.unit === 'qty') return { ...row, qty: String(money(line.lengthM)), kgPerM: money(line.kgPerM) }
    if (row.memberIndex != null) {
      return { ...row, meters: String(money(line.lengthM)), kgPerM: money(line.kgPerM) }
    }
    if (row.group === 'member' && row.unit === 'm3') {
      return { ...row, meters: String(money(line.lengthM) || money(row.meters)), qty: String(money(line.qty) || money(row.qty)) }
    }
    if (row.group === 'member') {
      return { ...row, qty: String(money(line.qty) || money(row.qty) || money(line.lengthM)), meters: String(money(row.meters) || money(line.lengthM)) }
    }
    if (row.group === 'concrete' || row.group === 'formwork') {
      return { ...row, qty: String(money(line.lengthM) || money(row.qty)) }
    }
    if (row.unit === 'm' || money(row.meters) > 0) {
      return { ...row, meters: String(money(line.lengthM)) }
    }
    return { ...row, qty: String(money(line.lengthM)) }
  })
}

export const pricingPatchFromUnitPrices = (priceRows = []) => {
  const patch = {}
  priceRows.forEach((row) => {
    // Only edited prices go back, so a stored range keeps its low and high.
    if (row.priceKey && !row.extra && row.userEdited && row.unitPriceInput !== '') patch[row.priceKey] = String(row.unitPrice)
  })
  return patch
}

const sumParts = (parts = []) => round(parts.reduce((sum, part) => sum + money(part.lengthM), 0), 3)

/** Keep RC totals equal to their proof rows after a user overrides a figure. */
export const reconcileRcTotals = (totals = []) => {
  const fixed = totals.map((row) => {
    if (!row.rcEngine || row.memberKind || !row.userCorrected || Math.abs(sumParts(row.parts) - row.lengthM) <= 0.005) return row
    return { ...row, parts: [{ id: `${row.id}-override`, label: 'Entered in this template', formula: row.formula || String(row.lengthM), lengthM: row.lengthM }] }
  })
  const subtotals = fixed.filter((row) => row.rcMeta?.subtotal)
  return fixed.map((row) => {
    if (!row.rcMeta?.total || row.unit !== 'm2' || !subtotals.length) return row
    const lengthM = round(subtotals.reduce((sum, s) => sum + money(s.lengthM), 0), 2)
    if (Math.abs(lengthM - row.lengthM) <= 0.005) return row
    const parts = subtotals.map((s) => ({ id: `total-${s.id}`, label: s.material, formula: String(s.lengthM), lengthM: s.lengthM }))
    return { ...row, lengthM, parts, formula: parts.map((p) => p.lengthM).join(' + ') }
  })
}

export const deriveSessionViews = (session, project, pricing = {}, accountId = '') => {
  const jobType = project?.jobType || 'structure'
  let baseLines =
    session.lines?.length > 0
      ? session.lines
      : linesFromSchedule(project?.schedule || [], jobType, project?.gate)
  let extractionErrors = []
  const sketch = project?.memberTakeoff?.sketch
  if (sketch) {
    // Sketch lengths come only from the locked extraction.
    const out = calculateSketch(sketch)
    extractionErrors = out.errors.map((message) => ({ message, crop: 'sketch' }))
    baseLines = out.members.length ? linesFromSchedule(project.schedule || [], jobType, project.gate) : []
    if (!extractionErrors.length && baseLines.length > out.members.length) {
      extractionErrors = [{ message: 'The sketch schedule has more rows than its confirmed extraction.', crop: 'sketch' }]
      baseLines = []
    }
    const drift = baseLines.find((line) => {
      const member = out.members.find((m) => m.material === line.material)
      return !member || Math.abs((member.piece ? member.quantity : member.totalLengthM) - line.lengthM) > 0.005
    })
    if (drift) {
      extractionErrors = [{ message: `${drift.material} does not equal the sum of its confirmed members.`, crop: 'sketch' }]
      baseLines = []
    }
    session = { ...session, lengthOverrides: {}, totalOverrides: {}, formulaOverrides: {}, extraRows: [], materialNames: {} }
  }
  let checks = []
  let warnings = []
  let conflictDefault = ''
  const edits = session.dimensionEdits || {}
  if (jobType === 'rc_columns' && project?.extractionJson && !project.quoteSaved) {
    const rebuilt = buildRcColumnSchedule(project.extractionJson, edits)
    extractionErrors = rebuilt.errors || []
    checks = rebuilt.checks || []
    warnings = rebuilt.warnings || []
    conflictDefault = rebuilt.conflictDefault || ''
    if (rebuilt.errors) baseLines = linesFromSchedule(rebuilt.schedule, jobType, project.gate)
  }
  const lines = applyLengthOverrides(baseLines, session.lengthOverrides || {}).map((line) => ({
    ...line,
    section: line.section || line.material,
  }))
  const totalsBase = aggregateLengthTotals(lines).map((row) => ({
    ...row,
    section: row.section || row.id,
    material: session.materialNames?.[row.id] || row.material,
    description: session.materialNames?.[row.id] || row.material,
    userCorrected: Boolean(session.corrected?.[row.id]),
  }))
  const extraRows = (session.extraRows || []).map((row) => ({
    id: row.id,
    material: session.materialNames?.[row.id] || row.material,
    description: session.materialNames?.[row.id] || row.material,
    section: row.material,
    lengthM: money(session.totalOverrides?.[row.id] ?? row.lengthM),
    unit: 'm',
    priceKey: '',
    kgPerM: money(row.kgPerM),
    weightKg: money(row.weightKg),
    parts: [{ id: `${row.id}-part`, label: row.material, lengthM: money(session.totalOverrides?.[row.id] ?? row.lengthM) }],
    lineIds: [row.id],
    extra: true,
  }))
  const totals = reconcileRcTotals(applyTotalOverrides(
    [...totalsBase, ...extraRows],
    session.totalOverrides || {},
    session.formulaOverrides || {},
    accountId || project?.accountId || '',
  ))
  const engine = totals.some((row) => row.rcEngine)
  for (const row of totals) {
    if (row.rcEngine && !(row.lengthM > 0)) {
      extractionErrors = [...extractionErrors, { message: `${row.material} has a zero quantity.`, crop: row.source || 'template' }]
    } else if (row.rcEngine && !row.memberKind) {
      const sum = sumParts(row.parts)
      if (Math.abs(sum - row.lengthM) > 0.005) {
        extractionErrors = [...extractionErrors, { message: `${row.material} ${row.lengthM} ${row.unit} does not equal the sum of its rows (${sum} ${row.unit}).`, crop: 'template' }]
      }
    }
  }
  const weightRows = usesWeightPath(jobType)
    ? weightRowsFromTotals(engine ? totals.filter((row) => !row.rcEngine || row.unit === 'm') : totals, session.weightOverrides || {})
    : usesStackedTemplates(project) && jobType === 'structure'
      ? steelMassRows(totals, session.weightOverrides || {})
      : []
  const priceRows = priceRowsFromSession({
    jobType,
    totals,
    weightRows: weightRows.length || engine ? weightRows : totals,
    unitPrices: session.unitPrices || {},
    userPrices: session.userPrices || {},
    pricing,
  })
  if (engine) {
    for (const row of totals) {
      // Formwork subtotals are already inside the total.
      if (!row.rcEngine || row.memberKind || row.rcMeta?.subtotal || row.unit === 'm') continue
      const source = averagePrice(pricing?.[row.priceKey]) ? parsePrice(pricing[row.priceKey]) : parsePrice(RC_COLUMN_DEFAULT_RATES[row.priceKey])
      const priced = priceRow({
        id: row.id,
        quantity: row.lengthM,
        source,
        userPrices: session.userPrices,
        legacyPrices: session.unitPrices,
        legacyDefaults: [RC_COLUMN_DEFAULT_RATES[row.priceKey]],
      })
      priceRows.push({
        id: row.id,
        material: row.material,
        description: row.material,
        quantity: row.lengthM,
        quantityLabel: lengthMeasureLabel(row),
        unit: row.unit,
        priceKey: row.priceKey,
        ...pricedFields(priced, row.status),
        mode: 'length',
      })
    }
  }
  const percents = libraryPercentsFor(jobType, pricing)
  const materialCost = materialCostTotal(priceRows)
  const boq = computeBoq({
    materialCost,
    labourPercent: session.labourPercent || percents.labourPercent,
    consumablesPercent: session.consumablesPercent || percents.consumablesPercent,
    transportPercent: session.transportPercent || percents.marginPercent,
  })
  return {
    jobType,
    extractionErrors,
    checks,
    warnings,
    conflictDefault,
    lines,
    totals,
    weightRows,
    priceRows,
    materialCost,
    materialCostLabel: formatMoney(materialCost),
    boq,
  }
}

/** Starting percentages for a drawing session. */
export const sessionPercentsFor = (project, pricing = {}) => {
  const base = createEmptyDrawingSession()
  if (pricing?.transportPercent == null || pricing.transportPercent === '') return base
  const rc = project?.jobType === 'rc_columns'
  return {
    ...base,
    labourPercent: String((rc ? pricing.rcLabourPercent : pricing.steelLabourPercent) ?? pricing.labourPercent ?? base.labourPercent),
    consumablesPercent: String((rc ? pricing.rcConsumablesPercent : pricing.steelConsumablesPercent) ?? pricing.consumablesPercent ?? base.consumablesPercent),
    transportPercent: String((rc ? pricing.rcMarginPercent : pricing.steelMarginPercent) ?? pricing.transportPercent),
  }
}

/** Prices and percentages a saved quote reopens with. */
export const savedQuoteSession = (project, pricing = {}) => {
  const base = sessionPercentsFor(project, pricing)
  const saved = project?.drawingSession || {}
  const kept = (value, fallback) => (value != null && value !== '' ? String(value) : fallback)
  return {
    ...base,
    labourPercent: kept(project?.labourPercent, base.labourPercent),
    consumablesPercent: kept(project?.consumablesPercent, base.consumablesPercent),
    transportPercent: kept(project?.transportPercent, base.transportPercent),
    unitPrices: saved.unitPrices || {},
    userPrices: saved.userPrices || {},
  }
}

/** Recalculate a quote saved under the old low-price rule. Quantities stay as saved. */
export const repriceSavedQuote = (project, pricing = {}) => {
  if (!project?.quoteSaved || !project.drawing || !project.jobType || project.priceBasis === PRICE_BASIS) return null
  if (!project.schedule?.length && project.jobType !== 'gate') return null
  const session = { ...savedQuoteSession(project, pricing), phase: 'boq', lines: linesFromSchedule(project.schedule || [], project.jobType, project.gate) }
  const views = deriveSessionViews(session, project, pricing, project.accountId || '')
  return views.priceRows.length ? views : null
}

const repricedCache = new Map()

/** The total shown for a saved project. */
export const savedQuoteTotal = (project, pricing = {}) => {
  if (!project?.quoteSaved || project.priceBasis === PRICE_BASIS) return averagePrice(project?.quoteTotal)
  const key = `${project.id}|${project.at}|${project.quoteTotal}|${JSON.stringify(pricing)}`
  if (!repricedCache.has(key)) {
    let total = averagePrice(project.quoteTotal)
    try {
      total = repriceSavedQuote(project, pricing)?.boq.total ?? total
    } catch {
      /* Keep the stored total when an old schedule cannot be read. */
    }
    if (repricedCache.size > 100) repricedCache.clear()
    repricedCache.set(key, total)
  }
  return repricedCache.get(key)
}

const findCorrectionRow = (text, rows = []) => {
  const named = findAskedRow(text, rows)
  if (named) return named
  const lower = String(text).toLowerCase()
  return (
    rows.find((row) => {
      const name = String(row.material || '').toLowerCase()
      const words = name.split(/[^a-z0-9]+/).filter((word) => word.length > 2)
      return name && (lower.includes(name) || words.some((word) => lower.includes(word) || lower.includes(word.replace(/s$/, ''))))
    }) || null
  )
}

/** Apply a typed quantity/formula correction to this account's session only. */
export const applyAccountCorrection = (text, derived = {}, session = {}) => {
  const rows = derived.totals || []
  const hit = findCorrectionRow(text, rows)
  if (!hit) return null
  const formulaMatch = String(text).match(/=\s*([0-9+\-*/().\s]+)\s*$/)
  const formula = formulaMatch ? formulaMatch[1].trim() : ''
  let quantity = null
  if (formula) {
    const cleaned = formula.replace(/[^0-9+\-*/().\s]/g, '')
    try {
      const evaluated = Function(`"use strict"; return (${cleaned})`)()
      if (Number.isFinite(Number(evaluated)) && Number(evaluated) >= 0) quantity = Number(evaluated)
    } catch {
      quantity = null
    }
  }
  if (quantity == null) {
    const metres = askedMetres(text)
    const kg = askedKg(text)
    const pcs = String(text).match(/(\d+(?:\.\d+)?)\s*(pcs|plates|bolts|pieces)\b/i)
    const price = String(text).match(/\$\s*(\d[\d,]*(?:\.\d+)?(?:\s*(?:-|–|—|to)\s*\$?\s*\d[\d,]*(?:\.\d+)?)?)/i)
    if (metres != null) quantity = metres
    else if (pcs) quantity = Number(pcs[1])
    else if (kg != null && hit.kind && hit.kind !== 'linear') quantity = kg
    else if (price) {
      const value = averagePrice(price[1])
      return {
        row: hit,
        patch: userPricePatch(session, hit.id, value.toFixed(2)),
        message: `Saved ${hit.material} unit price ${formatMoney(value)} for this account (${USER_PRICE}).`,
      }
    } else {
      const bare = String(text).match(/(\d+(?:\.\d+)?)\s*$/)
      if (bare) quantity = Number(bare[1])
    }
  }
  if (quantity == null || !Number.isFinite(quantity)) return null
  const unit = hit.kind && hit.kind !== 'linear' ? 'pcs' : 'm'
  return {
    row: hit,
    patch: {
      totalOverrides: { ...(session.totalOverrides || {}), [hit.id]: String(quantity) },
      formulaOverrides: formula
        ? { ...(session.formulaOverrides || {}), [hit.id]: formula }
        : session.formulaOverrides || {},
      corrected: { ...(session.corrected || {}), [hit.id]: true },
    },
    formula,
    quantity,
    message: `Saved ${hit.material} as ${quantity} ${unit} for this account. The conversation will keep this figure.`,
  }
}

import { dimensionRowsFor, lengthMeasureLabel } from './drawingSession'
import { formatMoney } from '@/lib/averagePrice'

const round = (value, places = 2) => {
  const factor = 10 ** places
  return Math.round((Number(value) || 0) * factor) / factor
}

const storeyLabel = (label) => (/^\d+$/.test(String(label || '')) ? `Storey ${label}` : String(label || 'Section'))

const lengthUnitLabel = (row = {}, value = 0) => {
  if (row.memberKind) return lengthMeasureLabel({ ...row, lengthM: value })
  if (row.unit === 'm3') return `${round(value, 3)} m3`
  if (row.unit === 'm2') return `${round(value, 2)} m2`
  if (row.unit === 'qty' || (row.kind && row.kind !== 'linear' && row.unit !== 'm')) return `${row.qty || value} pcs`
  return `${round(value, 2)} m`
}

export function lengthAuditFor(row, project = {}) {
  if (row.rcEngine) {
    const places = row.unit === 'm2' ? 2 : 3
    const origin = [String(row.assumption || '').replace(`${row.basis}.`, '').trim(), row.source ? `Proof: ${row.source}.` : ''].filter(Boolean).join(' ')
    const dims = dimensionRowsFor(row)
    return {
      basis: row.basis,
      origin,
      formula: row.formula,
      memberId: dims.length ? row.lineIds[0] : '',
      dims,
      options: row.rcMeta?.options || [],
      fixedTotal: Boolean(row.rcMeta?.total && row.unit === 'm2'),
      rows: dims.length
        ? []
        : (row.parts || []).map((part) => ({
            id: part.id,
            label: part.label,
            value: `${round(part.lengthM, places)} ${row.unit}`,
            lengthM: part.lengthM,
            formula: part.formula,
            working: `${part.formula} = ${round(part.lengthM, places)} ${row.unit}`,
            note: part.note || '',
            detail: [`${part.formula} = ${round(part.lengthM, places)} ${row.unit}`, part.note].filter(Boolean).join('\n'),
          })),
    }
  }
  const size = String(row.section || row.id || row.material || '').trim()
  const marks = (project.bendingSchedule?.marks || []).filter((mark) => mark.size === size || mark.size === row.id)
  if (marks.length) {
    const storeys = []
    for (const mark of marks) {
      let storey = storeys.find((item) => item.label === mark.storey)
      if (!storey) {
        storey = { id: mark.storey, label: mark.storey, lengthM: 0, marks: [] }
        storeys.push(storey)
      }
      storey.marks.push(mark)
      storey.lengthM = round(storey.lengthM + mark.lengthM, 2)
    }
    return {
      formula: storeys.map((storey) => storey.lengthM.toFixed(2)).join(' + '),
      rows: storeys.map((storey) => ({
        id: storey.id,
        label: storeyLabel(storey.label),
        value: `${storey.lengthM.toFixed(2)} m`,
        lengthM: storey.lengthM,
        formula: storey.marks.map((mark) => `${mark.qty}*${mark.cuttingMm}/1000`).join(' + '),
        detail: storey.marks
          .map((mark) => `Mark ${mark.mark} ${mark.size}: ${mark.qty} × ${mark.cuttingMm} / 1000 = ${mark.lengthM.toFixed(2)} m`)
          .join('\n'),
      })),
    }
  }

  const member = (project.memberTakeoff?.members || []).find((item) => {
    const label = `${item.name} ${item.size || ''}`.trim()
    return label === size || item.name === size || String(row.material || '').startsWith(item.name) || item.name === row.id
  })
  if (member?.runs?.length) {
    return {
      formula: member.runs.map((run) => run.total).join(' + '),
      rows: member.runs.map((run, index) => ({
        id: `${member.name}-${index}`,
        label: run.where,
        value: `${run.total} m`,
        lengthM: run.total,
        formula: run.segments.join(' + '),
        detail: `${run.where}: ${run.segments.join(' + ')}${run.count > 1 ? ` × ${run.count}` : ''} = ${run.total} m`,
      })),
    }
  }

  const parts = row.parts || []
  return {
    formula: parts.map((part) => round(part.lengthM, 2)).join(' + ') || String(row.lengthM || ''),
    rows: parts.map((part, index) => ({
      id: part.id || `part-${index}`,
      label: part.label || row.material,
      value: lengthUnitLabel(row, part.lengthM),
      lengthM: round(part.lengthM, 2),
      formula: String(round(part.lengthM, 2)),
      detail: `${part.label || row.material}: ${lengthUnitLabel(row, part.lengthM)}`,
    })),
  }
}

export function weightAuditFor(row) {
  const lengthM = round(row.lengthM, 2)
  const kgPerM = round(row.kgPerM, 3)
  const totalKg = round(row.totalKg, 2)
  const formula = `${lengthM} × ${kgPerM}`
  return {
    formula,
    rows: [
      {
        id: `${row.id}-product`,
        label: 'Total length × unit weight',
        value: `${totalKg.toFixed(2)} kg`,
        formula: `${lengthM}*${kgPerM}`,
        detail: `${lengthM.toFixed(2)} m × ${kgPerM} kg/m = ${totalKg.toFixed(2)} kg`,
      },
    ],
  }
}

export function priceAuditFor(row) {
  const quantity = Number(row.quantity || 0)
  const unitPrice = Number(row.unitPrice || 0)
  const totalPrice = Number(row.totalPrice || 0)
  const formula = `${row.quantityLabel} × ${unitPrice.toFixed(2)}`
  return {
    formula,
    rows: [
      {
        id: `${row.id}-amount`,
        label: 'Quantity × unit price',
        value: formatMoney(totalPrice),
        formula: `${quantity}*${unitPrice}`,
        detail: `${row.quantityLabel} × ${formatMoney(unitPrice)} = ${formatMoney(totalPrice)}`,
      },
    ],
  }
}

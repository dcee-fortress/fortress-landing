/**
 * Presentation model for the take-off proof. It only reads figures that the
 * session already calculated and rewrites their wording for display.
 */
import { RC_DEFAULTS, RC_KINDS } from '@/lib/vision/rcTakeoff'
import { rulesForDrawing } from '@/lib/vision/drawingRules'
import { lengthMeasureLabel } from './drawingSession'
import { formatMoney } from '@/lib/averagePrice'


const str = (value) => String(value ?? '').trim()
const num = (value) => Number(value) || 0
const cap = (value) => {
  const t = str(value)
  return t ? t[0].toUpperCase() + t.slice(1) : ''
}
const stop = (value) => {
  const t = str(value)
  return !t || /[.!?]$/.test(t) ? t : `${t}.`
}
const round = (value, places = 3) => Math.round(num(value) * 10 ** places) / 10 ** places
const sumOf = (items, places = 3) => round(items.reduce((sum, item) => sum + num(item.lengthM), 0), places)

export const qtyText = (value, unit = 'm') => {
  if (unit === 'pcs') return `${round(value, 2)} pcs`
  return `${num(value).toFixed(unit === 'm3' ? 3 : 2)} ${unit}`
}

const unitOf = (row) => {
  if (row.unit === 'm3' || row.unit === 'm2') return row.unit
  if (row.kind && row.kind !== 'linear' && row.unit !== 'm') return 'pcs'
  return 'm'
}
const rowQty = (row) => (row.rcEngine && row.memberKind ? qtyText(row.lengthM, 'm3') : lengthMeasureLabel(row))
const statusOf = (row) => row.status || 'ASSUMED'
const isConflict = (status) => /CONFLICT/i.test(status || '')
const isAssumed = (status) => /ASSUMED|ESTIMATED|EST\. PRICE/i.test(status || '')

export const statusTone = (status) => {
  if (isConflict(status)) return 'conflict'
  if (isAssumed(status) || /WARNING|MAX LENGTH/i.test(status || '')) return 'assumed'
  if (/CALCULATED|CONFIRMED|USER PRICE/i.test(status || '')) return 'ok'
  return 'neutral'
}

const sourceText = (value) => stop(cap(str(value).replace(/^(Crop(?: \d+ of \d+)?) \(([^)]+)\)/, '$1, $2').replace(/^crop "(.+)"$/i, 'Crop, $1')))

/* ---------- Plain wording ---------- */

export const sentencesOf = (value) =>
  str(value)
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
    .map((s) => s.trim())
    .filter(Boolean)

/** Break long free text into short sentences. */
export const shortSentences = (value) =>
  sentencesOf(
    str(value)
      .replace(/The measurement on .+? was not clear enough\.\s*/g, 'Measurement unclear. ')
      .replace(/Fortress used its own assumption that /g, 'Assumed: ')
      .replace(/(average of the figured heights [^;]+? m), which is /g, '$1. Average ')
      .replace(/, and the drawing says doubled/g, '. Drawing says doubled')
      .replace(/, so each brace is ([\d.]+ m) and /g, '. Each brace $1. ')
      .replace(/, so /g, '. ')
      .replace(/;\s+/g, '. '),
  ).map((s) => stop(cap(s)))

const joinSentences = (list) => list.filter(Boolean).map(stop).join(' ')

/* ---------- RC members ---------- */

const KIND_ORDER = Object.keys(RC_KINDS)
const kindTitle = (kind) => (RC_KINDS[kind] ? cap(RC_KINDS[kind].many) : 'Other')
const kindFromId = (id) => KIND_ORDER.find((kind) => str(id).startsWith(`${kind}-`)) || ''
const kindFromLabel = (label) => KIND_ORDER.find((kind) => str(label).toLowerCase().startsWith(kind)) || ''

const groupByKind = (rows) =>
  [...KIND_ORDER, '']
    .map((kind) => ({ title: kindTitle(kind), rows: rows.filter((r) => (RC_KINDS[r.kind] ? r.kind : '') === kind) }))
    .filter((g) => g.rows.length)

const groupByTitle = (rows) => {
  const groups = []
  for (const r of rows) {
    let g = groups.find((x) => x.title === r.group)
    if (!g) {
      g = { title: r.group, rows: [] }
      groups.push(g)
    }
    g.rows.push(r)
  }
  return groups
}

const bullet = (label, text) => ({ label, text })

const assumedDims = (member) => (str(member.assumption).match(/so Fortress assumed (.+?)\.(?:\s|$)/) || [])[1] || ''
const dimsText = (value) => value.replace(/\bcount (\d+)/, 'count $1 pcs')

const memberOrigin = (member) => {
  const t = str(member.assumption)
  if (/Dimensions edited in this template/.test(t)) return 'Edited in this template'
  const hit = t.match(/Taken from the (.+?)\.?$/)
  return hit ? cap(hit[1]) : ''
}
const memberSource = (member) => sourceText([member.source, memberOrigin(member)].filter(Boolean).join(' · '))

const concreteProof = (part, member) => {
  const details = []
  const assumed = member ? assumedDims(member) : ''
  if (assumed) details.push(bullet('Assumed', stop(cap(dimsText(assumed)))))
  const flights = str(member?.assumption).match(/combined going of (\d+) flights/)
  if (flights) details.push(bullet('Length', `Combined going of ${flights[1]} flights.`))
  return {
    id: part.id,
    kind: part.kind || member?.memberKind || kindFromId(part.memberId) || kindFromLabel(part.label),
    label: member?.material || part.label,
    working: `${part.formula} = ${qtyText(part.lengthM, 'm3')}.`,
    details,
    conflict: isConflict(member?.status),
    source: member ? memberSource(member) : '',
    editId: member?.id || '',
  }
}

const formworkProof = (part, member) => {
  const details = []
  const perimeter = str(part.note).match(/^Perimeter = (.+)$/)
  if (perimeter) details.push(bullet('Perimeter', stop(perimeter[1])))
  else if (part.note) details.push(bullet('Basis', stop(part.note)))
  return {
    id: part.id,
    kind: member?.memberKind || kindFromId(part.memberId) || kindFromLabel(part.label),
    label: part.label,
    working: part.formula && str(part.formula) !== String(part.lengthM) ? `${part.formula} = ${qtyText(part.lengthM, 'm2')}.` : `${qtyText(part.lengthM, 'm2')}.`,
    details,
    conflict: isConflict(member?.status),
    source: member ? sourceText(member.source) : '',
  }
}

/* ---------- RC rebar ---------- */

const coverText = (t) => {
  const assumed = t.match(/assumed (\d+) mm cover/)
  if (assumed) return `Cover ${assumed[1]} mm assumed`
  const known = t.match(/(\d+) mm cover from the drawing/)
  return known ? `Cover ${known[1]} mm from drawing` : ''
}

const lapText = (t) => {
  const anchor = t.match(/(assumed )?(\d+(?:d| mm)) anchorage( from the drawing)?( into landing\/support)?/)
  if (anchor) return `Anchorage ${anchor[2]} ${anchor[1] ? 'assumed' : 'from drawing'}${anchor[4] ? `,${anchor[4]}` : ''}`
  const assumed = t.match(/assumed (\d+)d lap/)
  if (assumed) return `Lap ${assumed[1]}d assumed`
  const known = t.match(/(\d+(?:d| mm)) lap(?:\/anchorage)? from the drawing/)
  return known ? `Lap ${known[1]} from drawing` : ''
}

/** Rewrite the engine's cut-length note as short sentences plus its working. */
export const cutLengthText = (cutBasis) => {
  const raw = str(cutBasis)
  const written = raw.match(/^written on the drawing, ([\d.]+) mm/)
  if (written) return { text: `${written[1]} mm written on drawing.`, working: '' }
  const fallback = raw.match(/^(member size unknown|no member length found), assumed (\d+) mm/)
  if (fallback) return { text: `${cap(fallback[1])}. ${fallback[2]} mm assumed.`, working: '' }
  const [what, formula, result] = raw.split(' = ')
  if (!result) return { text: joinSentences(shortSentences(raw)), working: '' }

  let lead = []
  let hit
  if ((hit = what.match(/^link around (\S+)/))) lead = [`Link around ${hit[1]}`, coverText(what), 'Hooks 10d']
  else if ((hit = what.match(/^segment (\d+) of (\d+) of the ([\d.]+) mm column \((.+?)\)/)))
    lead = [`Segment ${hit[1]} of ${hit[2]} of ${hit[3]} mm column`, /link zones/.test(hit[4]) ? 'Split by link zones' : 'Equal segments']
  else if ((hit = what.match(/^main bar, (\d+\/\d+) of the (\d+) mm flight going \((\d+) bar groups/)))
    lead = [`Main bar, ${hit[1]} of ${hit[2]} mm going`, `${hit[3]} bar groups share this layer`]
  else if (/^main bar along the flight going/.test(what)) lead = ['Main bar along flight going']
  else if (/^main bar along the landing/.test(what)) lead = ['Main bar along landing', /equal to width/.test(what) ? 'Length assumed equal to width' : '']
  else if ((hit = what.match(/^distribution bar across the (\w+) width/))) lead = [`Distribution bar across ${hit[1]} width`, coverText(what)]
  else if ((hit = what.match(/^(\w+ \w+) less cover/))) lead = [cap(hit[1]), coverText(what)]
  else if ((hit = what.match(/^(.+?); ASSUMED (.+?); cut range/))) lead = [...hit[1].split('; ').map(cap), `ASSUMED ${hit[2].replace(/^, /, '')}`]
  else if ((hit = what.match(/^levels (\S+) to (\S+)/))) lead = [`Levels ${hit[2]} to ${hit[1]}`]
  else lead = [cap(what.split(' + ')[0])]
  return { text: joinSentences([...lead, lapText(what)]), working: `${formula} = ${result}.` }
}

const countText = (part, extra) => {
  const basis = str(part.basis)
  const out = []
  const guessed = extra.match(/floor\((\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)\) \+ 1 = (\d+)/)
  if (guessed) out.push(`${guessed[3]} pcs assumed from ${guessed[1]} mm at ${guessed[2]} mm spacing`)
  else if (/count was not written|count not written/.test(extra)) out.push('Not written, 1 pc assumed')

  if (part.kind === 'staircase') {
    const [main, stairs] = basis.split(/; × /)
    let hit
    if ((hit = main.match(/label belongs to (.+) only/))) out.push(`${hit[1]} only`)
    else if ((hit = main.match(/exceeds one flight \((\d+) mm\), so the label already covers (.+?) and/))) out.push(`Longer than one ${hit[1]} mm flight, counted once for ${hit[2]}`)
    else if (/^total basis/.test(main)) out.push('Total given, counted once')
    else if ((hit = main.match(/applies to each of (\d+) flights/))) out.push(`Typical label`, `Applied to each of ${hit[1]} flights`)
    else if ((hit = main.match(/written (\d+) times/))) out.push(`Written ${hit[1]} times`, 'Once per flight')
    else if (/each covers one flight/.test(main)) out.push('One flight per label')
    else if (/single flight/.test(main)) out.push('Single flight')
    else out.push(cap(main.replace(/^[\w-]+ basis: /, '')))
    if (stairs) out.push(`${parseInt(stairs, 10)} identical staircases`)
  } else if (/^total basis/.test(basis)) out.push('Total given, counted once')
  return joinSentences(out)
}

const directionText = (part, extra) => {
  if (part.kind !== 'staircase' || part.role === 'links') return ''
  const check = (extra.match(/Check: (.+?)(?:; count|\.$|$)/) || [])[1] || ''
  const role = part.role === 'distribution' ? 'Distribution' : 'Main'
  const spread = check.match(/(\d+) × (\d+) = (\d+) mm/)
  const span = check.match(/(\d+) mm (?:flight|width|landing|going)/)
  let why = ''
  if (spread && span) {
    const lead = `${spread[1]} × ${spread[2]} = ${spread[3]} mm`
    if (/wider than/.test(check)) why = `${lead} exceeds ${span[1]} mm width`
    else if (/matches/.test(check)) why = `${lead} matches ${span[1]} mm landing`
    else why = `${lead} fits ${span[1]} mm width`
  } else if (/transverse/.test(check)) why = 'Transverse layer'
  else if (/outer layer/.test(check)) why = 'Outer layer'
  else if (/no spacing/.test(check)) why = 'No spacing given'
  return joinSentences([role, why])
}

const rebarLabel = (part) => {
  const mark = str(part.mark)
  let where = str(part.where)
  const layer = where.match(/, ([A-Z0-9]{2})$/)
  if (layer && mark.toUpperCase().endsWith(layer[1])) where = where.slice(0, -layer[0].length)
  return mark ? `${mark} @ ${where}` : part.label
}

const rangeText = ([lo, hi]) => `${num(lo).toFixed(2)}–${num(hi).toFixed(2)} m`
const rangeOfParts = (parts) =>
  parts.some((p) => p.rangeM) ? [0, 1].map((i) => parts.reduce((s, p) => s + (p.rangeM ? num(p.rangeM[i]) : num(p.lengthM)), 0)) : null
const rangeBullet = (parts) => {
  const range = rangeOfParts(parts)
  return range ? [bullet('Range', `${rangeText(range)} with assumed bar extents.`)] : []
}

const rebarProof = (part) => {
  if (!part.cutBasis) return plainProof(part, 'm')
  const at = str(part.note).indexOf(part.cutBasis)
  const extra = at >= 0 ? str(part.note).slice(at + part.cutBasis.length + 1).trim() : ''
  const cut = cutLengthText(part.cutBasis)
  const details = [bullet('Cut length', cut.text)]
  if (cut.working) details.push(bullet('Working', cut.working))
  if (part.cutRangeMm && part.rangeM) details.push(bullet('Range', `${part.cutRangeMm[0]}–${part.cutRangeMm[1]} mm per bar. ${rangeText(part.rangeM)} in total.`))
  const count = countText(part, extra)
  if (count) details.push(bullet('Count', count))
  const direction = directionText(part, extra)
  if (direction) details.push(bullet('Direction', direction))
  return {
    id: part.id,
    kind: part.kind || '',
    label: rebarLabel(part),
    working: `${part.formula} = ${qtyText(part.lengthM, 'm')}.`,
    details,
    source: sourceText(part.crop),
  }
}

const plainProof = (part, unit) => ({
  id: part.id,
  kind: '',
  group: '',
  label: part.label,
  working: part.formula && str(part.formula) !== String(part.lengthM) ? `${part.formula} = ${qtyText(part.lengthM, unit)}.` : `${qtyText(part.lengthM, unit)}.`,
  details: [],
  source: '',
})

/* ---------- Checks ---------- */

const optionName = (o) => cap(o.value)

const impactLines = (options) => {
  if (options.length < 2) return { impact: '', more: [] }
  const pair = (key, unit, what) => joinSentences(options.map((o, i) => `${optionName(o)} gives ${qtyText(o[key], unit)}${i ? '' : ` ${what}`}`))
  const more = [bullet('Formwork', pair('formworkM2', 'm2', 'formwork'))]
  if (options.some((o) => o.linkCutMm)) {
    more.push(bullet('Link cut', joinSentences(options.map((o) => `${optionName(o)} ${o.linkCutMm} mm`))))
    more.push(bullet('Links', pair('linkM', 'm', 'of links')))
  }
  return { impact: pair('concreteM3', 'm3', 'concrete'), more }
}

const sideValue = (field, value) => (field === 'depth' ? `${value} mm deep` : field === 'count' ? `${value} pcs` : value)

export const conflictCheck = (message, member) => {
  const t = str(message)
  const head = t.match(/^CONFLICT on (.+?): (.+)$/)
  const name = head ? head[1] : ''
  const body = head ? head[2] : t.replace(/^CONFLICT:?\s*/, '')
  const options = member?.rcMeta?.options || []
  const height = body.match(/^(.*) Calculated with the (\w+) height ([\d.]+) mm\./)
  if (height) {
    const opts = options.filter((o) => o.field === 'heightChoice')
    let reason = height[1]
    let hit
    if ((hit = reason.match(/^height (\d+) mm does not reconcile with levels (.+?) = (\d+) mm\.$/))) reason = `Height ${hit[1]} mm. Levels ${hit[2]} = ${hit[3]} mm.`
    else if ((hit = reason.match(/^(.+) = (\d+) mm does not reconcile with the (\d+) mm level difference\.$/))) reason = `${hit[1]} = ${hit[2]} mm. Level difference ${hit[3]} mm.`
    else reason = joinSentences(shortSentences(reason))
    return { id: t, status: 'CONFLICT', label: `CONFLICT ${name} height`, text: `${reason} Calculated with ${height[2]} height ${height[3]} mm.`, options: opts, rowId: member?.id, ...impactLines(opts) }
  }
  const size = body.match(/^(.+?)\. Calculated with the (\w+) value\./)
  if (size) {
    const opts = options.filter((o) => o.field === 'choice')
    const sides = { schedule: [], detail: [] }
    for (const bit of size[1].split('; ')) {
      const hit = bit.match(/^schedule (\w+) (\S+), detail \w+ (\S+)$/)
      if (!hit) continue
      sides.schedule.push(sideValue(hit[1], hit[2]))
      sides.detail.push(sideValue(hit[1], hit[3]))
    }
    const what = sides.schedule.length ? `Schedule ${sides.schedule.join(', ')}. Detail ${sides.detail.join(', ')}.` : stop(cap(size[1]))
    return { id: t, status: 'CONFLICT', label: `CONFLICT ${name}`, text: `${what} Calculated with ${size[2]} value.`, options: opts, rowId: member?.id, ...impactLines(opts) }
  }
  const missing = body.match(/^(.+?) \((.+)\)\.?$/)
  if (missing) return { id: t, status: 'CONFLICT', label: 'CONFLICT', text: `${missing[1]} for ${missing[2]}.` }
  return { id: t, status: 'CONFLICT', label: `CONFLICT ${name}`.trim(), text: joinSentences(shortSentences(body)) }
}

const listWithPcs = (value) => value.replace(/\((\d+)\)/g, '$1 pcs')

const warningCheck = (message) => {
  const t = str(message).replace(/^Warning: /, '')
  let hit = t.match(/^column total (\d+) does not match base total (\d+)\. Columns: (.+)\. Bases: (.+)\.$/)
  if (hit)
    return {
      id: t,
      status: 'WARNING',
      label: 'WARNING',
      text: `Columns ${hit[1]} pcs. Bases ${hit[2]} pcs.`,
      more: [bullet('Columns', stop(listWithPcs(hit[3]))), bullet('Bases', stop(listWithPcs(hit[4])))],
    }
  hit = t.match(/^(.+) height (\d+) mm reconciles with levels (\S+) − \((\S+)\) = (\d+) mm, but the schedule level was read as (\S+)\.$/)
  if (hit)
    return {
      id: t,
      status: 'WARNING',
      label: 'WARNING',
      text: `${hit[1]} level read as ${hit[6]}. Height reconciles with ${hit[3]}.`,
      more: [bullet('Height', `${hit[2]} mm.`), bullet('Levels', `${hit[3]} − (${hit[4]}) = ${hit[5]} mm.`)],
    }
  return { id: t, status: 'WARNING', label: 'WARNING', text: joinSentences(shortSentences(t)) }
}

const passedCheck = (message) => {
  const t = str(message)
  let hit = t.match(/^(.+) height (\d+) mm reconciles with levels (.+)\.$/)
  if (hit) return bullet(hit[1], `Height ${hit[2]} mm. Levels ${hit[3]}.`)
  hit = t.match(/^(.+?): (.+) are separate groups of columns/)
  if (hit) return bullet(hit[1], `${hit[2]} stand on separate foundations. Heights checked one by one.`)
  hit = t.match(/^(.+?): (.+)$/)
  return hit ? bullet(hit[1], joinSentences(shortSentences(hit[2]))) : bullet('Check', joinSentences(shortSentences(t)))
}

/* ---------- Other drawings ---------- */

const STEEL_GROUPS = [
  ['Plates', /plate/i],
  ['Bolts', /bolt|anchor/i],
  ['Columns', /column|stanchion|post/i],
  ['Rafters', /rafter/i],
  ['Beams', /beam/i],
  ['Purlins', /purlin/i],
  ['Girts', /girt/i],
  ['Bracing', /brac/i],
  ['Trusses', /truss/i],
]
const steelGroup = (row) => {
  if (row.kind === 'plate') return 'Plates'
  if (row.kind === 'bolt') return 'Bolts'
  return (STEEL_GROUPS.find(([, re]) => re.test(`${row.id} ${row.description || ''}`)) || [''])[0]
}

const storeyTitle = (label) => (/^\d+$/.test(str(label)) ? `Storey ${label}` : str(label) || 'Schedule')

const bendingMarks = (row, project) =>
  (project.bendingSchedule?.marks || []).filter((m) => m.size === row.section || m.size === row.id)

const steelMember = (row, project) => {
  const members = (project.memberTakeoff?.members || []).filter((m) => m.runs?.length)
  const id = str(row.id).toLowerCase()
  return (
    members.find((m) => str(m.name).toLowerCase() === id || `${m.mark} ${m.name}`.trim().toLowerCase() === id) ||
    members.find((m) => m.name && id.includes(str(m.name).toLowerCase()))
  )
}

const runWorking = (run) => {
  const segs = run.segments || []
  const each = segs.length > 1 ? `(${segs.join(' + ')})` : String(run.each ?? segs[0] ?? run.total)
  const total = qtyText(run.total, 'm')
  if (run.count > 1) return `${run.count} × ${each} = ${total}.`
  return segs.length > 1 ? `${segs.join(' + ')} = ${total}.` : `${total}.`
}

const noteBullets = (label, value) => {
  const list = shortSentences(value)
  const out = []
  for (let i = 0; i < list.length; i += 2) out.push(bullet(i ? '' : label, list.slice(i, i + 2).join(' ')))
  return out
}

const defaultSource = (project) =>
  project.bendingSchedule?.marks?.length
    ? 'Bending schedule.'
    : project.jobType === 'gate'
      ? 'Gate size.'
      : project.extractionJson?.source === 'schedule_read' && project.extractionJson?.steel_schedule?.length
        ? 'Printed steel schedule.'
        : 'Dimensions and labels on the drawing.'

const genericProof = (row, project) => {
  const unit = unitOf(row)
  const bulk = unit === 'm3' || unit === 'm2'
  const source = row.source ? sourceText(row.source) : bulk ? (num(row.lengthM) > 0 ? 'Dimensions and labels on the drawing.' : '') : defaultSource(project)
  const corrected = row.fromMemory || row.formulaManual
  if (corrected) {
    const formula = str(row.formula).split('=')[0].trim()
    return {
      intro: [bullet('Edited', `This account set ${rowQty(row)}.`)],
      groups: [{ title: '', rows: [plainProof({ id: `${row.id}-edit`, label: row.material, formula, lengthM: row.lengthM }, unit)] }],
    }
  }
  const marks = bendingMarks(row, project)
  if (marks.length) {
    return {
      intro: [bullet('Basis', 'Bars × cut length (mm) / 1000.')],
      groups: groupByTitle(
        marks.map((m, i) => ({
          id: `${row.id}-${i}`,
          group: storeyTitle(m.storey),
          label: `Mark ${m.mark} ${m.size}${m.role && m.role !== m.size ? ` ${m.role}` : ''}`,
          working: `${m.lengthFormula} = ${qtyText(m.lengthM, 'm')}.`,
          details: [],
          source: 'Bending schedule.',
        })),
      ),
    }
  }
  const intro = []
  const section = str(row.section)
  if (section && section !== row.id && unit !== 'm3' && unit !== 'm2') intro.push(bullet('Section', stop(section)))
  if (bulk && !(num(row.lengthM) > 0)) intro.push(bullet('Basis', 'No figure found on the drawing.'))
  const notes = [...new Set([row.assumption, row.basis, row.proof].map(str).filter(Boolean))]
  const member = unit === 'm' ? steelMember(row, project) : null
  const isRuns = (t) => member && member.runs.every((r) => t.includes(`${r.where}:`))
  for (const note of notes) {
    if (isConflict(row.status) && note === str(row.assumption || row.basis)) continue
    if (isRuns(note)) {
      if (/both members counted/.test(note)) intro.push(bullet('Doubled', 'Both members counted.'))
      continue
    }
    if (section && note === `${row.qty} × ${section}`) continue
    intro.push(...noteBullets(note === str(row.assumption) ? 'Assumption' : 'Basis', note))
  }

  let rows
  const floors = (project.rcStoreys || []).flatMap((s) => (s.rebar || []).filter((r) => r.size === row.section && num(r.totalLengthM) > 0).map((r) => ({ ...r, floor: s.label || s.id })))
  if (member) {
    rows = member.runs.map((run, i) => ({
      id: `${row.id}-${i}`,
      label: run.where,
      working: runWorking(run),
      details: run.copiedFrom ? [bullet('Basis', `Same length as ${run.copiedFrom}.`)] : [],
      source,
    }))
  } else if (floors.length) {
    rows = floors.map((f, i) => ({ id: `${row.id}-${i}`, label: storeyTitle(f.floor), working: `${qtyText(f.totalLengthM, 'm')}.`, details: [], source }))
  } else {
    rows = (row.parts || []).map((p, i) => ({
      ...plainProof({ ...p, id: `${row.id}-${i}`, label: p.label || row.material }, unit),
      working: (row.parts.length === 1 ? `${rowQty(row)}.` : `${qtyText(p.lengthM, unit)}.`),
      source,
    }))
  }
  return { intro, groups: rows.length ? [{ title: '', rows }] : [] }
}

/* ---------- Page model ---------- */

const isRebar = (row) => row.unit === 'm' && !row.extra && /^[YR]\d+$/i.test(str(row.section || row.id))
const isConcrete = (row) => row.unit === 'm3' && !row.memberKind && (row.rcEngine || /concrete/i.test(row.id))
const isFormwork = (row) => row.unit === 'm2' && (row.rcEngine || /formwork/i.test(row.id))

const totalName = (row, fallback) => (row.material === row.id && /^(Concrete|Formwork)$/.test(row.id) ? fallback : row.material)

const sumItem = (id, label, entries, unit) => ({
  id,
  label,
  qty: qtyText(entries.reduce((s, e) => s + e.value, 0), unit),
  total: true,
  groups: [{ title: '', rows: entries.map((e) => ({ id: `${id}-${e.id}`, label: e.label, working: `${e.qty}.`, details: [], source: '' })) }],
})

function buildChecks(views, rows, project) {
  const members = new Map(rows.filter((r) => r.memberKind).map((r) => [r.lineIds?.[0], r]))
  const checks = []
  const passed = []
  const seen = new Set()
  const add = (check) => {
    if (seen.has(check.id)) return
    seen.add(check.id)
    checks.push(check)
  }
  const warnings = views.warnings || []
  for (const w of warnings.filter((x) => x.status === 'CONFLICT' && x.memberId)) {
    const member = members.get(w.memberId)
    const full = (views.checks || []).find((c) => c.endsWith(w.message)) || `CONFLICT on ${w.message}`
    add(conflictCheck(full, member))
  }
  for (const w of warnings.filter((x) => x.status === 'CONFLICT' && !x.memberId)) add(conflictCheck(`CONFLICT: ${w.message}`))

  // Saved quotes keep only the text on each row.
  if (!views.checks?.length) {
    for (const m of members.values()) {
      const t = str(m.assumption)
      for (const hit of t.matchAll(/CONFLICT on .+?(?=CONFLICT|Not found on the drawing|Length is the combined|Dimensions edited|Taken from|$)/g)) add(conflictCheck(hit[0], m))
      for (const hit of t.matchAll(/CONFLICT: (.+?) for (.+?)\./g)) add(conflictCheck(`CONFLICT: ${hit[1]} (${hit[2]}).`))
    }
  }
  for (const row of rows) {
    if (row.rcEngine || !isConflict(row.status)) continue
    add({ id: `row-${row.id}`, status: 'CONFLICT', label: `CONFLICT ${row.material}`, text: joinSentences(shortSentences(row.assumption || row.basis)) || 'Check this quantity.' })
  }
  for (const w of warnings.filter((x) => x.status !== 'CONFLICT')) add(warningCheck(w.message))

  for (const c of views.checks || []) {
    if (/^(CONFLICT|Warning:)/.test(c)) continue
    const count = c.match(/^(\S+) schedule total (\d+) does not match detail total (\d+)/)
    if (count) {
      if (!checks.some((x) => x.label.startsWith(`CONFLICT ${count[1]}`) && /pcs/.test(x.text)))
        add({ id: c, status: 'WARNING', label: 'WARNING', text: `${count[1]} schedule ${count[2]} pcs. Detail ${count[3]} pcs.` })
      continue
    }
    passed.push(passedCheck(c))
  }

  const ex = project.extractionJson || {}
  if (!rows.some((r) => r.rcEngine)) {
    for (const c of Array.isArray(ex.conflicts) ? ex.conflicts : []) {
      const t = str(typeof c === 'string' ? c : c?.message || c?.description || '')
      if (t) add({ id: t, status: 'CONFLICT', label: 'CONFLICT', text: joinSentences(shortSentences(t.replace(/^CONFLICT:?\s*/i, ''))) })
    }
  }
  const unread = Array.isArray(ex.unread_zones) ? ex.unread_zones : []
  if (rows.some((r) => r.rcEngine)) {
    for (const u of unread) {
      const hit = str(u).match(/^(Crop[^:]*): (.+)$/)
      add({ id: `unread-${u}`, status: 'WARNING', label: 'UNREADABLE', text: stop(cap(hit ? hit[2] : u)), source: hit ? sourceText(hit[1]) : '' })
    }
  }
  if (unread.some((z) => /schedule/i.test(z)) || /schedule area unreadable/i.test(ex.notes || ''))
    add({ id: 'unread-schedule', status: 'WARNING', label: 'WARNING', text: 'Schedule area unreadable. Upload a cropped schedule or a bending schedule.' })
  return { checks, passed }
}

function buildAssumptions(views, rows, project, engine) {
  const ex = project.extractionJson || {}
  const rc = (project.jobType || views.jobType) === 'rc_columns'
  const missing = (ex.source === 'rc_tile_read'
    ? (ex.missing || project.missingValues || []).filter((item) => !/schedule vs detail|schedule total vs detail/i.test(item))
    : project.missingValues || ex.missing || []
  ).map(str).filter(Boolean)
  const items = []
  let rest = missing

  if (engine) {
    const cuts = rows.filter(isRebar).flatMap((r) => r.parts || []).map((p) => str(p.cutBasis))
    const covers = new Map()
    for (const r of rows.filter(isRebar))
      for (const p of r.parts || []) {
        const hit = str(p.cutBasis).match(/assumed (\d+) mm cover/)
        if (hit) covers.set(`${p.role === 'links' ? 'Links' : kindTitle(p.kind)} ${hit[1]} mm`, true)
      }
    if (num(ex.cover_mm) > 0) items.push(bullet('Cover', `${ex.cover_mm} mm from drawing.`))
    else if (covers.size) items.push(bullet('Cover', `Assumed where not written. ${cap([...covers.keys()].sort().join(', ').toLowerCase())}.`))
    else items.push(bullet('Cover', 'Assumed where not written.'))

    if (num(ex.laps?.mm) > 0) items.push(bullet('Laps', `${ex.laps.mm} mm from drawing.`))
    else if (num(ex.laps?.factor) > 0) items.push(bullet('Laps', `${ex.laps.factor}d from drawing.`))
    else items.push(bullet('Laps', `${RC_DEFAULTS.lapDiameters}d assumed.`))

    const allWritten = cuts.length > 0 && cuts.every((c) => c.startsWith('written'))
    items.push(bullet('Bar lengths', allWritten ? 'Written on drawing.' : 'Assumed from member sizes.'))
    for (const r of rows.filter(isRebar)) {
      const range = rangeOfParts(r.parts || [])
      if (range) items.push(bullet(`${r.section || r.id} range`, `ASSUMED bar extents. ${rangeText(range)}.`))
    }
    for (const m of rows.filter((r) => r.memberKind && assumedDims(r))) items.push(bullet(m.material, `${cap(dimsText(assumedDims(m)))} assumed.`))
    rest = missing.filter((item) => !/^(cover|laps|bar lengths)$/i.test(item))
  } else {
    const assumed = rows.filter((r) => isAssumed(statusOf(r)))
    if (project.jobType === 'gate' && project.gate?.width) items.push(bullet('Gate size', `${project.gate.width} m wide × ${project.gate.height} m high.`))
    else if (assumed.length) items.push(bullet('Assumed figures', `${assumed.length} of ${rows.length} items. Open a quantity to see its proof.`))
    if (project.bendingSchedule?.marks?.length) items.push(bullet('Bar lengths', 'Taken from the bending schedule.'))
  }
  if (rest.length) items.push(bullet('Not written', stop(cap(rest.join(', ')))))
  if (!items.length) items.push(bullet('Figures', 'Taken from the drawing.'))

  const web = ex.web_sources || ex.sources
  const rules = rulesForDrawing(project.drawingType, project.jobType || views.jobType)
  return {
    items,
    closing: project.jobType === 'gate' ? 'Confirm the gate size and sections before ordering.' : rc ? 'Confirm conflicts, cover and laps before ordering.' : 'Confirm thickness, missing lengths, doubled members and overhangs before ordering.',
    sources: [
      bullet('Source', Array.isArray(web) && web.length ? stop(web.join('; ')) : 'Unit weights and prices from the Zimbabwe material library. No browser search used.'),
      bullet('Drawing type', `${cap(rules.id.replace(/_/g, ' ')).replace(/^Rc/, 'RC')}. Priced per ${rules.priceUnit}.`),
    ],
  }
}

const entryFor = (row, extra = {}) => ({
  id: row.id,
  label: row.material,
  value: num(row.lengthM),
  qty: rowQty(row),
  status: statusOf(row),
  conflict: isConflict(row.status),
  editId: row.id,
  intro: [],
  groups: [],
  ...extra,
})

export function buildTakeoffProof(views = {}, project = {}) {
  const rows = views.totals || []
  const engine = rows.some((r) => r.rcEngine)
  const rc = engine || (project.jobType || views.jobType) === 'rc_columns'
  const members = new Map(rows.filter((r) => r.rcEngine && r.memberKind).map((r) => [r.lineIds?.[0], r]))
  const used = new Set()
  const take = (row) => {
    used.add(row.id)
    return row
  }

  const summary = []
  const sections = []

  const concreteRow = rc ? rows.find(isConcrete) : null
  if (concreteRow) {
    take(concreteRow)
    const label = totalName(concreteRow, 'Total concrete')
    const total = entryFor(concreteRow, { label, total: true })
    summary.push(total)
    if (engine) {
      members.forEach((m) => used.add(m.id))
      const proofs = (concreteRow.parts || []).map((p) => ({ part: p, proof: p.memberId ? concreteProof(p, members.get(p.memberId)) : plainProof(p, 'm3') }))
      const items = groupByKind(proofs.map((x) => x.proof)).map((g) => {
        const parts = proofs.filter((x) => g.rows.includes(x.proof)).map((x) => x.part)
        return { id: `concrete-${g.title}`, label: g.title, value: sumOf(parts), qty: qtyText(sumOf(parts), 'm3'), intro: [bullet('Basis', 'Count × length × width × height, in m.')], groups: [{ title: '', rows: g.rows }] }
      })
      sections.push({ title: 'Concrete', items, total: { ...sumItem('sum-concrete', label, items, 'm3'), qty: total.qty, editId: concreteRow.id, conflict: total.conflict } })
    } else {
      sections.push({ title: 'Concrete', items: [], total: { ...total, ...genericProof(concreteRow, project) } })
    }
  }

  const formRows = rc ? rows.filter(isFormwork) : []
  const formTotal = formRows.find((r) => !r.rcMeta?.subtotal)
  if (formTotal) {
    formRows.forEach(take)
    const label = totalName(formTotal, 'Total formwork')
    const total = entryFor(formTotal, { label, total: true })
    summary.push(total)
    if (engine) {
      const items = formRows.filter((r) => r.rcMeta?.subtotal).map((r) => {
        const basis = str(r.basis).match(/^Formwork to (.+?) = (.+)$/)
        return entryFor(r, {
          label: r.material === r.id ? cap(r.id.replace(/^Formwork to /, '')) : r.material,
          intro: basis ? [bullet('Basis', `${cap(basis[2])}, in m.${/sides only/.test(basis[1]) ? ' Sides only.' : ''}`)] : [],
          conflict: isConflict(r.status) && !(r.parts || []).some((p) => isConflict(members.get(p.memberId)?.status)),
          groups: [{ title: '', rows: (r.parts || []).map((p) => formworkProof(p, members.get(p.memberId))) }],
        })
      })
      sections.push({ title: 'Formwork', items, total: { ...sumItem('sum-formwork', label, items, 'm2'), qty: total.qty, conflict: total.conflict } })
    } else {
      sections.push({ title: 'Formwork', items: [], total: { ...total, ...genericProof(formTotal, project) } })
    }
  }

  const tables = []
  const rebar = rc ? rows.filter(isRebar).map(take) : []
  if (rebar.length) {
    const items = rebar.map((row) => {
      if (row.rcEngine) {
        const parts = row.parts || []
        const known = parts.length && parts.every((p) => p.perMember)
        const main = (str(row.assumption).match(/Includes ([\d.]+) m of column main bars/) || [])[1]
        const intro = known ? [bullet('Basis', 'Bars per member × members × cut length (mm) / 1000.')] : []
        if (known && main) intro.push(bullet('Column main bars', `${qtyText(main, 'm')} included.`))
        intro.push(...rangeBullet(parts))
        return entryFor(row, { count: known ? qtyText(parts.reduce((s, p) => s + p.perMember * p.times, 0), 'pcs') : '–', intro, groups: groupByKind(parts.map(rebarProof)) })
      }
      const marks = bendingMarks(row, project)
      return entryFor(row, { count: marks.length ? qtyText(marks.reduce((s, m) => s + num(m.qty), 0), 'pcs') : '–', ...genericProof(row, project) })
    })
    summary.push(...items)
    tables.push({ title: 'Rebar', columns: ['Material', 'Bars', 'Total length', 'Status'], groups: [{ title: '', items }] })
  }

  const others = rows.filter((r) => !used.has(r.id))
  if (others.length) {
    const items = others.map((row) => ({
      ...entryFor(row, { count: unitOf(row) === 'm' && num(row.qty) > 0 ? qtyText(row.qty, 'pcs') : '–', ...genericProof(row, project) }),
      group: rc ? '' : steelGroup(row),
    }))
    const order = [...STEEL_GROUPS.slice(2), ...STEEL_GROUPS.slice(0, 2)].map(([t]) => t).concat('')
    const groups = order
      .map((title) => ({ title: title || 'Other', items: items.filter((i) => i.group === title) }))
      .filter((g) => g.items.length)
    if (groups.length === 1) groups[0].title = ''
    // Steel and gate drawings summarise by member group, so the list is not repeated.
    if (rc || !groups[0].title) summary.push(...items)
    else {
      for (const g of groups) {
        for (const unit of ['m', 'm2', 'm3', 'pcs']) {
          const same = g.items.filter((i) => i.qty.endsWith(` ${unit}`))
          if (!same.length) continue
          const value = same.reduce((s, i) => s + parseFloat(i.qty), 0)
          const status = (same.find((i) => isConflict(i.status)) || same.find((i) => isAssumed(i.status)) || same[0]).status
          summary.push({ id: `sum-${g.title}-${unit}`, label: g.title, qty: qtyText(value, unit), status })
        }
      }
    }
    tables.push({ title: rc ? 'Other materials' : 'Materials', columns: ['Material', 'Pieces', 'Quantity', 'Status'], groups })
  }

  const { checks, passed } = buildChecks(views, rows, project)
  return {
    summary,
    checks,
    passed,
    conflictDefault: checks.filter((c) => c.options?.some((o) => o.field === 'choice')).length > 1 ? views.conflictDefault || '' : '',
    sections,
    tables,
    assumptions: buildAssumptions(views, rows, project, engine),
  }
}

/** Short wording for the formula popup of one RC row. */
export function popupProofFor(row, views = {}) {
  const members = new Map((views.totals || []).filter((r) => r.rcEngine && r.memberKind).map((r) => [r.lineIds?.[0], r]))
  if (row.memberKind) {
    const proof = concreteProof({ id: row.id, formula: row.formula, lengthM: row.lengthM }, row)
    return { conflict: proof.conflict, notes: proof.details, source: proof.source, groups: [] }
  }
  const parts = row.parts || []
  const groups =
    row.unit === 'm'
      ? groupByKind(parts.map(rebarProof))
      : row.unit === 'm3'
        ? groupByKind(parts.map((p) => (p.memberId ? concreteProof(p, members.get(p.memberId)) : plainProof(p, 'm3'))))
        : [{ title: '', rows: parts.map((p) => formworkProof(p, members.get(p.memberId))) }]
  return { conflict: isConflict(row.status), notes: row.unit === 'm' ? rangeBullet(parts) : [], source: '', groups }
}

/* ---------- Weight and price ---------- */

const money = formatMoney

export function buildStageProof(stage, views = {}, project = {}) {
  const weight = stage === 'weight_audit'
  // Concrete and formwork rows with no weight add nothing to this proof.
  const rows = weight
    ? (views.weightRows || []).filter((row) => !['m3', 'm2'].includes(row.unit) || num(row.totalKg) > 0)
    : views.priceRows || []
  const items = rows.map((row) => {
    const label = row.material || row.description
    const pieces = row.kind && row.kind !== 'linear'
    const working = weight
      ? `${pieces ? `${row.qty || 0} pcs × ${round(row.kgPerM)} kg` : `${qtyText(row.lengthM, 'm')} × ${round(row.kgPerM)} kg/m`} = ${qtyText(row.totalKg, 'kg')}.`
      : `${row.quantityLabel} × ${money(row.unitPrice)} = ${money(row.totalPrice)}.`
    return {
      id: `${stage}-${row.id}`,
      label,
      qty: weight ? qtyText(row.totalKg, 'kg') : money(row.totalPrice),
      status: statusOf(row),
      conflict: isConflict(row.status),
      intro: !weight && row.userPrice ? [bullet('Edited', 'This account set the unit price.')] : row.userCorrected ? [bullet('Edited', 'This account changed this row.')] : [],
      groups: [{ title: '', rows: [{ id: `${row.id}-w`, label: weight ? 'Weight' : 'Price', working, details: [], source: row.source ? sourceText(row.source) : '' }] }],
    }
  })
  const rc = (project.jobType || views.jobType) === 'rc_columns'
  return {
    title: weight ? 'Weight proof' : 'Price proof',
    column: weight ? 'Weight' : 'Price',
    items,
    total: weight ? { label: 'Total weight', qty: qtyText(rows.reduce((s, r) => s + num(r.totalKg), 0), 'kg') } : { label: 'Material total', qty: money(views.materialCost) },
    notes: [
      bullet('Basis', weight ? 'Quantity × unit weight.' : 'Quantity × unit price.'),
      bullet('Source', project.memberTakeoff?.sketch ? (weight ? 'Unit weights from the material library, the full section size, or your entry.' : 'Prices from the material library or your saved rates.') : 'Unit weights and prices from the Zimbabwe material library.'),
      ...(project.memberTakeoff?.sketch
        ? rows.some((r) => isAssumed(statusOf(r))) ? [bullet('Before ordering', weight ? 'Confirm the estimated unit weights.' : 'Confirm the estimated unit prices.')] : []
        : rows.some((r) => isAssumed(statusOf(r))) ? [bullet('Before ordering', rc ? 'Confirm conflicts, cover and laps.' : 'Confirm thickness, missing lengths, doubled members and overhangs.')] : []),
    ],
  }
}

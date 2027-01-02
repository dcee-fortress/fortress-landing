import { Fragment, useEffect, useMemo, useState } from 'react'
import { LOW_CONFIDENCE, calculateSketch, lockSketchExtraction, partWorking, rowTotal, sketchAmount } from '@/lib/vision/sketchTakeoff'
import { sketchCropImage } from './sketchImages'
import { StageProof, TakeoffStatus } from './TakeoffProof'

const TYPES = ['I Beam', 'H Beam', 'Channel', 'Angle', 'Tube', 'Pipe', 'Flat bar', 'Round bar', 'Square bar', 'Plate', 'Bolt']
const percent = (c) => `${Math.round((Number(c) || 0) * 100)}%`
const blank = (v) => (v == null ? '' : String(v))

function CropLink({ crop, onShow }) {
  if (!crop) return null
  return onShow ? (
    <button type="button" className="takeoff-link" onClick={() => onShow(crop)}>{crop.name}</button>
  ) : (
    <span>{crop.name}</span>
  )
}

function CropViewer({ src, crop, onClose }) {
  const [image, setImage] = useState({ crop: null, url: '' })
  useEffect(() => {
    let live = true
    if (crop && src) sketchCropImage(src, crop).then((url) => live && setImage({ crop, url })).catch(() => live && setImage({ crop, url: '' }))
    return () => {
      live = false
    }
  }, [src, crop])
  if (!crop) return null
  return (
    <div className="sketch-crop" role="dialog" aria-label={`Proof: ${crop.name}`}>
      <div>
        <strong>{crop.name}</strong>
        <button type="button" className="takeoff-edit" onClick={onClose}>Close</button>
      </div>
      {image.crop !== crop ? <p>Loading…</p> : image.url ? <img src={image.url} alt={`Proof from ${crop.name}`} /> : <p>This crop could not be shown.</p>}
    </div>
  )
}

const flagText = (f) => {
  const amount = f.lengthEachM && f.quantity ? `${f.quantity} × ${sketchAmount(f.lengthEachM)} = ${sketchAmount(f.totalLengthM)}. ` : f.totalLengthM ? `${sketchAmount(f.totalLengthM)} total. ` : ''
  return `${amount}${f.reason}.`
}

function Flags({ items, onShow, onUse }) {
  if (!items.length) return null
  return (
    <section>
      <h3>FLAGGED / ASSUMED</h3>
      <p className="takeoff-hint">Left out of the totals.</p>
      <div className="takeoff-checks" role="status" aria-label="Flagged and assumed items">
        {items.map((f, i) => (
          <ul key={i} className="takeoff-list takeoff-check">
            <li>
              <TakeoffStatus status={f.status} /> <strong>{f.item}</strong>
              {f.sectionType && f.status === 'ASSUMED' ? ` (${f.sectionType})` : ''}: {flagText(f)} <CropLink crop={f.crop} onShow={onShow} />{' '}
              {onUse ? <button type="button" className="takeoff-edit" aria-label={`Add ${f.item}`} onClick={() => onUse(f)}>Add to rows</button> : null}
            </li>
          </ul>
        ))}
      </div>
    </section>
  )
}

const toDraft = (r) => ({ ...r, sectionType: r.sectionType || '', sectionSize: blank(r.sectionSize), quantity: blank(r.quantity), lengthEachM: blank(r.lengthEachM), totalLengthM: blank(r.totalLengthM) })

function SketchConfirm({ sketch, onConfirm, onCancel, onShow }) {
  const [rows, setRows] = useState(() => sketch.rows.map(toDraft))
  const [errors, setErrors] = useState([])
  const change = (id, patch) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const add = (f) =>
    setRows((prev) => [
      ...prev,
      toDraft({ id: `new-${Date.now()}-${prev.length}`, sectionType: f?.sectionType || '', sectionSize: f?.sectionSize, quantity: f?.quantity, lengthEachM: f?.lengthEachM, direct: Boolean(f && !f.lengthEachM && f.totalLengthM), totalLengthM: f && !f.lengthEachM ? f.totalLengthM : null, crop: f?.crop || null, fromFlag: f?.item || '', where: f?.item || 'Added by you' }),
    ])
  const submit = (event) => {
    event.preventDefault()
    const result = lockSketchExtraction(sketch, rows.map((r) => ({ ...r, totalLengthM: r.direct ? r.totalLengthM : '' })))
    setErrors(result.errors)
    if (!result.errors.length) onConfirm(result.sketch)
  }
  const field = (r, key, label, props = {}) => (
    <label>
      <span>{label}</span>
      <input value={r[key]} onChange={(e) => change(r.id, { [key]: e.target.value })} {...props} />
    </label>
  )
  const number = { type: 'number', min: '0', step: 'any', inputMode: 'decimal' }
  return (
    <form onSubmit={submit} noValidate>
      <section>
        <h3>{sketch.locked ? 'Correct sketch members' : 'Confirm sketch members'}</h3>
        <p className="takeoff-hint">
          {sketch.locked ? 'Totals are recalculated from these rows only. The sketch is not read again.' : 'Some readings are uncertain. Check, edit, delete or add rows. Nothing is calculated until you confirm.'}
        </p>
        <datalist id="sketch-types">{TYPES.map((t) => <option key={t} value={t} />)}</datalist>
        {rows.map((r, i) => {
          const low = r.confidence != null && r.confidence < LOW_CONFIDENCE
          const total = rowTotal(r)
          return (
            <fieldset key={r.id} className={`sketch-row${low ? ' sketch-row-low' : ''}`}>
              <legend>Row {i + 1}: {r.where}</legend>
              {r.note || r.proofLabel ? (
                <p className="takeoff-hint">
                  {low ? <strong className="takeoff-text-assumed">{r.note || 'Low confidence'} ({percent(r.confidence)}). </strong> : null}
                  {r.proofLabel ? `Read: ${r.proofLabel}. ` : ''}
                  <CropLink crop={r.crop} onShow={onShow} />
                </p>
              ) : null}
              <div className="sketch-fields">
                {field(r, 'sectionType', 'Section type', { list: 'sketch-types' })}
                {field(r, 'sectionSize', 'Size')}
                {field(r, 'quantity', 'Quantity', { ...number, step: '1' })}
                {r.piece ? null : field(r, 'lengthEachM', 'Length each (m)', { ...number, onChange: (e) => change(r.id, { lengthEachM: e.target.value, direct: false }) })}
                {r.piece ? null : field(r, 'totalLengthM', 'Total length (m)', { ...number, value: r.direct ? r.totalLengthM : total ? String(total) : '', onChange: (e) => change(r.id, { totalLengthM: e.target.value, direct: e.target.value !== '', lengthEachM: '' }) })}
              </div>
              <button type="button" className="takeoff-edit" aria-label={`Delete row ${i + 1}`} onClick={() => setRows((prev) => prev.filter((x) => x.id !== r.id))}>Delete</button>
            </fieldset>
          )
        })}
        <button type="button" className="takeoff-edit" onClick={() => add()}>+ Add row</button>
        {errors.length ? <div role="alert" className="takeoff-text-conflict">{errors.map((e) => <p key={e}>{e}</p>)}</div> : null}
        <div className="sketch-actions">
          <button type="submit" className="fab-next-btn">Confirm and calculate</button>
          {onCancel ? <button type="button" className="takeoff-edit" onClick={onCancel}>Cancel</button> : null}
        </div>
      </section>
      <Flags items={sketch.flagged.filter((f) => !rows.some((r) => r.fromFlag === f.item))} onShow={onShow} onUse={add} />
    </form>
  )
}

export default function SketchTakeoff({ views, project, imageSrc = '', onConfirm, onWeight, onSize, showStages = false, readOnly = false }) {
  const sketch = project.memberTakeoff.sketch
  const out = useMemo(() => calculateSketch(sketch), [sketch])
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState('')
  const [crop, setCrop] = useState(null)
  const onShow = imageSrc ? setCrop : null
  const viewer = <CropViewer src={imageSrc} crop={crop} onClose={() => setCrop(null)} />

  if (out.pending || editing) {
    return (
      <div className="takeoff-proof">
        {viewer}
        <SketchConfirm sketch={sketch} onShow={onShow} onCancel={out.pending ? null : () => setEditing(false)} onConfirm={(next) => { setEditing(false); onConfirm(next) }} />
      </div>
    )
  }

  const rows = out.members.map((m) => {
    const row = views.weightRows.find((w) => w.id === m.material) || views.totals.find((t) => t.id === m.material) || {}
    return { m, row, kg: Number(row.kgPerM) || 0, amount: m.piece ? m.quantity : m.totalLengthM }
  })
  const missing = rows.filter((r) => !(r.kg > 0))
  const canEdit = !readOnly && !showStages

  return (
    <div className="takeoff-proof">
      {viewer}
      <section>
        <h3>Materials</h3>
        <p className="takeoff-hint">
          Sketch. {sketch.sections.length} section {sketch.sections.length === 1 ? 'label' : 'labels'} confirmed{sketch.confirmedBy === 'user' ? ' by you' : ''}. Tap a row to see its proof.
        </p>
        <table className="takeoff-table takeoff-table-4 takeoff-table-wide" aria-label="Materials">
          <thead>
            <tr>{['Material', 'Total length', 'Unit weight', 'Total weight'].map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(({ m, row, kg, amount }) => (
              <Fragment key={m.material}>
                <tr className="takeoff-row" onClick={() => setOpen(open === m.material ? '' : m.material)}>
                  <td>
                    <button type="button" className="takeoff-toggle" aria-expanded={open === m.material}>
                      <span aria-hidden="true" className="takeoff-caret">{open === m.material ? '▾' : '▸'}</span>{m.material}
                    </button>
                  </td>
                  <td className="takeoff-num">{sketchAmount(amount, m.piece)}</td>
                  <td className="takeoff-num">{kg > 0 ? `${kg} ${m.piece ? 'kg each' : 'kg/m'}` : 'Needed'}</td>
                  <td className="takeoff-num">{kg > 0 ? `${(Number(row.totalKg) || amount * kg).toFixed(2)} kg` : '–'}</td>
                </tr>
                {open === m.material ? (
                  <tr>
                    <td colSpan={4} className="takeoff-open-cell">
                      <div className="takeoff-proof-body">
                        <ul className="takeoff-list">
                          <li><strong>Section: </strong>{m.sectionType} {m.sectionSize || '(size not given)'}. <CropLink crop={m.crop} onShow={onShow} /></li>
                          <li><strong>Status: </strong><TakeoffStatus status={m.status} /> Confidence {percent(m.confidence)}.</li>
                          {kg > 0 ? <li><strong>Unit weight: </strong>{kg === m.unitWeight ? m.unitWeightSource : 'Entered by you'}.</li> : null}
                          {m.parts.map((p, i) => (
                            <li key={i}>
                              <strong>{p.where}: </strong>{partWorking(p, m.piece)}.
                              <small className="takeoff-source">Proof: {p.proofLabel}. <CropLink crop={p.crop} onShow={onShow} /></small>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </section>

      {missing.length && canEdit ? (
        <section className="takeoff-checks sketch-ask" aria-label="Unit weight needed">
          <p><strong>Unit weight needed.</strong> These sizes are missing or not in the material library, so only length is shown.</p>
          {missing.map(({ m }) => <WeightAsk key={m.material} member={m} onWeight={onWeight} onSize={onSize} />)}
        </section>
      ) : null}

      <section>
        <h3>Members</h3>
        <table className="takeoff-table takeoff-table-4 takeoff-table-members" aria-label="Members">
          <thead>
            <tr>{['Member', 'Qty', 'Length', 'Total'].map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {out.members.flatMap((m) =>
              m.parts.map((p, i) => (
                <tr key={`${m.material}-${i}`}>
                  <td>{m.material}: {p.where}</td>
                  <td className="takeoff-num">{p.quantity ?? '–'}</td>
                  <td className="takeoff-num">{p.lengthEachM == null ? '–' : sketchAmount(p.lengthEachM)}</td>
                  <td className="takeoff-num">{sketchAmount(m.piece ? p.quantity : p.totalLengthM, m.piece)}</td>
                </tr>
              )),
            )}
          </tbody>
        </table>
        <p className="takeoff-text-ok"><strong>Reconciled.</strong> Member rows add up to each material total.</p>
        {canEdit ? <button type="button" className="takeoff-edit" onClick={() => setEditing(true)}>Correct members</button> : null}
      </section>

      {showStages && views.priceRows?.length ? <StageProof stage="price_audit" views={views} project={project} embedded /> : null}
      <Flags items={out.flagged} onShow={onShow} />
    </div>
  )
}

function WeightAsk({ member, onWeight, onSize }) {
  const [kg, setKg] = useState('')
  const [size, setSize] = useState(member.sectionSize || '')
  const [note, setNote] = useState('')
  const apply = (event) => {
    event.preventDefault()
    if (Number(kg) > 0) return onWeight(member.material, kg)
    if (size.trim() && size.trim() !== (member.sectionSize || '')) {
      if (!onSize(member, size.trim())) setNote('That size has no known unit weight. Enter kg/m.')
      return
    }
    setNote('Enter a unit weight or a new size.')
  }
  return (
    <form className="sketch-fields sketch-ask-row" onSubmit={apply}>
      <strong>{member.material}</strong>
      <label><span>Size</span><input aria-label={`${member.material} size`} value={size} onChange={(e) => setSize(e.target.value)} /></label>
      <label><span>{member.piece ? 'kg each' : 'kg/m'}</span><input aria-label={`${member.material} unit weight`} type="number" min="0" step="any" value={kg} onChange={(e) => setKg(e.target.value)} /></label>
      <button type="submit" className="takeoff-edit">Apply</button>
      {note ? <small role="alert">{note}</small> : null}
    </form>
  )
}

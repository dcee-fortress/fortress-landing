import { Fragment, useState } from 'react'
import { TakeoffStatus } from './TakeoffProof'

const Notes = ({ items = [] }) =>
  items.length ? (
    <ul className="takeoff-list">
      {items.map((item, i) => (
        <li key={i}>
          <strong>{item.label}: </strong>
          {item.text}
        </li>
      ))}
    </ul>
  ) : null

const Source = ({ text }) =>
  text ? (
    <small className="takeoff-source">
      <strong>Source:</strong> {text}
    </small>
  ) : null

export default function FormulaAuditPopup({
  title = 'Formula',
  rows = [],
  formula = '',
  resultLabel = '',
  view = null,
  basis = '',
  origin = '',
  dims = [],
  options = [],
  fixedTotal = false,
  focusField = '',
  onSaveDims,
  onSave,
  onSaveRow,
  onClose,
}) {
  const [draft, setDraft] = useState(formula)
  const [openId, setOpenId] = useState('')
  const opened = rows.find((row) => row.id === openId)
  const [rowDraft, setRowDraft] = useState('')
  const [dimDraft, setDimDraft] = useState(() => Object.fromEntries(dims.map((d) => [d.field, String(d.value)])))
  const [dimError, setDimError] = useState('')

  const shown = new Map((view?.groups || []).flatMap((g) => g.rows).map((r) => [r.id, r]))
  const intro = view ? (
    <>
      {view.conflict ? (
        <p className="takeoff-conflict-note">
          Status: <TakeoffStatus status="CONFLICT" />, see Checks.
        </p>
      ) : null}
      <Notes items={view.notes} />
      <Source text={view.source} />
    </>
  ) : origin ? (
    <p className="formula-audit-origin">{origin}</p>
  ) : null

  const openRow = (row) => {
    setOpenId(row.id)
    setRowDraft(row.formula || row.detail || '')
  }

  if (dims.length) {
    const value = (field) => Number(dimDraft[field]) || 0
    const volume = value('count') * value('lengthM') * value('widthM') * value('heightM')
    const save = () => {
      if (dims.some((d) => !(value(d.field) > 0))) {
        setDimError('Every value must be greater than 0.')
        return
      }
      const changed = {}
      for (const d of dims) if (value(d.field) !== Number(d.value)) changed[d.field] = value(d.field)
      onSaveDims?.(changed)
    }
    return (
      <div className="formula-audit-backdrop" onClick={onClose}>
        <div className="formula-audit" role="dialog" aria-label={title} onClick={(event) => event.stopPropagation()}>
          <h2>{title}</h2>
          <p className="formula-audit-formula">{basis}</p>
          <p className="formula-audit-formula">
            {value('count')} × {value('lengthM')} × {value('widthM')} × {value('heightM')} = {volume.toFixed(3)} m3
          </p>
          {intro}
          {options.length ? (
            <div className="formula-audit-rows" role="group" aria-label="Choose the value to calculate with">
              {options.map((o) => (
                <button
                  key={`${o.field}-${o.value}`}
                  type="button"
                  className="formula-audit-row formula-audit-working"
                  aria-pressed={o.selected}
                  onClick={() => onSaveDims?.({ [o.field]: o.value })}
                >
                  <strong>{o.selected ? '✓ ' : 'Use '}{o.label}</strong>
                  <span>
                    {o.concreteM3} m3 concrete · {o.formworkM2} m2 formwork
                    {o.linkCutMm ? ` · link cut ${o.linkCutMm} mm (${o.linkM} m of links)` : ''}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="formula-audit-dims">
            {dims.map((d) => (
              <label key={d.field}>
                {d.label}
                {d.field === 'count' ? '' : ' (m)'}
                <input
                  type="number"
                  min="0"
                  step={d.field === 'count' ? '1' : '0.005'}
                  autoFocus={d.field === focusField}
                  value={dimDraft[d.field]}
                  onChange={(event) => setDimDraft((prev) => ({ ...prev, [d.field]: event.target.value }))}
                  onKeyDown={(event) => event.key === 'Enter' && save()}
                />
              </label>
            ))}
          </div>
          {dimError ? <p className="form-error">{dimError}</p> : null}
          <div className="formula-audit-actions">
            <button type="button" className="formula-audit-save" aria-label="Save formula" onClick={save}>
              ✓
            </button>
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="formula-audit-backdrop" onClick={onClose}>
      <div
        className="formula-audit"
        role="dialog"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{title}</h2>
        {opened ? (
          <div className="formula-audit-deep">
            <button type="button" className="formula-audit-back" onClick={() => setOpenId('')}>
              Back
            </button>
            {shown.get(opened.id) ? (
              <div>
                <Notes items={[{ label: shown.get(opened.id).label, text: shown.get(opened.id).working }, ...shown.get(opened.id).details]} />
                <Source text={shown.get(opened.id).source} />
              </div>
            ) : (
              <>
                <p>{opened.label} = {opened.value}</p>
                <pre>{opened.detail || opened.formula}</pre>
              </>
            )}
            <label>
              Formula
              <textarea rows={4} value={rowDraft} onChange={(event) => setRowDraft(event.target.value)} />
            </label>
            <div className="formula-audit-actions">
              <button
                type="button"
                className="formula-audit-save"
                aria-label="Save formula"
                onClick={() => onSaveRow?.(opened, rowDraft)}
              >
                ✓
              </button>
            </div>
          </div>
        ) : (
          <>
            {basis ? <p className="formula-audit-formula">{basis}</p> : null}
            {intro}
            <div className="formula-audit-rows">
              {view
                ? view.groups.map((group, g) => (
                    <Fragment key={g}>
                      {group.title ? <h4 className="takeoff-popup-group">{group.title}</h4> : null}
                      {group.rows.map((item) => {
                        const row = rows.find((r) => r.id === item.id)
                        return row ? (
                          <button key={row.id} type="button" className="formula-audit-row formula-audit-working" onClick={() => openRow(row)}>
                            <span><strong>{item.label}: </strong>{item.working}</span>
                            {item.details.map((d, i) => (
                              <span key={i}><strong>{d.label}: </strong>{d.text}</span>
                            ))}
                            <Source text={item.source} />
                          </button>
                        ) : null
                      })}
                    </Fragment>
                  ))
                : rows.map((row) =>
                row.working ? (
                  <button key={row.id} type="button" className="formula-audit-row formula-audit-working" onClick={() => openRow(row)}>
                    <strong>{row.label}</strong>
                    <span className="formula-audit-formula">{row.working}</span>
                    {row.note ? <small>{row.note}</small> : null}
                  </button>
                ) : (
                  <button key={row.id} type="button" className="formula-audit-row" onClick={() => openRow(row)}>
                    <span>{row.label} = {row.value}</span>
                  </button>
                ),
              )}
            </div>
            {formula && !basis ? <p className="formula-audit-formula">{formula}</p> : null}
            {fixedTotal ? null : (
              <label>
                Formula
                <textarea rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} />
              </label>
            )}
            {resultLabel ? <p className="formula-audit-result">{resultLabel}</p> : null}
            <div className="formula-audit-actions">
              {fixedTotal ? null : (
                <button type="button" className="formula-audit-save" aria-label="Save formula" onClick={() => onSave?.(draft)}>
                  ✓
                </button>
              )}
              <button type="button" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

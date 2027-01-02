import { Fragment, useMemo, useState } from 'react'
import { buildStageProof, buildTakeoffProof, statusTone } from './takeoffProofModel'

export function TakeoffStatus({ status }) {
  const text = status || 'ASSUMED'
  return <span className={`takeoff-status takeoff-status-${statusTone(text)}`}>{text}</span>
}

const ConflictNote = ({ onJump }) => (
  <p className="takeoff-conflict-note">
    Status: <TakeoffStatus status="CONFLICT" />,{' '}
    {onJump ? (
      <button type="button" className="takeoff-link" onClick={onJump}>
        see Checks
      </button>
    ) : (
      'see Checks'
    )}
    .
  </p>
)

const Source = ({ text, label = 'Source' }) =>
  text ? (
    <small className="takeoff-source">
      <strong>{label}:</strong> {text}
    </small>
  ) : null

const Line = ({ label, text }) => (
  <li>
    {label ? <strong>{label}: </strong> : null}
    {text}
  </li>
)

const Lines = ({ items = [] }) =>
  items.length ? (
    <ul className="takeoff-list">
      {items.map((item, i) => (
        <Line key={i} {...item} />
      ))}
    </ul>
  ) : null

function Proof({ item, onEdit, onJump }) {
  return (
    <div className="takeoff-proof-body">
      {item.conflict ? <ConflictNote onJump={onJump} /> : null}
      <Lines items={item.intro} />
      {item.groups.map((group, g) => (
        <div key={g} className="takeoff-group">
          {group.title ? <h4>{group.title}</h4> : null}
          {group.rows.map((row) => (
            <div key={row.id} className="takeoff-proof-row">
              <ul className="takeoff-list">
                <Line label={row.label} text={row.working} />
                {row.details.map((d, i) => (
                  <Line key={i} {...d} />
                ))}
              </ul>
              {row.conflict ? <ConflictNote onJump={onJump} /> : null}
              <Source text={row.source} />
              {onEdit && row.editId ? (
                <button type="button" className="takeoff-edit" aria-label={`Edit ${row.label}`} onClick={() => onEdit(row.editId)}>
                  Edit sizes
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ))}
      {onEdit && item.editId ? (
        <button type="button" className="takeoff-edit" aria-label={`Edit ${item.label}`} onClick={() => onEdit(item.editId)}>
          Edit formula
        </button>
      ) : null}
    </div>
  )
}

function useOpen() {
  const [open, setOpen] = useState(() => new Set())
  const toggle = (id) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return [(id) => open.has(id), toggle]
}

const Toggle = ({ item, open, onToggle, children }) => (
  <button type="button" className="takeoff-toggle" aria-expanded={open} aria-label={`${item.label} ${item.qty}, show proof`} onClick={onToggle}>
    <span aria-hidden="true" className="takeoff-caret">{open ? '▾' : '▸'}</span>
    {children}
  </button>
)

function ProofTable({ columns, groups, onEdit, onJump, footer }) {
  const [isOpen, toggle] = useOpen()
  const withCount = columns.length === 4
  return (
    <table className={`takeoff-table${withCount ? ' takeoff-table-4' : ''}${columns[1] === 'Pieces' ? ' takeoff-table-wide' : ''}`}>
      <thead>
        <tr>
          {columns.map((c) => (
            <th key={c} scope="col">{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <Fragment key={group.title}>
            {group.title ? (
              <tr className="takeoff-group-row">
                <th colSpan={columns.length} scope="colgroup">{group.title}</th>
              </tr>
            ) : null}
            {group.items.map((item) => (
              <Fragment key={item.id}>
                <tr className="takeoff-row" onClick={() => toggle(item.id)}>
                  <td>
                    <Toggle item={item} open={isOpen(item.id)}>{item.label}</Toggle>
                  </td>
                  {withCount ? <td>{item.count}</td> : null}
                  <td className="takeoff-num">{item.qty}</td>
                  <td><TakeoffStatus status={item.status} /></td>
                </tr>
                {isOpen(item.id) ? (
                  <tr>
                    <td colSpan={columns.length} className="takeoff-open-cell">
                      <Proof item={item} onEdit={onEdit} onJump={onJump} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </Fragment>
        ))}
      </tbody>
      {footer ? (
        <tfoot>
          <tr>
            <td>{footer.label}</td>
            <td className="takeoff-num">{footer.qty}</td>
            <td />
          </tr>
        </tfoot>
      ) : null}
    </table>
  )
}

function Choices({ options, disabled, onPick, name }) {
  return (
    <span className="takeoff-choices" role="group" aria-label={name}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={Boolean(o.selected)} disabled={disabled || !onPick} onClick={() => onPick(o)}>
          {o.selected ? '✓ ' : ''}
          {o.value[0].toUpperCase() + o.value.slice(1)}
        </button>
      ))}
    </span>
  )
}

function Check({ check, onChoose, locked }) {
  const [more, setMore] = useState(false)
  return (
    <ul className="takeoff-list takeoff-check">
      <li>
        <strong className={`takeoff-text-${statusTone(check.status)}`}>{check.label}: </strong>
        {check.text}
        <Source text={check.source} />
        {check.more?.length ? (
          <>
            {' '}
            <button type="button" className="takeoff-link" aria-expanded={more} onClick={() => setMore(!more)}>
              {more ? 'Less' : 'More detail'}
            </button>
          </>
        ) : null}
      </li>
      {check.impact ? <Line label="Impact" text={check.impact} /> : null}
      {more ? check.more.map((m, i) => <Line key={i} {...m} />) : null}
      {check.options?.length ? (
        <li>
          <strong>Choose value: </strong>
          <Choices
            name={`${check.label} value`}
            options={check.options}
            disabled={locked}
            onPick={onChoose ? (o) => onChoose(check.rowId, { [o.field]: o.value }) : null}
          />
        </li>
      ) : null}
    </ul>
  )
}

const jumpToChecks = () => document.getElementById('takeoff-checks')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

export function TakeoffProof({ views, project, onEdit, onChoose, onChooseDefault, locked = false, showStages = false }) {
  const model = useMemo(() => buildTakeoffProof(views, project), [views, project])
  const [isOpen, toggle] = useOpen()
  const edit = locked ? null : onEdit
  const hasChecks = model.checks.length > 0 || model.passed.length > 0
  const onJump = hasChecks ? jumpToChecks : null
  const { assumptions } = model

  return (
    <div className="takeoff-proof">
      <section>
        <h3>Summary</h3>
        {model.summary.length ? (
          <table className="takeoff-table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Quantity</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {model.summary.map((item) => (
                <tr key={item.id} className={item.total ? 'takeoff-total' : undefined}>
                  <td>{item.label}</td>
                  <td className="takeoff-num">{item.qty}</td>
                  <td><TakeoffStatus status={item.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>No quantities found on this drawing.</p>
        )}
      </section>

      {hasChecks ? (
        <section id="takeoff-checks">
          <h3>Checks</h3>
          {model.checks.length ? (
            <div className="takeoff-checks" role="status" aria-label="Take-off warnings">
              {model.conflictDefault && onChooseDefault ? (
                <ul className="takeoff-list takeoff-check">
                  <li>
                    <strong>All conflicts: </strong>
                    <Choices
                      name="Default for all conflicts"
                      disabled={locked}
                      options={['schedule', 'detail'].map((value) => ({ value, selected: model.conflictDefault === value }))}
                      onPick={(o) => onChooseDefault(o.value)}
                    />
                  </li>
                </ul>
              ) : null}
              {model.checks.map((check) => (
                <Check key={check.rowId ? check.label : check.id} check={check} onChoose={onChoose} locked={locked} />
              ))}
            </div>
          ) : null}
          {model.passed.length ? (
            <details className="takeoff-more">
              <summary>{model.passed.length} passed checks</summary>
              <Lines items={model.passed} />
            </details>
          ) : null}
        </section>
      ) : null}

      {model.sections.map((section) => (
        <section key={section.title}>
          <h3>{section.title}</h3>
          <ul className="takeoff-list takeoff-items">
            {[...section.items, section.total].map((item) => (
              <li key={item.id} className={item.total ? 'takeoff-total' : undefined}>
                <strong>{item.label}: </strong>
                <Toggle item={item} open={isOpen(item.id)} onToggle={() => toggle(item.id)}>{item.qty}</Toggle>.
                {isOpen(item.id) ? <Proof item={item} onEdit={edit} onJump={onJump} /> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {model.tables.map((table) => (
        <section key={table.title}>
          <h3>{table.title}</h3>
          <p className="takeoff-hint">Tap a row to see the proof.</p>
          <ProofTable columns={table.columns} groups={table.groups} onEdit={edit} onJump={onJump} />
        </section>
      ))}

      {showStages && views.weightRows?.length ? <StageProof stage="weight_audit" views={views} project={project} onJump={onJump} embedded /> : null}
      {showStages && views.priceRows?.length ? <StageProof stage="price_audit" views={views} project={project} onJump={onJump} embedded /> : null}

      <section>
        <h3>Assumptions</h3>
        <ul className="takeoff-list">
          {assumptions.items.map((item, i) => (
            <Line key={i} {...item} />
          ))}
          <li>{assumptions.closing}</li>
        </ul>
        {assumptions.sources.map((s) => (
          <Source key={s.label} label={s.label} text={s.text} />
        ))}
        <Source label="Editing" text="Edit a figure in the template. Fortress recalculates without reading the drawing again." />
      </section>
    </div>
  )
}

export function StageProof({ stage, views, project, onJump, embedded = false }) {
  const model = useMemo(() => buildStageProof(stage, views, project), [stage, views, project])
  const body = (
    <section>
      <h3>{model.title}</h3>
      {embedded ? null : <p className="takeoff-hint">Tap a row to see the proof.</p>}
      {model.items.length ? (
        <ProofTable columns={['Material', model.column, 'Status']} groups={[{ title: '', items: model.items }]} footer={model.total} onJump={onJump} />
      ) : (
        <p>Nothing to show here.</p>
      )}
      {embedded ? null : <Lines items={model.notes} />}
    </section>
  )
  return embedded ? body : <div className="takeoff-proof">{body}</div>
}

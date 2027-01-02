import { shortSentences } from './takeoffProofModel'
import { TakeoffStatus } from './TakeoffProof'

const isRule = (line = '') => /^[=-]{3,}$/.test(String(line).trim())
const BULLET = /^[•\-–*]\s+/
const LABEL = /^([^:=]{1,60}):\s+(.+)$/
const STATUS = /^(CALCULATED|CONFIRMED|ASSUMED|ESTIMATED|EST\. PRICE|MAX LENGTH|CONFLICT)\.?$/

const labelled = (text) => {
  const hit = text.match(LABEL)
  if (!hit) return text
  const status = hit[1] === 'Status' && hit[2].match(STATUS)
  return (
    <>
      <strong>{hit[1]}: </strong>
      {status ? <TakeoffStatus status={status[1]} /> : hit[2]}
    </>
  )
}

/** Turn stored chat text into headings, bullets and short paragraphs. */
function scriptBlocks(text = '') {
  const lines = String(text || '').split('\n')
  const blocks = []
  const last = () => blocks[blocks.length - 1]
  const addBullet = (value) => {
    if (last()?.type !== 'list') blocks.push({ type: 'list', items: [] })
    last().items.push(value)
  }
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim()
    const next = lines[index + 1] || ''
    if (line && isRule(next)) {
      blocks.push({ type: next.trim().startsWith('=') ? 'heading' : 'subhead', text: line })
      index += 1
      continue
    }
    if (!line) {
      if (blocks.length && last().type !== 'space') blocks.push({ type: 'space' })
      continue
    }
    if (/^(Browser )?[Ss]ource: /.test(line)) {
      blocks.push({ type: 'source', text: line })
      continue
    }
    if (line === 'Proof:') {
      blocks.push({ type: 'subhead', text: 'Proof' })
      continue
    }
    if (BULLET.test(line)) {
      addBullet(line.replace(BULLET, ''))
      continue
    }
    if (/^(grand )?total\b.*=/i.test(line)) {
      blocks.push({ type: 'total', text: line })
      continue
    }
    if (/^[^:]{2,60}:$/.test(line) || /^\d\. [A-Z][^.]*$/.test(line)) {
      blocks.push({ type: 'subhead', text: line.replace(/:$/, '') })
      continue
    }
    // One rebar proof line from the RC engine.
    const bar = line.match(/^(.+? = [\d.]+ m)\. Source: (.+?)\. Location: .*?Cut length: (.+)$/)
    if (bar) {
      blocks.push({ type: 'list', items: [bar[1], `Cut length: ${bar[3]}`] }, { type: 'source', text: `Source: ${bar[2]}` })
      continue
    }
    const sentences = shortSentences(line)
    if (sentences.length <= 2) blocks.push({ type: 'text', text: line })
    else sentences.forEach(addBullet)
  }
  return blocks
}

export default function DrawingScriptBody({ text = '', className = '' }) {
  return (
    <div className={`drawing-script ${className}`.trim()}>
      {scriptBlocks(text).map((block, index) => {
        if (block.type === 'space') return <div key={index} className="drawing-script-space" />
        if (block.type === 'heading') return <h3 key={index} className="drawing-script-heading">{block.text}</h3>
        if (block.type === 'subhead') return <h4 key={index} className="drawing-script-subhead">{block.text}</h4>
        if (block.type === 'source') return <small key={index} className="takeoff-source">{labelled(block.text)}</small>
        if (block.type === 'total') return <p key={index} className="drawing-script-text"><strong>{block.text}</strong></p>
        if (block.type === 'list') {
          return (
            <ul key={index} className="takeoff-list">
              {block.items.map((item, i) => <li key={i}>{labelled(item)}</li>)}
            </ul>
          )
        }
        return <p key={index} className="drawing-script-text">{labelled(block.text)}</p>
      })}
    </div>
  )
}

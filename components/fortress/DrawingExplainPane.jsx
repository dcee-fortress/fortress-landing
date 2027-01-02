import { useEffect, useRef } from 'react'
import DrawingScriptBody from './DrawingScriptBody'

export default function DrawingExplainPane({
  messages = [],
  busy = false,
  busyLabel = 'Reading the drawing…',
  children,
  before = null,
  followEnd = true,
}) {
  const endRef = useRef(null)

  useEffect(() => {
    if (!followEnd) return
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
  }, [messages, busy, children, followEnd])

  return (
    <div className="drawing-explain-pane" role="log" aria-live="polite">
      {before}
      {messages.map((msg) => (
        <article
          key={msg.id}
          className={`drawing-msg drawing-msg-${msg.role === 'user' ? 'user' : 'assistant'}`}
        >
          <header>{msg.role === 'user' ? 'You' : 'Fortress'}</header>
          {msg.role === 'user' ? <pre className="drawing-msg-body">{msg.text}</pre> : <DrawingScriptBody text={msg.text} />}
        </article>
      ))}
      {children}
      {busy ? (
        <article className="drawing-msg drawing-msg-assistant drawing-msg-busy">
          <header>Fortress</header>
          <p className={String(busyLabel).startsWith('Trying Fortress') ? 'gemini-trying' : undefined}>{busyLabel}</p>
        </article>
      ) : null}
      <div ref={endRef} />
    </div>
  )
}

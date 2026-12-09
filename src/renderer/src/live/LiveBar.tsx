import { useEffect, useRef, useState } from 'react'
import type { Entry, LiveState } from './useLive'

type Props = {
  state: LiveState
  onStop(): void
  onDismiss(): void
  /** Correct a sentence. */
  onEdit(index: number, text: string): void
  /** Strike a sentence out, or put it back. */
  onStrike(index: number, struck: boolean): void
}

/** While live: what is being heard, what is being drawn, the transcript, and a Stop button. */
export function LiveBar({ state, onStop, onDismiss, onEdit, onStrike }: Props) {
  const [open, setOpen] = useState(false)
  if (!state.on && !state.drawing && !state.checking && !state.last) return null
  const heard = [...state.waiting, state.partial].filter(Boolean).join(' ')
  const spoken = state.transcript.filter((e) => e.said !== null).length
  return (
    <>
      {open && <Transcript entries={state.transcript} onEdit={onEdit} onStrike={onStrike} onClose={() => setOpen(false)} />}
      <div className={`live-bar${state.on ? ' on' : ''}`}>
        <span className={`live-dot${state.on ? ' on' : ''}`} />
        <div className="live-text">
          {state.on && !heard && !state.drawing && <span className="live-hint">Listening. Describe the system and it will be drawn.</span>}
          {heard && <span className="live-heard">{heard}</span>}
          {state.checking && <span className="live-status">Checking the diagram against the conversation…</span>}
          {state.drawing && <span className="live-status">Drawing: “{state.drawing.length > 90 ? state.drawing.slice(0, 90) + '…' : state.drawing}”</span>}
          {!state.drawing && !state.checking && state.last && <span className={state.last.error ? 'live-status error' : 'live-status'}>{state.last.text}</span>}
        </div>
        {spoken > 0 && (
          <button className={`live-stop${open ? ' on' : ''}`} onClick={() => setOpen(!open)} title="See and correct what was heard">
            Transcript ({spoken})
          </button>
        )}
        {state.on ? (
          <button className="live-stop" onClick={onStop}>
            Stop
          </button>
        ) : (
          !state.drawing &&
          !state.checking && (
            <button className="live-stop" onClick={onDismiss} title="Hide">
              ×
            </button>
          )
        )}
      </div>
    </>
  )
}

/** Everything said this session, oldest first. Each sentence can be corrected or struck out. */
function Transcript({ entries, onEdit, onStrike, onClose }: { entries: Entry[]; onEdit: Props['onEdit']; onStrike: Props['onStrike']; onClose(): void }) {
  const end = useRef<HTMLDivElement>(null)
  // Follow the newest sentence while it grows.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [entries.length])
  return (
    <div className="live-transcript">
      <header>
        <span>Transcript</span>
        <span className="live-transcript-hint">Click a sentence to correct it. The diagram is checked against your change.</span>
        <button className="live-transcript-close" onClick={onClose} title="Close">
          ×
        </button>
      </header>
      <ol>
        {entries.map((entry, i) =>
          entry.said === null ? (
            <li key={i} className="live-check">
              Checked against the conversation: {entry.result}
            </li>
          ) : (
            <Sentence key={i} entry={entry} onEdit={(text) => onEdit(i, text)} onStrike={(struck) => onStrike(i, struck)} />
          )
        )}
      </ol>
      <div ref={end} />
    </div>
  )
}

function Sentence({ entry, onEdit, onStrike }: { entry: Entry; onEdit(text: string): void; onStrike(struck: boolean): void }) {
  const [draft, setDraft] = useState(entry.said ?? '')
  // Take a correction made elsewhere, unless one is being typed here.
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setDraft(entry.said ?? '')
  }, [entry.said])
  const commit = (): void => {
    editing.current = false
    if (draft.trim() && draft !== entry.said) onEdit(draft)
    else setDraft(entry.said ?? '')
  }
  return (
    <li className={entry.struck ? 'struck' : undefined}>
      <textarea
        value={draft}
        rows={Math.min(4, Math.max(1, Math.ceil(draft.length / 70)))}
        disabled={entry.struck}
        spellCheck={false}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          // Enter saves; Shift+Enter is a new line; Escape puts it back.
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            setDraft(entry.said ?? '')
            editing.current = false
            e.currentTarget.blur()
          }
        }}
      />
      <div className="live-sentence-meta">
        <span>
          {entry.heard && <span className="live-corrected" title={`Heard as: ${entry.heard}`}>corrected · </span>}
          {entry.result}
        </span>
        <button className="live-strike" onClick={() => onStrike(!entry.struck)}>
          {entry.struck ? 'Restore' : 'Strike out'}
        </button>
      </div>
    </li>
  )
}

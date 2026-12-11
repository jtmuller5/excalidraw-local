import type { Direction, Ends } from './trace'

type Props = {
  /** What the trace on screen shows, or null when there is none. */
  status: string | null
  canTrace: boolean
  onTrace(direction: Direction): void
  onFocus(ends: Ends): void
  onClear(): void
}

// Buttons here must not take the keyboard, or Excalidraw's shortcuts stop working.
const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault()

/** Trace the arrows from the selection, or focus on where they start or end. */
export function TracePanel({ status, canTrace, onTrace, onFocus, onClear }: Props) {
  const button = (label: string, title: string, run: () => void, disabled = false) => (
    <button className="plain-button" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={run}>
      {label}
    </button>
  )
  return (
    <section className="trace-panel">
      <div className="trace-row">
        <span>Trace</span>
        {button('Callers', 'Follow the arrows back to what leads to the selection', () => onTrace('up'), !canTrace)}
        {button('Callees', 'Follow the arrows on to where the selection goes', () => onTrace('down'), !canTrace)}
        {button('Both', 'Callers and callees of the selection', () => onTrace('both'), !canTrace)}
      </div>
      <div className="trace-row">
        <span>Focus</span>
        {button('Starters', 'Shapes arrows only leave', () => onFocus('starters'))}
        {button('Leaves', 'Shapes arrows only reach', () => onFocus('leaves'))}
      </div>
      {status && (
        <div className="trace-row">
          <b>{status}</b>
          {button('Clear', 'Show everything again', onClear)}
        </div>
      )}
    </section>
  )
}

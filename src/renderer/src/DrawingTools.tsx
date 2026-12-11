import type { Direction, Ends } from './trace'
import type { Layout } from './layout'
import type { ArrowStyle } from './live/graph'

type Props = {
  /** What the trace on screen shows, or null when there is none. */
  status: string | null
  canTrace: boolean
  onTrace(direction: Direction): void
  onFocus(ends: Ends): void
  onClear(): void
  arrowStyle: ArrowStyle | 'mixed' | null
  onArrowStyle(style: ArrowStyle): void
  onLayout(layout: Layout): void
  /** The drawing has a schema to lay out bands by. */
  canBand: boolean
  /** Open the trace as its own drawing; only while a trace is on. */
  onFlatten?(): void
  /** Redraw from the code; only for code diagrams, when the diagram skill can. */
  onRegenerate?(): void
  layout: Layout | null
}

// Buttons here must not take the keyboard, or Excalidraw's shortcuts stop working.
const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault()

/**
 * Tools for the whole drawing: trace the arrows from the selection, focus on where they start
 * or end, draw the arrows elbowed or straight, and lay the drawing out by its arrows.
 */
export function DrawingTools({ status, canTrace, onTrace, onFocus, onClear, arrowStyle, onArrowStyle, onLayout, canBand, layout, onFlatten, onRegenerate }: Props) {
  const button = (label: string, title: string, run: () => void, disabled = false, on = false) => (
    <button className={on ? 'plain-button on' : 'plain-button'} title={title} disabled={disabled} onMouseDown={keepFocus} onClick={run}>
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
      {arrowStyle && (
        <div className="trace-row">
          <span>Arrows</span>
          {button('Elbow', 'Draw every arrow between two shapes with right angles', () => onArrowStyle('elbow'), false, arrowStyle === 'elbow')}
          {button('Straight', 'Draw every arrow between two shapes as a straight line', () => onArrowStyle('straight'), false, arrowStyle === 'straight')}
        </div>
      )}
      {(arrowStyle || canBand) && (
        <div className="trace-row">
          <span>Layout</span>
          {canBand && button('Bands', 'One band per type in the schema, grouped by package', () => onLayout('bands'), false, layout === 'bands')}
          {button('Top down', 'One row per step along the arrows', () => onLayout('down'))}
          {button('Left to right', 'One column per step along the arrows', () => onLayout('right'))}
        </div>
      )}
      {onRegenerate && (
        <div className="trace-row">
          <span>Code</span>
          {button('Regenerate', 'Redraw this diagram from its code; changes made by hand are replaced', onRegenerate)}
        </div>
      )}
      {status && (
        <div className="trace-row">
          <b>{status}</b>
          {onFlatten && button('Flatten', 'Open the trace as its own drawing, one row per step', onFlatten)}
          {button('Clear', 'Show everything again', onClear)}
        </div>
      )}
    </section>
  )
}

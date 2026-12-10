import { useEffect, useState } from 'react'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { linkedUnder, openSource, sourceOf } from './codeLink'

/** What a shape stands for or an arrow carries, and where it is defined. */
export type ArrowData = { type?: string; fields?: string; source?: string }

type Props = {
  ids: string[]
  zoom: number
  layers: string[]
  all(): ExcalidrawElement[]
  replace(elements: readonly ExcalidrawElement[]): void
}

const percent = (zoom: number): string => `${Math.round(zoom * 100)}%`

// Buttons here must not take the keyboard, or Excalidraw's shortcuts stop working until
// the canvas is clicked again.
const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault()

/** One shared value across the selection, or `mixed`. */
function common<T>(values: T[]): T | 'mixed' | undefined {
  return values.every((v) => v === values[0]) ? values[0] : 'mixed'
}

/**
 * The app's own properties for the selected elements, in the right-hand panel:
 * which layer they are on, from what zoom they appear, and for a single element, what it
 * stands for and where that is defined (plus, for an arrow, the fields it carries). Every change is one undo step and is saved with the drawing.
 */
export function Inspector({ ids, zoom, layers, all, replace }: Props) {
  const elements = all()
  const selected = elements.filter((el) => ids.includes(el.id) && !el.isDeleted)
  // A label is edited through its shape, so a selected shape-with-label counts once.
  const targets = selected.filter((el) => !('containerId' in el && el.containerId && ids.includes(el.containerId)))
  const single = targets.length === 1 ? targets[0] : null
  const arrow = single?.type === 'arrow' ? single : null
  // A free-standing label (a class name over its box) opens the shape it sits on.
  const shapeUnder = single?.type === 'text' && !sourceOf(single) ? linkedUnder(single, elements) : null

  const layer = common(targets.map((el) => (el.customData?.layer as string | undefined) ?? ''))
  const minZoom = common(targets.map((el) => el.customData?.minZoom as number | undefined))
  const savedData = (single?.customData?.data ?? {}) as ArrowData

  const [layerDraft, setLayerDraft] = useState('')
  const [data, setData] = useState<ArrowData>({})
  const key = targets.map((el) => el.id).join()
  useEffect(() => {
    setLayerDraft(layer === 'mixed' ? '' : (layer ?? ''))
    setData(savedData)
    // Reset the drafts only when the selection itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  /** Set (or with undefined, remove) customData fields on the targets and their labels. */
  const tag = (patch: Record<string, unknown>, withLabels = true): void => {
    const ids = new Set(targets.map((el) => el.id))
    const change = (el: ExcalidrawElement): boolean =>
      ids.has(el.id) || (withLabels && 'containerId' in el && !!el.containerId && ids.has(el.containerId))
    replace(
      elements.map((el) => {
        if (!change(el)) return el
        const customData: Record<string, unknown> = { ...el.customData, ...patch }
        for (const name of Object.keys(patch)) if (patch[name] === undefined) delete customData[name]
        return { ...el, customData, version: el.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }
      })
    )
  }

  const saveLayer = (): void => {
    const value = layerDraft.trim()
    if (value !== (layer === 'mixed' ? null : (layer ?? ''))) tag({ layer: value || undefined })
  }

  const saveData = (next: ArrowData): void => {
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v && v.trim())) as ArrowData
    if (JSON.stringify(clean) === JSON.stringify(savedData)) return
    tag({ data: Object.keys(clean).length ? clean : undefined }, false)
  }

  return (
    // Keys typed here are for these fields, not Excalidraw's tool shortcuts.
    <div className="inspector" onKeyDown={(e) => e.stopPropagation()}>
      <header>{targets.length === 1 ? (arrow ? 'Arrow' : targets[0].type[0].toUpperCase() + targets[0].type.slice(1)) : `${targets.length} elements`}</header>

      <label className="field">
        <span>Layer</span>
        <input
          list="inspector-layers"
          value={layerDraft}
          placeholder={layer === 'mixed' ? 'Mixed' : 'None'}
          onChange={(e) => setLayerDraft(e.target.value)}
          onBlur={saveLayer}
          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget.blur(), undefined)}
        />
        <datalist id="inspector-layers">
          {layers.map((l) => (
            <option key={l} value={l} />
          ))}
        </datalist>
      </label>

      <div className="field">
        <span>Show from zoom</span>
        <div className="zoom-row">
          <b>{minZoom === 'mixed' ? 'Mixed' : minZoom ? `${percent(minZoom)} and closer` : 'Always'}</b>
          <button className="plain-button" title="Appear only at this zoom level or closer" onMouseDown={keepFocus} onClick={() => tag({ minZoom: Math.round(zoom * 100) / 100 })}>
            From here ({percent(zoom)})
          </button>
          {minZoom !== undefined && (
            <button className="plain-button" onMouseDown={keepFocus} onClick={() => tag({ minZoom: undefined })}>
              Always
            </button>
          )}
        </div>
      </div>

      {single && (
        <>
          <label className="field">
            <span>Data type</span>
            <input
              className="mono"
              value={data.type ?? ''}
              placeholder={arrow ? 'IncomingSms' : 'SmsHandler'}
              onChange={(e) => setData({ ...data, type: e.target.value })}
              onBlur={() => saveData(data)}
            />
          </label>
          {arrow && (
            <label className="field">
              <span>Fields</span>
              <textarea
                className="mono"
                rows={4}
                value={data.fields ?? ''}
                placeholder={'from: string\nbody: string'}
                onChange={(e) => setData({ ...data, fields: e.target.value })}
                onBlur={() => saveData(data)}
              />
            </label>
          )}
          <label className="field">
            <span>Defined in</span>
            <div className="zoom-row">
              <input
                value={data.source ?? ''}
                placeholder="/Users/…/src/sms.ts:42 or a URL"
                onChange={(e) => setData({ ...data, source: e.target.value })}
                onBlur={() => saveData(data)}
              />
              {data.source?.trim() && (
                <button className="plain-button" onClick={() => openSource(data.source)}>
                  Open
                </button>
              )}
            </div>
          </label>
          {shapeUnder && (
            <div className="field">
              <span>Defined in (the shape under this label)</span>
              <div className="zoom-row">
                <input value={sourceOf(shapeUnder)} readOnly />
                <button className="plain-button" onClick={() => openSource(sourceOf(shapeUnder))}>
                  Open
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}


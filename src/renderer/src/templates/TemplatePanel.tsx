import { useState } from 'react'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BasedOn, TemplateData, TemplateIndex } from '../../../shared'
import './templates.css'
import { copy, diffVersions, elementsOf, fromTemplate, latest, newDiagram, newTemplate, partsOf, publish, snapshot, versionOf, withCopies } from './template'
import type { Change } from './template'

export type DrawingMeta = { template?: TemplateData; basedOn?: BasedOn }

type Props = {
  path: string
  meta: DrawingMeta
  index: TemplateIndex | null
  /** Nothing is selected on the canvas, so the panel has room for the "make a template" offer. */
  idle: boolean
  elements(): ExcalidrawElement[]
  replace(elements: readonly ExcalidrawElement[]): void
  saveMeta(meta: DrawingMeta): void
  reveal(ids: string[]): void
  open(path: string): void
  onError(e: unknown): void
}

const api = window.api
const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.excalidraw$/, '')
const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
// Buttons here must not take the keyboard, or Excalidraw's shortcuts stop working.
const keepFocus = (e: { preventDefault(): void }): void => e.preventDefault()
const mark = (c: Change): string => (c.type === 'added' ? '+' : c.type === 'removed' ? '−' : '~')

export function TemplatePanel(props: Props) {
  const { meta, idle, saveMeta } = props
  if (meta.template) return <TemplateSection {...props} template={meta.template} />
  if (meta.basedOn) return <DiagramSection {...props} basedOn={meta.basedOn} />
  if (!idle) return null
  return (
    <section className="tp">
      <button className="link-button" onMouseDown={keepFocus} onClick={() => saveMeta({ template: newTemplate() })}>
        Use this drawing as a template
      </button>
    </section>
  )
}

function TemplateSection({ path, template, index, elements, saveMeta, open, onError }: Props & { template: TemplateData }) {
  const [note, setNote] = useState('')
  const [name, setName] = useState('')
  const head = latest(template)
  const changes = diffVersions(elementsOf(head), snapshot(elements()))
  const diagrams = (index?.diagrams ?? []).filter((d) => d.basedOn.template === template.id)

  const createDiagram = async (): Promise<void> => {
    const title = name.trim()
    if (!title || !head) return
    try {
      // The template's images come from the file as saved, which is where they live.
      const files = JSON.parse(await api.read(path)).files ?? {}
      const created = await api.createDrawing(folderOf(path), title, newDiagram({ template: template.id, version: head.version }, elementsOf(head), files))
      setName('')
      open(created)
    } catch (e) {
      onError(e)
    }
  }

  return (
    <section className="tp">
      <h4>Template</h4>
      <p className="tp-status">
        {head ? `v${head.version} published${head.date ? ` ${head.date}` : ''}` : 'Not published yet'}
        {changes.length ? ` · ${plural(changes.length, 'unpublished change')}` : head ? ' · no unpublished changes' : ''}
      </p>
      {!head && !changes.length && <p className="hint">Draw the template, then publish it. Diagrams start as a copy of a published version.</p>}
      {changes.length > 0 && (
        <>
          <ul className="tp-changes">
            {changes.map((c, i) => (
              <li key={i} className={c.type}>
                <span className="mark">{mark(c)}</span>
                <span className="tp-change-text">{c.text}</span>
              </li>
            ))}
          </ul>
          <div className="tp-row">
            <input className="tp-input" placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            <button
              className="tp-button primary"
              onMouseDown={keepFocus}
              onClick={() => {
                saveMeta({ template: publish(template, elements(), note.trim()) })
                setNote('')
              }}
            >
              Publish v{(head?.version ?? 0) + 1}
            </button>
          </div>
        </>
      )}
      {head && (
        <>
          <h4>Diagrams</h4>
          {diagrams.length ? (
            <ul className="tp-list">
              {diagrams.map((d) => {
                const behind = head.version - d.basedOn.version
                return (
                  <li key={d.path}>
                    <button className="tp-name link-button" onMouseDown={keepFocus} onClick={() => open(d.path)}>
                      {fileName(d.path)}
                    </button>
                    <span className={behind > 0 ? 'tp-tag warn' : 'tp-tag'}>{behind > 0 ? `v${d.basedOn.version} · ${behind} behind` : `v${d.basedOn.version}`}</span>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="hint">No diagram uses this template yet.</p>
          )}
          <div className="tp-row">
            <input
              className="tp-input"
              placeholder="New diagram, e.g. Nutrition"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createDiagram()}
            />
            <button className="tp-button" disabled={!name.trim()} onMouseDown={keepFocus} onClick={createDiagram}>
              Create
            </button>
          </div>
        </>
      )}
      <button
        className="link-button tp-quiet"
        onMouseDown={keepFocus}
        onClick={() => (!diagrams.length || confirm(`${plural(diagrams.length, 'diagram')} use this template. Stop using it as one?`)) && saveMeta({})}
      >
        Stop using as a template
      </button>
    </section>
  )
}

function DiagramSection({ basedOn, index, elements, replace, saveMeta, reveal, open }: Props & { basedOn: BasedOn }) {
  if (!index) return null
  const found = index.templates.find((t) => t.template.id === basedOn.template)
  if (!found) {
    return (
      <section className="tp">
        <h4>Built from a template</h4>
        <p className="tp-warn">Its template ({basedOn.template}) is not in the drawings folder.</p>
      </section>
    )
  }
  const { template } = found
  const head = latest(template)!
  const before = elementsOf(versionOf(template, basedOn.version))
  const after = elementsOf(head)
  const changes = head.version > basedOn.version ? diffVersions(before, after) : []
  const oldParts = new Map(partsOf(before).map((p) => [p.id, p]))
  const newParts = new Map(partsOf(after).map((p) => [p.id, p]))
  const all = elements()

  /** This diagram's copies of a part: elements copied from any template element in it, old or new. */
  const copiesOf = (scene: readonly ExcalidrawElement[], part: string): ExcalidrawElement[] => {
    const sources = new Set([...(oldParts.get(part)?.elements ?? []), ...(newParts.get(part)?.elements ?? [])].map((e) => String(e.id)))
    return scene.filter((el) => {
      const from = fromTemplate(el)
      return !el.isDeleted && from?.template === template.id && sources.has(from.source)
    })
  }

  const done = (c: Change): boolean => {
    const copies = copiesOf(all, c.part)
    if (c.type === 'removed') return copies.length === 0
    return copies.length > 0 && copies.every((el) => fromTemplate(el)!.version >= head.version)
  }

  /** Bring one part to the newest version, keeping where it was moved to and any text typed into it. */
  const apply = (scene: ExcalidrawElement[], c: Change): ExcalidrawElement[] => {
    const copies = copiesOf(scene, c.part)
    const gone = new Set(copies.map((el) => el.id))
    const rest = scene.filter((el) => !gone.has(el.id))
    if (c.type === 'removed') return rest
    const next = newParts.get(c.part)!
    const was = oldParts.get(c.part)
    let shift = { x: 0, y: 0 }
    if (copies.length && was?.elements.length) {
      const minX = (xs: { x: unknown }[]): number => Math.min(...xs.map((e) => Number(e.x)))
      const minY = (ys: { y: unknown }[]): number => Math.min(...ys.map((e) => Number(e.y)))
      shift = { x: minX(copies) - minX(was.elements as { x: unknown }[]), y: minY(copies) - minY(was.elements as { y: unknown }[]) }
    }
    // Text changed in the diagram stays; text left as the template had it follows the template.
    const texts = new Map<string, string>()
    for (const el of copies) {
      if (el.type !== 'text') continue
      const source = fromTemplate(el)!.source
      const original = was?.elements.find((e) => e.id === source)?.text
      if (original !== undefined && el.text !== original) texts.set(source, el.text)
    }
    return withCopies(rest, copy(next.elements, template.id, head.version, shift, texts))
  }

  const pending = changes.filter((c) => !done(c))
  return (
    <section className="tp">
      <h4>Built from</h4>
      <p className="tp-status">
        <button className="link-button" onMouseDown={keepFocus} onClick={() => open(found.path)}>
          {fileName(found.path)}
        </button>{' '}
        v{basedOn.version}
        {head.version > basedOn.version ? '' : ' · up to date'}
      </p>
      {head.version > basedOn.version && (
        <div className="tp-behind">
          <strong>
            v{head.version} is out · {plural(head.version - basedOn.version, 'version')} behind
          </strong>
          {head.note && <span className="tp-note">{head.note}</span>}
          <ul className="tp-changes">
            {changes.map((c, i) => {
              const copies = copiesOf(all, c.part)
              return (
                <li key={i} className={c.type}>
                  <span className="mark">{mark(c)}</span>
                  <span className="tp-change-text">{c.text}</span>
                  {done(c) ? (
                    <span className="tp-done">✓</span>
                  ) : (
                    <>
                      {copies.length > 0 && (
                        <button className="link-button" onMouseDown={keepFocus} onClick={() => reveal(copies.map((e) => e.id))}>
                          Show
                        </button>
                      )}
                      <button
                        className={c.type === 'removed' ? 'link-button danger' : 'link-button'}
                        onMouseDown={keepFocus}
                        title={c.type === 'changed' ? 'Redraw it from the new version, keeping text you changed' : undefined}
                        onClick={() => replace(apply(all, c))}
                      >
                        {c.type === 'added' ? 'Add' : c.type === 'removed' ? 'Delete' : 'Update'}
                      </button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          <div className="tp-row">
            {pending.length > 1 && (
              <button className="tp-button" onMouseDown={keepFocus} onClick={() => replace(pending.reduce(apply, all))}>
                Apply all
              </button>
            )}
            <button className="tp-button primary" onMouseDown={keepFocus} onClick={() => saveMeta({ basedOn: { ...basedOn, version: head.version } })}>
              Mark as up to date
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

import { useEffect, useState } from 'react'
import { slug } from '../../schema'
import type { Schema, SchemaType } from '../../schema'

type Props = {
  /** The folder the schema belongs to ('' is the drawings folder). */
  folder: string
  /** Its schema, or null when the folder has none of its own yet. */
  initial: Schema | null
  /** The schema it inherits from a folder above, if any, shown as a starting point. */
  inherited: { folder: string; schema: Schema } | null
  onSave(schema: Schema | null): void
  onClose(): void
}

// Ten colours that read on white and in dark mode, for new types.
const PALETTE = ['#1971c2', '#2f9e44', '#e8590c', '#9c36b5', '#0c8599', '#c2255c', '#5f3dc4', '#66a80f', '#f08c00', '#495057']

type Row = SchemaType & { key: number }

/**
 * A folder's schema: the kinds of thing its drawings show, in the order bands are laid out.
 * A type's id is what elements are tagged with, so it is fixed once the type exists; the
 * name can change freely.
 */
export function SchemaDialog({ folder, initial, inherited, onSave, onClose }: Props) {
  const [rows, setRows] = useState<Row[]>(() => (initial?.types ?? []).map((t, i) => ({ ...t, key: i })))
  const [next, setNext] = useState(rows.length)
  // Types added in this dialog: their id still follows their name.
  const [created, setCreated] = useState(() => new Set<number>())

  // Keys typed here are for the dialog, not Excalidraw.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      e.stopPropagation()
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const update = (key: number, patch: Partial<SchemaType>): void =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch, ...(created.has(key) && patch.name !== undefined ? { id: slug(patch.name) } : {}) } : r)))
  const add = (): void => {
    const key = next
    setNext(key + 1)
    setCreated(new Set([...created, key]))
    setRows((list) => [...list, { key, id: '', name: '', color: PALETTE[list.length % PALETTE.length] }])
  }
  const move = (key: number, by: number): void =>
    setRows((list) => {
      const at = list.findIndex((r) => r.key === key)
      const to = at + by
      if (to < 0 || to >= list.length) return list
      const copy = [...list]
      ;[copy[at], copy[to]] = [copy[to], copy[at]]
      return copy
    })
  const remove = (key: number): void => setRows((list) => list.filter((r) => r.key !== key))
  const copyInherited = (): void => {
    if (!inherited) return
    const start = next
    setNext(start + inherited.schema.types.length)
    setRows(inherited.schema.types.map((t, i) => ({ ...t, key: start + i })))
  }

  const ids = rows.map((r) => r.id || slug(r.name))
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i)
  const valid = rows.every((r) => r.name.trim()) && !duplicate
  const save = (): void => onSave({ types: rows.map(({ key: _, ...t }) => ({ ...t, id: t.id || slug(t.name), name: t.name.trim() })) })

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog schema-dialog">
        <header className="dialog-header">
          <h2>Schema for {folder ? folder.split('/').pop() : 'all drawings'}</h2>
          <span className="spacer" />
          <button className="plain-button" onClick={onClose}>
            Cancel
          </button>
        </header>
        <p className="hint">
          The kinds of thing drawings in this folder show, top to bottom in the order their bands are laid out. Folders inside use it too, unless they have their own.
          Tag a shape with a type in Properties.
        </p>
        {!rows.length && inherited && (
          <p className="hint">
            This folder uses the schema of {inherited.folder || 'the drawings folder'}.{' '}
            <button className="link-button" onClick={copyInherited}>
              Start from a copy of it
            </button>
          </p>
        )}
        <div className="schema-rows">
          {rows.map((r, i) => (
            <div key={r.key} className="schema-row">
              <input type="color" value={r.color ?? '#495057'} title="Band colour" onChange={(e) => update(r.key, { color: e.target.value })} />
              <input className="schema-name" value={r.name} placeholder="Type name, e.g. Service" autoFocus={created.has(r.key) && i === rows.length - 1} onChange={(e) => update(r.key, { name: e.target.value })} />
              <code className="schema-id" title="What shapes are tagged with">
                {r.id || slug(r.name || 'type')}
              </code>
              <label className="schema-side" title="Lay this type out in a band to the right of the rest">
                <input type="checkbox" checked={!!r.side} onChange={(e) => update(r.key, { side: e.target.checked || undefined })} />
                To the side
              </label>
              <button className="icon-button" title="Move up" disabled={i === 0} onClick={() => move(r.key, -1)}>
                ↑
              </button>
              <button className="icon-button" title="Move down" disabled={i === rows.length - 1} onClick={() => move(r.key, 1)}>
                ↓
              </button>
              <button className="icon-button" title="Remove this type" onClick={() => remove(r.key)}>
                ×
              </button>
            </div>
          ))}
        </div>
        <div>
          <button className="plain-button" onClick={add}>
            Add a type
          </button>
        </div>
        {duplicate && <p className="error-text">Two types share the id “{duplicate}”. Rename one.</p>}
        <div className="dialog-actions schema-actions">
          {initial && (
            <button className="plain-button danger" onClick={() => onSave(null)}>
              Remove schema
            </button>
          )}
          <span className="spacer" />
          <button className="primary-button" disabled={!valid} onClick={save}>
            Save
          </button>
        </div>
      </div>
    </div>
  )
}

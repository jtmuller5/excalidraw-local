import { convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

// How the chat changes the open file. A model cannot call the app, so it ends its reply
// with one fenced block the app understands, and the app applies it:
//
//   ```drawing-edit   JSON: { update: [...], add: [...skeleton], delete: [ids] }
//   ```page-file      the complete new HTML of a page
//
// The same rules go to every model (hand-added ones and Gus's agents), in EDIT_RULES.

export type DrawingEdit = {
  update?: ({ id: string; label?: string } & Record<string, unknown>)[]
  add?: Record<string, unknown>[]
  delete?: string[]
}
export type Edit = { kind: 'drawing'; ops: DrawingEdit } | { kind: 'page'; html: string }
export type EditKind = Edit['kind']

// Models are told to end with the block, but often add a sentence after it, so it is
// found anywhere. The last one wins.
const BLOCK = /```(drawing-edit|page-file)[^\n]*\n([\s\S]*?)\n```/g

export const EDIT_RULES = {
  drawing: `You can change the drawing. Only when {who} asks for a change, say in one sentence what you will change, then end your reply with one fenced code block whose language is drawing-edit, holding JSON in this form:
{"update": [{"id": "<element id>", "x": 0, "label": "New text"}], "add": [<new elements>], "delete": ["<element id>"]}
- Element ids are the #ids in the element list. Fields you can update: x, y, width, height, label (the text inside a shape or on an arrow), text (a free-standing text), strokeColor, backgroundColor, strokeStyle ("solid", "dashed", "dotted"), fontSize, customData.
- New elements use Excalidraw's skeleton format: {"type": "rectangle" | "ellipse" | "diamond" | "text" | "arrow" | "line", "id": "<new id>", "x", "y", "width", "height", "label": {"text": "…"}, "backgroundColor", "strokeColor"}. A text has "text" and optional "fontSize". An arrow's x, y is its start and width, height the vector to its end (use 0 for a straight vertical or horizontal arrow); "start": {"id": "…"} and "end": {"id": "…"} attach it to shapes, new or existing.
- If the drawing has inputs, give an element that belongs to one option "customData": {"showWhen": {"<input>": "<option>"}}.
- Other customData the app understands: "schemaType": "<type id>" and "schemaName": "<class or thing name>" tag a shape with a type from the folder's schema, for search and layout; "layer": "<name>" puts an element on a layer {who} can switch off; "minZoom": 1.2 shows it only at 120% zoom or closer; on an arrow, "data": {"type": "IncomingSms", "fields": "from: string\nbody: string", "source": "/path/to/file.ts:42"} records what it carries; on a shape, "data": {"type": "SmsHandler", "source": "/path/to/file.ts:42"} records what it stands for, and {who} can ⌘-click it to open that file. Updating customData replaces it whole, so repeat any keys to keep.
- Keep the existing style: match the colours, sizes and spacing of nearby elements.`,
  page: `You can change the page. Only when {who} asks for a change, say in one sentence what you will change, then end your reply with one fenced code block whose language is page-file, holding the complete new HTML file (not a fragment or a diff). Keep everything you are not asked to change exactly as it is.`
}

/** The edit at the end of a finished reply, if it has one. */
export function parseEdit(reply: string, kind: EditKind): Edit | null | Error {
  const match = [...reply.matchAll(BLOCK)].pop()
  if (!match) return null
  if (kind === 'page') return match[1] === 'page-file' ? { kind: 'page', html: match[2] } : new Error('The reply has a drawing edit, but this is a page')
  if (match[1] !== 'drawing-edit') return new Error('The reply has a page edit, but this is a drawing')
  try {
    return { kind: 'drawing', ops: JSON.parse(match[2]) }
  } catch {
    return new Error('The change in the reply was not valid JSON')
  }
}

/** The reply as shown: the block is replaced by the app's note about it. */
export const withoutEdit = (reply: string): string => reply.replace(BLOCK, '').replace(/\n{3,}/g, '\n\n').trim()

type Mutable = Record<string, unknown> & { id: string; type: string; containerId?: string | null }

/**
 * Apply a drawing edit to every element of the drawing, shown or held back by its
 * inputs. Returns the new elements and a summary of what changed.
 */
export function applyDrawingEdit(all: readonly ExcalidrawElement[], ops: DrawingEdit): { elements: ExcalidrawElement[]; summary: string } {
  const now = Date.now()
  const elements = all.map((el) => ({ ...el }) as unknown as Mutable)
  const byId = new Map(elements.map((el) => [el.id, el]))
  const labelOf = (id: string): Mutable | undefined => elements.find((el) => el.type === 'text' && el.containerId === id)
  const touch = (el: Mutable): void => {
    el.version = ((el.version as number) ?? 1) + 1
    el.versionNonce = Math.floor(Math.random() * 2 ** 31)
    el.updated = now
  }
  const missing: string[] = []
  let updated = 0
  let deleted = 0

  for (const change of ops.update ?? []) {
    const el = byId.get(change.id)
    if (!el) {
      missing.push(change.id)
      continue
    }
    const { id: _id, label, ...fields } = change
    Object.assign(el, fields)
    if (typeof fields.text === 'string') el.originalText = fields.text
    touch(el)
    if (typeof label === 'string') {
      const text = labelOf(el.id)
      if (text) {
        Object.assign(text, { text: label, originalText: label })
        touch(text)
      }
    }
    updated++
  }

  for (const id of ops.delete ?? []) {
    const el = byId.get(id)
    if (!el) {
      missing.push(id)
      continue
    }
    for (const victim of [el, labelOf(id)]) {
      if (!victim) continue
      victim.isDeleted = true
      touch(victim)
    }
    deleted++
  }

  // New elements go through Excalidraw's converter. It only binds arrows to shapes in
  // the same batch, so attachments to existing shapes are made here instead.
  const additions = (ops.add ?? []).map((skeleton) => {
    const copy = { ...skeleton }
    const ends: Record<string, string> = {}
    for (const end of ['start', 'end'] as const) {
      const id = (copy[end] as { id?: string } | undefined)?.id
      if (id && byId.has(id)) {
        ends[end] = id
        delete copy[end]
      }
    }
    // A zero arrow width means "missing" to Excalidraw, which then draws it bent.
    if ((copy.type === 'arrow' || copy.type === 'line') && copy.width === 0) copy.width = 0.01
    return { copy, ends }
  })
  const created = convertToExcalidrawElements(additions.map((a) => a.copy) as never, { regenerateIds: false }) as unknown as Mutable[]
  additions.forEach(({ copy, ends }) => {
    const arrow = copy.id ? created.find((el) => el.id === copy.id) : undefined
    if (!arrow) return
    if (ends.start) arrow.startBinding = { elementId: ends.start, focus: 0, gap: 4 }
    if (ends.end) arrow.endBinding = { elementId: ends.end, focus: 0, gap: 4 }
  })

  // Restoring re-measures changed labels and makes bindings agree in both directions.
  const result = restoreElements([...elements, ...created] as never, null, { refreshDimensions: true, repairBindings: true })
  const parts = [
    updated && `changed ${updated}`,
    created.filter((el) => !el.containerId).length && `added ${created.filter((el) => !el.containerId).length}`,
    deleted && `removed ${deleted}`
  ].filter(Boolean)
  const summary = (parts.length ? `Drawing updated: ${parts.join(', ')}.` : 'The edit changed nothing.') + (missing.length ? ` Unknown ids skipped: ${missing.join(', ')}.` : '')
  return { elements: result as ExcalidrawElement[], summary }
}

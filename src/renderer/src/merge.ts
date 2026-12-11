import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { dimAllBut, graph, undim } from './trace.ts'
import { bands, isLayoutShape, layered } from './layout.ts'
import { text, touched } from './make.ts'
import { nameOfThing, typeOf } from '../../schema.ts'
import type { Schema } from '../../schema.ts'

// Merging drawings: several drawings of one system (flows through the same code, say) become
// one. A thing that appears in several of them (the same schema type and name) is drawn once:
// the first drawing's box, with the rows the others add appended to it. Every drawing's
// arrows are kept, an arrow found in two drawings drawn once. Every element records the
// drawings it came from in `customData.mergeSources`, which the Highlight chips use.

type El = ExcalidrawElement
type Mutable = Record<string, unknown>
export type Source = { name: string; elements: readonly El[] }

const SOURCES = 'mergeSources'
const ROW_GAP = 8
const HEADER = 40

const sourcesOfEl = (el: El): string[] => (Array.isArray(el.customData?.[SOURCES]) ? (el.customData![SOURCES] as string[]) : [])
const withSources = (el: El, names: string[]): El => ({ ...el, customData: { ...el.customData, [SOURCES]: [...new Set(names)] } }) as El

/** Copy a drawing's elements with every id (and every reference to one) prefixed. */
export function renamed(elements: readonly El[], prefix: string): El[] {
  const ids = new Set(elements.map((el) => el.id))
  const map = (id: string | null | undefined): string | null | undefined => (id && ids.has(id) ? prefix + id : id)
  return elements.map((el) => {
    const e = { ...el } as unknown as Mutable
    e.id = prefix + el.id
    if ('containerId' in el) e.containerId = map(el.containerId as string | null)
    e.frameId = map(el.frameId) ?? null
    e.groupIds = el.groupIds.map((g) => prefix + g)
    if (el.boundElements) e.boundElements = el.boundElements.map((b) => ({ ...b, id: map(b.id)! }))
    for (const end of ['startBinding', 'endBinding'] as const) {
      const b = (el as unknown as Mutable)[end] as { elementId: string } | null | undefined
      if (b) e[end] = { ...b, elementId: map(b.elementId)! }
    }
    const parent = el.customData?.parentId
    if (typeof parent === 'string') e.customData = { ...el.customData, parentId: map(parent) }
    return e as unknown as El
  })
}

/** A row's name: its schema name, else its label's text. */
function rowName(row: El, all: readonly El[]): string | undefined {
  const named = nameOfThing(row)
  if (named) return named
  const label = all.find((t) => t.type === 'text' && 'containerId' in t && t.containerId === row.id) as (El & { text: string }) | undefined
  return label?.text?.trim() || undefined
}

/** Where a box's rows sit: their x, width, spacing, and the last one's bottom. */
export function rowLayoutOf(box: El, rows: El[]): { x: number; width: number; step: number; next: number } {
  if (!rows.length) return { x: box.x + 10, width: box.width - 20, step: 30 + ROW_GAP, next: box.y + HEADER }
  const sorted = [...rows].sort((a, b) => a.y - b.y)
  const last = sorted[sorted.length - 1]
  const step = sorted.length > 1 ? sorted[1].y - sorted[0].y : last.height + ROW_GAP
  return { x: sorted[0].x, width: sorted[0].width, step, next: last.y + step }
}

/**
 * Stack rows another drawing added under the box's own, and grow the box so nothing sticks
 * out. Returns the moved rows (and their labels) and the resized box.
 */
export function fitRows(box: El, own: El[], added: El[], labels: El[]): El[] {
  const layout = rowLayoutOf(box, own)
  const bottomMargin = own.length ? box.y + box.height - Math.max(...own.map((r) => r.y + r.height)) : ROW_GAP + 2
  const out: El[] = []
  let y = layout.next
  let width = box.width
  for (const row of added) {
    const dx = layout.x - row.x
    const dy = y - row.y
    out.push(touched(row, { x: layout.x, y, width: Math.max(row.width, layout.width), customData: { ...row.customData, parentId: box.id } }))
    for (const l of labels.filter((t) => 'containerId' in t && t.containerId === row.id)) out.push(touched(l, { x: l.x + dx, y: l.y + dy }))
    width = Math.max(width, row.width + (layout.x - box.x) * 2)
    y += layout.step
  }
  const last = out.filter((e) => e.type !== 'text').reduce((m, r) => Math.max(m, r.y + r.height), box.y + box.height - bottomMargin)
  out.push(touched(box, { width, height: Math.max(box.height, last - box.y + bottomMargin) }))
  return out
}

/** Merge drawings into one, laid out in bands when there is a schema. */
export function mergeDrawings(sources: Source[], schema: Schema | null): El[] {
  const merged = new Map<string, El>()
  const order: string[] = []
  const put = (el: El): void => {
    if (!merged.has(el.id)) order.push(el.id)
    merged.set(el.id, el)
  }
  const alias = new Map<string, string>()
  const things = new Map<string, string>()

  sources.forEach((source, i) => {
    const els = renamed(
      source.elements.filter((el) => !el.isDeleted && !isLayoutShape(el)),
      `m${i}-`
    ).map((el) => withSources(el, [source.name]))
    // Containment is read per drawing and written down, because drawings laid over each
    // other would otherwise put one's labels in the other's boxes.
    const g0 = graph(els)
    for (let k = 0; k < els.length; k++) {
      const p = g0.parent.get(els[k].id)
      if (p && els[k].customData?.parentId !== p) els[k] = { ...els[k], customData: { ...els[k].customData, parentId: p } } as El
    }
    const g = graph(els)
    const dropped = new Set<string>()
    for (const unit of g.shown.filter((el) => el.type !== 'arrow' && el.type !== 'text' && !g.parent.has(el.id))) {
      const type = typeOf(unit)
      const name = nameOfThing(unit)
      if (!type || !name) continue
      const key = `${type}\u0000${name}`
      const existing = things.get(key)
      if (!existing) {
        things.set(key, unit.id)
        continue
      }
      // Drawn already: credit it, and keep only rows it does not have yet.
      alias.set(unit.id, existing)
      dropped.add(unit.id)
      put(withSources(merged.get(existing)!, [...sourcesOfEl(merged.get(existing)!), source.name]))
      const ownRows = [...merged.values()].filter((el) => el.customData?.parentId === existing && el.type !== 'text')
      const added: El[] = []
      for (const childId of descendants(g, unit.id)) {
        const child = g.byId.get(childId)!
        dropped.add(child.id)
        if (child.type === 'text') continue
        const n = rowName(child, els)
        const same = ownRows.find((r) => rowName(r, [...merged.values()]) === n)
        if (same) {
          alias.set(child.id, same.id)
          put(withSources(same, [...sourcesOfEl(same), source.name]))
        } else added.push(child)
      }
      const labels = els.filter((t) => t.type === 'text' && 'containerId' in t && added.some((r) => r.id === t.containerId))
      for (const el of fitRows(merged.get(existing)!, ownRows, added, labels)) put(el)
      for (const l of labels) dropped.delete(l.id)
      for (const r of added) dropped.delete(r.id)
    }
    for (const el of els) {
      if (dropped.has(el.id)) continue
      // A label of something dropped goes with it; titles outside every shape are left out.
      const container = 'containerId' in el ? (el.containerId as string | null) : null
      if (container && dropped.has(container)) continue
      if (el.type === 'text' && !container && !g.parent.has(el.id)) continue
      if (!merged.has(el.id)) put(el)
    }
  })

  // Point arrows at the shapes they now join, and draw an arrow found twice once.
  const arrows = new Map<string, string>()
  for (const id of [...order]) {
    const el = merged.get(id) as unknown as Mutable | undefined
    if (!el || el.type !== 'arrow') continue
    const s = el.startBinding as { elementId: string } | null
    const t = el.endBinding as { elementId: string } | null
    const from = s && (alias.get(s.elementId) ?? s.elementId)
    const to = t && (alias.get(t.elementId) ?? t.elementId)
    const fixed = { ...el, ...(s ? { startBinding: { ...s, elementId: from } } : {}), ...(t ? { endBinding: { ...t, elementId: to } } : {}) } as El
    const key = from && to ? `${from}->${to}` : null
    const twin = key ? arrows.get(key) : undefined
    if (twin) {
      put(withSources(merged.get(twin)!, [...sourcesOfEl(merged.get(twin)!), ...sourcesOfEl(el as unknown as El)]))
      merged.delete(id)
      for (const label of [...merged.values()]) if ('containerId' in label && label.containerId === id) merged.delete(label.id)
    } else {
      if (key) arrows.set(key, id)
      put(fixed)
    }
  }

  let out = order.filter((id) => merged.has(id)).map((id) => merged.get(id)!)
  out = rebind(out)
  out = schema?.types.length ? bands(out, schema) : layered(out, 'down')
  const left = Math.min(...out.filter((el) => !el.isDeleted).map((el) => el.x))
  const topY = Math.min(...out.filter((el) => !el.isDeleted).map((el) => el.y))
  return [text('merge-title', left, topY - 60, `Merge of ${sources.map((s) => s.name).join(', ')}`, { fontSize: 24 }), ...out]
}

function descendants(g: ReturnType<typeof graph>, id: string): string[] {
  const out: string[] = []
  const walk = (at: string): void => {
    for (const c of g.children.get(at) ?? []) {
      out.push(c)
      walk(c)
    }
  }
  walk(id)
  for (const el of g.shown) if ('containerId' in el && el.containerId && (el.containerId === id || out.includes(el.containerId as string))) out.push(el.id)
  return out
}

/** Make each shape's list of bound arrows and labels agree with what points at it. */
function rebind(elements: El[]): El[] {
  const bound = new Map<string, { id: string; type: 'arrow' | 'text' }[]>()
  const add = (owner: string | null | undefined, id: string, type: 'arrow' | 'text'): void => {
    if (owner) bound.set(owner, [...(bound.get(owner) ?? []), { id, type }])
  }
  const ids = new Set(elements.map((el) => el.id))
  for (const el of elements) {
    if ('containerId' in el && el.containerId) add(el.containerId as string, el.id, 'text')
    const e = el as unknown as Mutable
    if (el.type === 'arrow') {
      add((e.startBinding as { elementId: string } | null)?.elementId, el.id, 'arrow')
      add((e.endBinding as { elementId: string } | null)?.elementId, el.id, 'arrow')
    }
  }
  return elements
    .filter((el) => {
      const e = el as unknown as Mutable
      if (el.type !== 'arrow') return true
      const s = (e.startBinding as { elementId: string } | null)?.elementId
      const t = (e.endBinding as { elementId: string } | null)?.elementId
      return (!s || ids.has(s)) && (!t || ids.has(t))
    })
    .map((el) => ({ ...el, boundElements: bound.get(el.id) ?? null }) as El)
}

/** The drawings a merge was made from, in order. */
export function sourcesOf(elements: readonly El[]): string[] {
  const out: string[] = []
  for (const el of elements) for (const s of sourcesOfEl(el)) if (!out.includes(s)) out.push(s)
  return out
}

/** Fade everything one source did not contribute. Layout shapes and titles stay. */
export function highlight(elements: readonly El[], source: string): El[] {
  const keep = new Set(elements.filter((el) => !sourcesOfEl(el).length || sourcesOfEl(el).includes(source)).map((el) => el.id))
  return dimAllBut(elements, keep)
}

export { undim }

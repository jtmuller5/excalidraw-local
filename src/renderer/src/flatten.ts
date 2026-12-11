import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { FADED, graph } from './trace.ts'
import { arrow, rect, text, textWidth } from './make.ts'
import { nameOfThing, tint, typeOf } from '../../schema.ts'
import type { Schema } from '../../schema.ts'

// Flattening a trace: the traced call chain as its own drawing, one row per step. Each
// node's step is one below its deepest caller (a loop is cut where it is first met). A class
// appears at every step one of its methods is on, holding only the methods traced there, and
// each step has a band per type. Copies keep their tags and code links.

type El = ExcalidrawElement
type Bound = { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null }

const HEADER = 40
const ROW = 30
const ROW_GAP = 8
const BOX_GAP = 40
const STEP_GAP = 90
const BAND_PAD = 24

const faded = (el: El): boolean => el.opacity === FADED && !!el.customData?.traceStash

/** What a shape is called: its schema name, its label, or the free text on it. */
function labelOf(el: El, all: readonly El[], children: Map<string, string[]>): string {
  const named = nameOfThing(el)
  if (named) return named
  const bound = all.find((t) => t.type === 'text' && 'containerId' in t && t.containerId === el.id) as (El & { text: string }) | undefined
  if (bound?.text) return bound.text.trim()
  const free = (children.get(el.id) ?? []).map((id) => all.find((e) => e.id === id)).find((e) => e?.type === 'text') as (El & { text: string }) | undefined
  return free?.text?.trim() || el.type
}

export function flattenTrace(elements: readonly El[], schema: Schema | null, title: string): El[] {
  const g = graph(elements)
  const arrows = g.arrows.filter((a) => !faded(a))
  const nodes = new Set(arrows.flatMap((a) => [g.from(a), g.to(a)]))
  const owner = (id: string): string => {
    let at = id
    for (let p = g.parent.get(at); p; p = g.parent.get(at)) at = p
    return at
  }

  // Steps: one below the deepest caller. Loops are cut where a walk from the starts (shapes
  // nothing calls, else the first in the drawing) first meets them.
  const callees = new Map<string, string[]>()
  const into = new Map<string, number>()
  for (const a of arrows) {
    callees.set(g.from(a), [...(callees.get(g.from(a)) ?? []), g.to(a)])
    into.set(g.to(a), (into.get(g.to(a)) ?? 0) + 1)
  }
  const ordered = elements.map((el) => el.id).filter((id) => nodes.has(id))
  const forward = new Map<string, string[]>()
  const state = new Map<string, 1 | 2>()
  const walk = (id: string): void => {
    state.set(id, 1)
    for (const next of callees.get(id) ?? []) {
      if (state.get(next) === 1) continue
      forward.set(next, [...(forward.get(next) ?? []), id])
      if (!state.has(next)) walk(next)
    }
    state.set(id, 2)
  }
  for (const id of ordered) if (!into.get(id) && !state.has(id)) walk(id)
  for (const id of ordered) if (!state.has(id)) walk(id)
  const step = new Map<string, number>()
  const depth = (id: string): number => {
    if (step.has(id)) return step.get(id)!
    step.set(id, 0)
    const d = Math.max(0, ...(forward.get(id) ?? []).map((from) => depth(from) + 1))
    step.set(id, d)
    return d
  }
  for (const id of nodes) depth(id)

  // Per step: the boxes on it, each with the traced rows it holds there.
  const order = schema?.types.map((t) => t.id) ?? []
  const rank = (id: string): number => {
    const t = typeOf(g.byId.get(id)!)
    const i = t ? order.indexOf(t) : -1
    return i < 0 ? order.length : i
  }
  const steps: Map<string, string[]>[] = []
  for (const id of nodes) {
    const s = step.get(id)!
    const boxes = (steps[s] ??= new Map())
    const o = owner(id)
    boxes.set(o, [...(boxes.get(o) ?? []), ...(id === o ? [] : [id])])
  }

  const out: El[] = []
  const copyOf = new Map<string, string>()
  const at = (id: string, s: number): string => `f${s}-${id}`
  const keep = (el: El): Record<string, unknown> => {
    const { schemaType, schemaName, data } = el.customData ?? {}
    return { ...(schemaType ? { schemaType } : {}), ...(schemaName ? { schemaName } : {}), ...(data ? { data } : {}) }
  }
  let y = 0
  steps.forEach((boxes, s) => {
    if (!boxes) return
    const list = [...boxes.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || labelOf(g.byId.get(a[0])!, elements, g.children).localeCompare(labelOf(g.byId.get(b[0])!, elements, g.children)))
    let x = BAND_PAD
    let tallest = 0
    let bandStart = x
    let bandType = list.length ? rank(list[0][0]) : 0
    const bands: { start: number; end: number; type: number }[] = []
    for (const [o, rows] of list) {
      if (rank(o) !== bandType) {
        bands.push({ start: bandStart, end: x - BOX_GAP, type: bandType })
        bandStart = x + BAND_PAD
        x = bandStart
        bandType = rank(o)
      }
      const src = g.byId.get(o)!
      const name = labelOf(src, elements, g.children)
      const rowNames = rows.map((r) => labelOf(g.byId.get(r)!, elements, g.children))
      const width = Math.max(180, ...[name, ...rowNames].map((n) => textWidth(n) + 40))
      const height = rows.length ? HEADER + rows.length * (ROW + ROW_GAP) + 4 : 60
      const id = at(o, s)
      copyOf.set(`${o}@${s}`, id)
      out.push(rect(id, x, y + BAND_PAD + 24, width, height, { customData: keep(src), backgroundColor: '#ffffff' }))
      if (rows.length) out.push(text(`${id}-name`, x + 10, y + BAND_PAD + 34, name, { customData: { parentId: id } }))
      else {
        out.push(text(`${id}-label`, x + 10, y + BAND_PAD + 44, name, { containerId: id, textAlign: 'center', verticalAlign: 'middle' }))
      }
      rows.forEach((r, k) => {
        const rid = at(r, s)
        copyOf.set(`${r}@${s}`, rid)
        const ry = y + BAND_PAD + 24 + HEADER + k * (ROW + ROW_GAP)
        out.push(rect(rid, x + 10, ry, width - 20, ROW, { customData: { ...keep(g.byId.get(r)!), parentId: id } }))
        out.push(text(`${rid}-label`, x + 16, ry + 6, rowNames[k], { containerId: rid, textAlign: 'center', verticalAlign: 'middle' }))
      })
      x += width + BOX_GAP
      tallest = Math.max(tallest, height)
    }
    bands.push({ start: bandStart, end: x - BOX_GAP, type: bandType })
    for (const b of bands) {
      const t = schema?.types[b.type]
      const id = `fband${s}-${b.type}`
      out.unshift(
        rect(id, b.start - BAND_PAD, y, b.end - b.start + BAND_PAD * 2, tallest + BAND_PAD * 2 + 24, { backgroundColor: tint(t?.color), strokeColor: 'transparent', locked: true, customData: { layoutShape: 'band' } }),
        text(`${id}-label`, b.start - BAND_PAD + 10, y + 6, `${s + 1}. ${t?.name ?? 'Other'}`, { fontSize: 14, strokeColor: t?.color ?? '#495057', locked: true, customData: { layoutShape: 'label' } })
      )
    }
    y += tallest + BAND_PAD * 2 + 24 + STEP_GAP
  })

  // Arrows between the copies, in the trace's colours.
  for (const a of arrows) {
    const from = copyOf.get(`${g.from(a)}@${step.get(g.from(a))}`)
    const to = copyOf.get(`${g.to(a)}@${step.get(g.to(a))}`)
    // Drawn straight here: Excalidraw drops an elbow arrow's binding without a fixed point,
    // and the app makes them elbows once the shapes are measured.
    if (from && to) out.push(arrow(`f-${a.id}`, from, to, { strokeColor: a.strokeColor }))
  }
  out.unshift(text('flatten-title', BAND_PAD, -60, title, { fontSize: 24 }))
  return rebound(out)
}

/** Each shape lists the labels and arrows bound to it. */
function rebound(elements: El[]): El[] {
  const bound = new Map<string, { id: string; type: 'arrow' | 'text' }[]>()
  const add = (owner: string | null | undefined, id: string, type: 'arrow' | 'text'): void => {
    if (owner) bound.set(owner, [...(bound.get(owner) ?? []), { id, type }])
  }
  for (const el of elements) {
    if ('containerId' in el && el.containerId) add(el.containerId as string, el.id, 'text')
    const b = el as El & Bound
    if (el.type === 'arrow') {
      add(b.startBinding?.elementId, el.id, 'arrow')
      add(b.endBinding?.elementId, el.id, 'arrow')
    }
  }
  return elements.map((el) => (bound.has(el.id) ? ({ ...el, boundElements: bound.get(el.id) } as El) : el))
}

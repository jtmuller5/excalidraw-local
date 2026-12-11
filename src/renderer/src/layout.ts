import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { graph } from './trace.ts'
import { rect, text } from './make.ts'
import { tint, typeOf } from '../../schema.ts'
import type { Schema } from '../../schema.ts'

// Lay a drawing out by its arrows: top down (one row per step of the call chain) or left to
// right (one column per step). Each top-level shape moves with everything inside it, and the
// order within a step follows the steps around it, so arrows cross as little as possible.
// Shapes that no arrow joins go in a step of their own at the end.

type El = ExcalidrawElement
export type Direction = 'down' | 'right'
export type Layout = Direction | 'bands'

const STEP_GAP = 110
const SIDE_GAP = 60
const SWEEPS = 6

/** Shapes a layout drew (bands, package groups and their labels), which the next layout replaces. */
export const isLayoutShape = (el: El): boolean => !!el.customData?.layoutShape
/** The layout a drawing was last given, read from the shapes it drew. */
export const layoutOf = (elements: readonly El[]): Layout | null =>
  elements.some((el) => !el.isDeleted && el.customData?.layoutShape === 'band') ? 'bands' : null

export function layered(input: readonly El[], direction: Direction): El[] {
  const elements = input.filter((el) => !isLayoutShape(el))
  const g = graph(elements)
  const top = (id: string): string => {
    let at = id
    for (let p = g.parent.get(at); p; p = g.parent.get(at)) at = p
    return at
  }
  const isUnit = (el: El): boolean => el.type !== 'arrow' && el.type !== 'line' && el.type !== 'text' && !g.parent.has(el.id)
  const units = g.shown.filter(isUnit)
  if (!units.length) return [...elements]
  const ids = units.map((u) => u.id)
  const box = new Map(units.map((u) => [u.id, u]))

  // Unit-level edges, without self loops or repeats.
  const out = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]))
  const into = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]))
  for (const a of g.arrows) {
    const [s, t] = [top(g.from(a)), top(g.to(a))]
    if (s === t || !box.has(s) || !box.has(t)) continue
    out.get(s)!.add(t)
    into.get(t)!.add(s)
  }

  // Break cycles: drop the edges a depth-first walk finds pointing back.
  const along = (u: El): number => (direction === 'down' ? u.x : u.y)
  const across = (u: El): number => (direction === 'down' ? u.y : u.x)
  const byPlace = [...ids].sort((a, b) => across(box.get(a)!) - across(box.get(b)!) || along(box.get(a)!) - along(box.get(b)!))
  const state = new Map<string, 1 | 2>()
  const forward = new Map<string, string[]>(ids.map((id) => [id, []]))
  const visit = (id: string): void => {
    state.set(id, 1)
    for (const next of out.get(id)!) {
      if (state.get(next) === 1) continue
      forward.get(id)!.push(next)
      if (!state.has(next)) visit(next)
    }
    state.set(id, 2)
  }
  for (const id of byPlace) if (!into.get(id)!.size && !state.has(id)) visit(id)
  for (const id of byPlace) if (!state.has(id)) visit(id)

  // Steps: one below the deepest caller.
  const step = new Map<string, number>()
  const callers = new Map<string, string[]>(ids.map((id) => [id, []]))
  for (const [from, tos] of forward) for (const to of tos) callers.get(to)!.push(from)
  // `forward` has no cycles, so the walk ends; `path` only guards against surprises.
  const path = new Set<string>()
  const depth = (id: string): number => {
    if (step.has(id)) return step.get(id)!
    path.add(id)
    let d = 0
    for (const from of callers.get(id)!) if (!path.has(from)) d = Math.max(d, depth(from) + 1)
    path.delete(id)
    step.set(id, d)
    return d
  }
  const joined = ids.filter((id) => out.get(id)!.size || into.get(id)!.size)
  for (const id of joined) depth(id)
  const last = Math.max(-1, ...step.values())
  for (const id of ids) if (!step.has(id)) step.set(id, last + 1)

  // Order within each step: start from where things are, then sweep by the mean place of neighbours.
  const steps: string[][] = []
  for (const id of byPlace) (steps[step.get(id)!] ??= []).push(id)
  for (const row of steps) row?.sort((a, b) => along(box.get(a)!) - along(box.get(b)!))
  const rank = (): Map<string, number> => new Map(steps.flatMap((row) => (row ?? []).map((id, i) => [id, i] as [string, number])))
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const down = sweep % 2 === 0
    const order = down ? steps.map((_, i) => i) : steps.map((_, i) => steps.length - 1 - i)
    for (const i of order) {
      const row = steps[i]
      if (!row) continue
      const at = rank()
      const near = (id: string): number[] => [...(down ? into.get(id)! : out.get(id)!)].filter((n) => at.has(n)).map((n) => at.get(n)!)
      const key = new Map(row.map((id, k) => {
        const ns = near(id)
        return [id, ns.length ? ns.reduce((s, n) => s + n, 0) / ns.length : k] as [string, number]
      }))
      row.sort((a, b) => key.get(a)! - key.get(b)!)
    }
  }

  // Place: each step is a row (or column), centred on the widest one.
  const size = (id: string): [number, number] => {
    const u = box.get(id)!
    return direction === 'down' ? [u.width, u.height] : [u.height, u.width]
  }
  const spans = steps.map((row) => (row ?? []).reduce((s, id) => s + size(id)[0], 0) + SIDE_GAP * Math.max(0, (row?.length ?? 0) - 1))
  const widest = Math.max(...spans)
  const origin = {
    x: Math.min(...units.map((u) => u.x)),
    y: Math.min(...units.map((u) => u.y))
  }
  const target = new Map<string, { x: number; y: number }>()
  let cross = 0
  steps.forEach((row, i) => {
    if (!row) return
    let at = (widest - spans[i]) / 2
    const thick = Math.max(...row.map((id) => size(id)[1]))
    for (const id of row) {
      const [len, deep] = size(id)
      const a = at
      const c = cross + (thick - deep) / 2
      target.set(id, direction === 'down' ? { x: origin.x + a, y: origin.y + c } : { x: origin.x + c, y: origin.y + a })
      at += len + SIDE_GAP
    }
    cross += thick + STEP_GAP
  })

  return move(elements, g, target, box)
}

// Bands: one horizontal band per schema type, in the schema's order, each holding the shapes
// of that type, grouped by package (the folder their code is in) inside dashed boxes. Types
// marked `side` stack in a column to the right, each level with what calls into it. Within a
// band, shapes sit below the shapes that call them, so arrows mostly run straight down.

const GAP = 28
const GROUP_PAD = 24
const GROUP_HEAD = 40
const BAND_PAD = 40
const BAND_GAP = 40
const SIDE_COLUMN_GAP = 140
const MAX_ROW = 1800
const OTHER = '\u0000other'

/** The package a shape's code lives in: the folder of its (or its first row's) source file. */
function domainOf(g: ReturnType<typeof graph>, id: string): string {
  const source = (el: El | undefined): string | undefined => {
    const s = (el?.customData?.data as { source?: unknown } | undefined)?.source
    return typeof s === 'string' && s.startsWith('/') ? s : undefined
  }
  const found = source(g.byId.get(id)) ?? (g.children.get(id) ?? []).map((c) => source(g.byId.get(c))).find(Boolean)
  if (!found) return ''
  const dirs = found.replace(/:\d+$/, '').split('/').slice(0, -1)
  return dirs[dirs.length - 1] ?? ''
}

export function bands(input: readonly El[], schema: Schema): El[] {
  const elements = input.filter((el) => !isLayoutShape(el))
  const g = graph(elements)
  const top = (id: string): string => {
    let at = id
    for (let p = g.parent.get(at); p; p = g.parent.get(at)) at = p
    return at
  }
  const units = g.shown.filter((el) => el.type !== 'arrow' && el.type !== 'line' && el.type !== 'text' && !g.parent.has(el.id))
  if (!units.length) return [...elements]
  const box = new Map(units.map((u) => [u.id, u]))
  const known = new Set(schema.types.map((t) => t.id))
  const typeOfUnit = (u: El): string => {
    const own = typeOf(u) ?? (g.children.get(u.id) ?? []).map((c) => typeOf(g.byId.get(c)!)).find(Boolean)
    return own && known.has(own) ? own : OTHER
  }
  const kind = new Map(units.map((u) => [u.id, typeOfUnit(u)]))
  const domain = new Map(units.map((u) => [u.id, domainOf(g, u.id)]))
  const callers = new Map<string, Set<string>>(units.map((u) => [u.id, new Set()]))
  for (const a of g.arrows) {
    const [s, t] = [top(g.from(a)), top(g.to(a))]
    if (s !== t && box.has(s) && box.has(t)) callers.get(t)!.add(s)
  }

  const side = new Set(schema.types.filter((t) => t.side).map((t) => t.id))
  const mainTypes = [...schema.types.filter((t) => !t.side).map((t) => t.id), OTHER].filter((t) => units.some((u) => kind.get(u.id) === t))
  const sideTypes = schema.types.filter((t) => t.side).map((t) => t.id).filter((t) => units.some((u) => kind.get(u.id) === t))
  const nameOf = (t: string): string => (t === OTHER ? 'Other' : schema.types.find((x) => x.id === t)!.name)
  const colorOf = (t: string): string | undefined => schema.types.find((x) => x.id === t)?.color

  const target = new Map<string, { x: number; y: number }>()
  const centre = (id: string): number => {
    const t = target.get(id)
    return t ? t.x + box.get(id)!.width / 2 : box.get(id)!.x + box.get(id)!.width / 2
  }
  const origin = { x: Math.min(...units.map((u) => u.x)), y: Math.min(...units.map((u) => u.y)) }
  const made: El[] = []
  const placedBands: { type: string; top: number; height: number }[] = []
  let y = origin.y
  let right = origin.x

  for (const type of mainTypes) {
    const members = units.filter((u) => kind.get(u.id) === type && !side.has(type))
    // Where each shape would like to be: under its callers, else where it is now.
    const want = (id: string): number => {
      const cs = [...callers.get(id)!].filter((c) => target.has(c))
      return cs.length ? cs.reduce((s, c) => s + centre(c), 0) / cs.length : centre(id)
    }
    const groups = new Map<string, El[]>()
    for (const u of members) groups.set(domain.get(u.id)!, [...(groups.get(domain.get(u.id)!) ?? []), u])
    const ordered = [...groups.entries()]
      .map(([name, list]) => ({ name, list: list.sort((a, b) => want(a.id) - want(b.id) || a.id.localeCompare(b.id)) }))
      .sort((a, b) => want(a.list[0].id) - want(b.list[0].id) || a.name.localeCompare(b.name))
    const head = BAND_PAD + 24
    let x = origin.x + BAND_PAD
    let rowTop = y + head
    let rowHeight = 0
    let bandRight = x
    for (const group of ordered) {
      const framed = group.name !== ''
      const pad = framed ? GROUP_PAD : 0
      const lead = framed ? GROUP_HEAD : 0
      const width = group.list.reduce((s, u) => s + u.width, 0) + GAP * (group.list.length - 1) + pad * 2
      if (x > origin.x + BAND_PAD && x + width > origin.x + MAX_ROW) {
        x = origin.x + BAND_PAD
        rowTop += rowHeight + GAP
        rowHeight = 0
      }
      const height = Math.max(...group.list.map((u) => u.height)) + pad * 2 + lead
      let ux = x + pad
      for (const u of group.list) {
        target.set(u.id, { x: ux, y: rowTop + lead + pad })
        ux += u.width + GAP
      }
      if (framed) {
        const id = `group-${type}-${group.name}`.replace(/[^\w-]/g, '_')
        made.push(rect(id, x, rowTop, width, height, { strokeStyle: 'dashed', strokeColor: '#868e96', locked: true, customData: { layoutShape: 'group' } }))
        made.push(text(`${id}-label`, x + 12, rowTop + 10, group.name, { fontSize: 14, strokeColor: '#868e96', locked: true, customData: { layoutShape: 'label' } }))
      }
      x += width + GAP * 2
      bandRight = Math.max(bandRight, x - GAP * 2)
      rowHeight = Math.max(rowHeight, height)
    }
    const bandHeight = rowTop + rowHeight + BAND_PAD - y
    placedBands.push({ type, top: y, height: bandHeight })
    right = Math.max(right, bandRight + BAND_PAD)
    y += bandHeight + BAND_GAP
  }

  // Side types: a column to the right, each shape level with the mean of its callers.
  const sideX = right + SIDE_COLUMN_GAP
  let sideBottom = origin.y
  for (const type of sideTypes) {
    const members = units.filter((u) => kind.get(u.id) === type)
    const level = (id: string): number => {
      const cs = [...callers.get(id)!].filter((c) => target.has(c))
      return cs.length ? cs.reduce((s, c) => s + target.get(c)!.y, 0) / cs.length : box.get(id)!.y
    }
    members.sort((a, b) => level(a.id) - level(b.id) || a.id.localeCompare(b.id))
    const sectionTop = Math.max(sideBottom, members.length ? level(members[0].id) - BAND_PAD - 24 : sideBottom)
    let at = sectionTop + BAND_PAD + 24
    const width = Math.max(...members.map((u) => u.width))
    for (const u of members) {
      at = Math.max(at, level(u.id))
      target.set(u.id, { x: sideX + BAND_PAD, y: at })
      at += u.height + GAP
    }
    const height = at - GAP + BAND_PAD - sectionTop
    made.push(...bandShapes(type, nameOf(type), colorOf(type), sideX, sectionTop, width + BAND_PAD * 2, height))
    sideBottom = sectionTop + height + BAND_GAP
  }
  for (const b of placedBands) made.unshift(...bandShapes(b.type, nameOf(b.type), colorOf(b.type), origin.x, b.top, right - origin.x, b.height))

  return [...made, ...move(elements, g, target, box)]
}

function bandShapes(type: string, name: string, color: string | undefined, x: number, y: number, width: number, height: number): El[] {
  const id = `band-${type === OTHER ? 'other' : type}`.replace(/[^\w-]/g, '_')
  return [
    rect(id, x, y, width, height, { backgroundColor: tint(color), strokeColor: 'transparent', locked: true, customData: { layoutShape: 'band', band: type } }),
    text(`${id}-label`, x + 16, y + 12, name, { fontSize: 20, strokeColor: color ?? '#495057', locked: true, customData: { layoutShape: 'label' } })
  ]
}

/** Move each placed shape with everything inside it and every label on it. */
function move(elements: El[], g: ReturnType<typeof graph>, target: Map<string, { x: number; y: number }>, box: Map<string, El>): El[] {
  const shift = new Map<string, [number, number]>()
  const carry = (id: string, d: [number, number]): void => {
    shift.set(id, d)
    for (const child of g.children.get(id) ?? []) carry(child, d)
  }
  for (const [id, t] of target) carry(id, [t.x - box.get(id)!.x, t.y - box.get(id)!.y])
  for (const el of g.shown) {
    const container = el.type === 'text' && 'containerId' in el ? el.containerId : null
    if (container && shift.has(container)) shift.set(el.id, shift.get(container)!)
  }
  return elements.map((el) => {
    const d = shift.get(el.id)
    if (!d || (d[0] === 0 && d[1] === 0)) return el
    return { ...el, x: el.x + d[0], y: el.y + d[1], version: el.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as El
  })
}

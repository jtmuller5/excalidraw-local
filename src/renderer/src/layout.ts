import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { graph } from './trace.ts'

// Lay a drawing out by its arrows: top down (one row per step of the call chain) or left to
// right (one column per step). Each top-level shape moves with everything inside it, and the
// order within a step follows the steps around it, so arrows cross as little as possible.
// Shapes that no arrow joins go in a step of their own at the end.

type El = ExcalidrawElement
export type Direction = 'down' | 'right'

const STEP_GAP = 110
const SIDE_GAP = 60
const SWEEPS = 6

export function layered(elements: readonly El[], direction: Direction): El[] {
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

  // Move each unit with everything inside it and every label on it.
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

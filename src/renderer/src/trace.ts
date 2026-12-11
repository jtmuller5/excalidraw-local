import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

// Tracing follows the arrows from what is selected: up to what leads to it, down to where
// it goes, or both. What the trace reaches stays as it is, with its arrows tinted (blue
// coming in, red going out); everything else fades. Focus does the same for the shapes
// where the arrows start, or where they end.
//
// The fading is a view, not an edit: each changed element keeps its own opacity and
// colour in `customData.traceStash`, and `undim` puts them back. The app undims before
// every save, so a trace never reaches the file.

type El = ExcalidrawElement
export type Direction = 'up' | 'down' | 'both'
export type Ends = 'starters' | 'leaves'

export const TRACE_IN = '#1971c2'
export const TRACE_OUT = '#e03131'
export const FADED = 12
const STASH = 'traceStash'
const CONTAINERS = new Set(['rectangle', 'ellipse', 'diamond', 'frame', 'magicframe'])

type Stash = { opacity: number; strokeColor: string }
type Arrow = El & { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null }

const live = (el: El): boolean => !el.isDeleted
const area = (el: El): number => Math.abs(el.width * el.height)
const isLabel = (el: El): boolean => el.type === 'text' && 'containerId' in el && !!el.containerId
const labelOf = (el: El): string | null => (isLabel(el) ? (el as El & { containerId: string }).containerId : null)
const holds = (outer: El, x: number, y: number): boolean =>
  x >= outer.x && x <= outer.x + outer.width && y >= outer.y && y <= outer.y + outer.height
const inside = (inner: El, outer: El): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height

/** The drawing as a graph: who contains whom, and which shapes each arrow joins. */
export function graph(elements: readonly El[]) {
  const shown = elements.filter(live)
  const byId = new Map(shown.map((el) => [el.id, el]))
  // Bands and package groups a layout drew sit behind shapes; they hold nothing.
  const containers = shown.filter((el) => CONTAINERS.has(el.type) && !el.customData?.layoutShape)
  // A shape's parent: the one nesting recorded, else its frame, else the smallest container around it.
  const parent = new Map<string, string>()
  for (const el of shown) {
    if (el.type === 'arrow' || el.type === 'line' || isLabel(el) || el.customData?.layoutShape) continue
    const recorded = el.customData?.parentId as string | undefined
    if (recorded && byId.has(recorded)) {
      parent.set(el.id, recorded)
      continue
    }
    if (el.frameId && byId.has(el.frameId)) {
      parent.set(el.id, el.frameId)
      continue
    }
    let best: El | null = null
    for (const c of containers) if (c.id !== el.id && area(c) > area(el) && inside(el, c) && (!best || area(c) < area(best))) best = c
    if (best) parent.set(el.id, best.id)
  }
  const children = new Map<string, string[]>()
  for (const [child, p] of parent) children.set(p, [...(children.get(p) ?? []), child])
  const arrows = (shown.filter((el) => el.type === 'arrow') as Arrow[]).filter(
    (a) => a.startBinding && a.endBinding && byId.has(a.startBinding.elementId) && byId.has(a.endBinding.elementId)
  )
  const from = (a: Arrow): string => a.startBinding!.elementId
  const to = (a: Arrow): string => a.endBinding!.elementId
  return { shown, byId, parent, children, arrows, from, to }
}

export type Graph = ReturnType<typeof graph>

/** The smallest container holding a point. */
function smallestAt(g: Graph, x: number, y: number): El | null {
  let best: El | null = null
  for (const c of g.shown) if (CONTAINERS.has(c.type) && !c.customData?.layoutShape && holds(c, x, y) && (!best || area(c) < area(best))) best = c
  return best
}

/** A shape and everything inside it. */
function withDescendants(g: Graph, id: string, into: Set<string>): void {
  if (into.has(id)) return
  into.add(id)
  for (const child of g.children.get(id) ?? []) withDescendants(g, child, into)
}

/** What a selection traces from: a label stands for its shape, a free label for the shape under it. */
function seedsOf(g: Graph, selected: readonly string[]): Set<string> {
  const seeds = new Set<string>()
  for (const id of selected) {
    const el = g.byId.get(id)
    if (!el) continue
    const container = labelOf(el)
    if (container) withDescendants(g, container, seeds)
    else if (el.type === 'text') {
      const best = smallestAt(g, el.x + el.width / 2, el.y + el.height / 2)
      if (best) withDescendants(g, best.id, seeds)
    } else if (el.type !== 'arrow') withDescendants(g, id, seeds)
  }
  return seeds
}

/** Walk the arrows one way from the seeds. Returns the shapes and arrows reached. */
function walk(g: Graph, seeds: Set<string>, way: 'up' | 'down'): { shapes: Set<string>; arrows: Set<string> } {
  const shapes = new Set(seeds)
  const arrows = new Set<string>()
  const queue = [...seeds]
  while (queue.length) {
    const at = queue.shift()!
    for (const a of g.arrows) {
      const [near, far] = way === 'up' ? [g.to(a), g.from(a)] : [g.from(a), g.to(a)]
      if (near !== at) continue
      arrows.add(a.id)
      if (!shapes.has(far)) {
        shapes.add(far)
        queue.push(far)
      }
    }
  }
  return { shapes, arrows }
}

/**
 * Fade everything outside `keep` and tint the given arrows. Containers of kept shapes, the
 * labels of anything kept, and titles (free text inside a kept shape or inside no shape
 * at all) stay, so the trace still reads.
 */
function fade(elements: readonly El[], g: Graph, keep: Set<string>, tint: Map<string, string>): El[] {
  const kept = new Set(keep)
  for (const id of keep) for (let p = g.parent.get(id); p && !kept.has(p); p = g.parent.get(p)) kept.add(p)
  for (const el of g.shown) {
    const container = labelOf(el)
    if (el.customData?.layoutShape) kept.add(el.id)
    else if (container && kept.has(container)) kept.add(el.id)
    else if (el.type === 'text' && !container) {
      const cx = el.x + el.width / 2
      const cy = el.y + el.height / 2
      const around = smallestAt(g, cx, cy)
      if (!around || kept.has(around.id)) kept.add(el.id)
    }
  }
  return elements.map((el) => {
    if (!live(el)) return el
    const color = tint.get(el.id)
    if (kept.has(el.id) && !color) return el
    return restyle(el, kept.has(el.id) ? { strokeColor: color! } : { opacity: FADED })
  })
}

function restyle(el: El, patch: Partial<Stash>): El {
  const stash = (el.customData?.[STASH] as Stash | undefined) ?? { opacity: el.opacity, strokeColor: el.strokeColor }
  return touch({ ...el, ...patch, customData: { ...el.customData, [STASH]: stash } } as El)
}

function touch(el: El): El {
  return { ...el, version: el.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as El
}

/** Put back every opacity and colour a trace changed. */
export function undim(elements: readonly El[]): El[] {
  return elements.map((el) => {
    const stash = el.customData?.[STASH] as Stash | undefined
    if (!stash) return el
    const { [STASH]: _, ...customData } = el.customData!
    return touch({ ...el, opacity: stash.opacity, strokeColor: stash.strokeColor, customData: Object.keys(customData).length ? customData : undefined } as El)
  })
}

export const isTraced = (elements: readonly El[]): boolean => elements.some((el) => el.customData?.[STASH])

/**
 * Trace from the selection. `both` follows what leads to it and where it goes, but not the
 * other callers of what it calls. Returns the restyled elements and how many shapes stay.
 */
export function trace(elements: readonly El[], selected: readonly string[], direction: Direction): { elements: El[]; count: number } {
  const clean = undim(elements)
  const g = graph(clean)
  const seeds = seedsOf(g, selected)
  const up = direction === 'down' ? null : walk(g, seeds, 'up')
  const down = direction === 'up' ? null : walk(g, seeds, 'down')
  const keep = new Set([...(up?.shapes ?? []), ...(down?.shapes ?? []), ...(up?.arrows ?? []), ...(down?.arrows ?? [])])
  const tint = new Map<string, string>()
  for (const id of up?.arrows ?? []) tint.set(id, TRACE_IN)
  for (const id of down?.arrows ?? []) tint.set(id, TRACE_OUT)
  const count = [...keep].filter((id) => g.byId.get(id)?.type !== 'arrow').length
  return { elements: fade(clean, g, keep, tint), count }
}

/** Fade every element not in `keep`, as a view (see `undim`). */
export function dimAllBut(elements: readonly El[], keep: Set<string>): El[] {
  return undim(elements).map((el) => (el.isDeleted || keep.has(el.id) ? el : restyle(el, { opacity: FADED })))
}

/** Keep the shapes arrows only leave (starters) or only reach (leaves). */
export function focusEnds(elements: readonly El[], ends: Ends): { elements: El[]; count: number } {
  const clean = undim(elements)
  const g = graph(clean)
  const out = new Set(g.arrows.map(g.from))
  const into = new Set(g.arrows.map(g.to))
  const keep = new Set([...(ends === 'starters' ? out : into)].filter((id) => !(ends === 'starters' ? into : out).has(id)))
  return { elements: fade(clean, g, keep, new Map()), count: keep.size }
}

import { convertToExcalidrawElements, restoreElements } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { route } from '../route'

// The drawing as the model sees it (components, what holds what, what connects to what),
// and the model's changes turned back into shapes. The model never gives coordinates:
// new components are placed here, next to their siblings, so nothing the user arranged moves
// while the user talks. A container grows to fit what is put in it and pushes its neighbours
// along rather than overlapping them.

export type Where = 'below' | 'above' | 'left' | 'right'
export type Op =
  | { op: 'add'; id: string; label: string; in?: string | null; shape?: 'box' | 'ellipse' | 'diamond'; where?: Where; of?: string | string[] }
  | { op: 'connect'; from: string; to: string; label?: string }
  | { op: 'rename'; id: string; label: string }
  | { op: 'move'; id?: string; ids?: string[]; in: string | null }
  | { op: 'place'; id?: string; ids?: string[]; where: Where; of: string | string[] }
  | { op: 'arrange'; ids: string[]; as: 'row' | 'column' }
  | { op: 'select'; ids: string[]; mode?: 'set' | 'add' | 'remove' }
  | { op: 'style'; ids?: string[]; id?: string; fill?: string; stroke?: string; border?: 'solid' | 'dashed' | 'dotted'; size?: 'bigger' | 'smaller'; shape?: 'box' | 'ellipse' | 'diamond' }
  | { op: 'nudge'; ids?: string[]; id?: string; direction: 'left' | 'right' | 'up' | 'down'; amount?: 'bit' | 'lot' }
  | { op: 'undo' }
  | { op: 'remove'; id: string }
  | { op: 'disconnect'; from: string; to: string }

// Colours by name, from Excalidraw's own palette: a strong one for lines and text, a pale
// one for fills so labels stay readable.
const COLORS: Record<string, { stroke: string; fill: string }> = {
  black: { stroke: '#1e1e1e', fill: '#e9ecef' },
  gray: { stroke: '#868e96', fill: '#e9ecef' },
  red: { stroke: '#e03131', fill: '#ffc9c9' },
  pink: { stroke: '#c2255c', fill: '#fcc2d7' },
  purple: { stroke: '#6741d9', fill: '#d0bfff' },
  blue: { stroke: '#1971c2', fill: '#a5d8ff' },
  teal: { stroke: '#0c8599', fill: '#96f2d7' },
  green: { stroke: '#2f9e44', fill: '#b2f2bb' },
  yellow: { stroke: '#f08c00', fill: '#ffec99' },
  orange: { stroke: '#e8590c', fill: '#ffd8a8' }
}
const COLOR_ALIASES: Record<string, string> = { grey: 'gray', violet: 'purple', cyan: 'teal', 'light blue': 'blue', gold: 'yellow' }
const colorOf = (name: string | undefined): (typeof COLORS)[string] | 'none' | undefined => {
  if (!name) return undefined
  const key = name.toLowerCase().trim()
  if (['none', 'no fill', 'clear', 'transparent', 'white'].includes(key)) return 'none'
  return COLORS[COLOR_ALIASES[key] ?? key]
}
/** A colour's name, if it is one of ours, for telling the model what each box looks like. */
const nameOfColor = (hex: unknown): string | undefined =>
  Object.entries(COLORS).find(([, c]) => c.fill === hex || c.stroke === hex)?.[0]

type El = Record<string, unknown> & {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  isDeleted?: boolean
  containerId?: string | null
  customData?: Record<string, unknown>
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
  text?: string
}

const NODES = new Set(['rectangle', 'ellipse', 'diamond'])
const SHAPE = { box: 'rectangle', ellipse: 'ellipse', diamond: 'diamond' } as const
// Sizes and spacing for what the model adds.
const NODE_H = 64
const MIN_W = 150
const CHAR_W = 9.5
const PAD = 24
// Room at the top of a container for its name.
const HEADER = 46
// Side by side needs room for an arrow and its label between; stacked rows less.
const GAP = 120
const ROW_GAP = 50
const TOP_GAP = 140
const MAX_ROW = 1100
const MAX_TOP_ROW = 1700
const ARROW_GAP = 6
// Roughly how wide an arrow's label is drawn (Excalidraw's 20 px hand font), and the line showing either side of it.
const LABEL_CHAR_W = 10.5
const LABEL_MARGIN = 28
const labelWidth = (text: string | undefined): number => (text ? text.length * LABEL_CHAR_W + 2 * LABEL_MARGIN : 0)
const LABEL_TOP = 10

const live = (el: El): boolean => !el.isDeleted
const isNode = (el: El): boolean => live(el) && NODES.has(el.type)

// What the model reads

/** The diagram as a list the model can read and refer back to by id. */
export function describe(all: readonly ExcalidrawElement[], selected: readonly string[] = []): string {
  const els = all as unknown as El[]
  const label = (id: string): string | undefined => els.find((t) => live(t) && t.type === 'text' && t.containerId === id)?.text
  const nodes = els.filter(isNode)
  const ids = new Set(nodes.map((n) => n.id))
  const r = Math.round
  // Positions let the model tell what is above, below or beside what. y grows downwards.
  const lines = ['Components (id: label, where it is as x,y with y growing downwards, and its size):']
  for (const n of nodes) {
    const parent = n.customData?.parentId as string | undefined
    const shape = n.type === 'rectangle' ? '' : ` ${n.type}`
    const fill = n.backgroundColor && n.backgroundColor !== 'transparent' ? nameOfColor(n.backgroundColor) : undefined
    const look = [fill && `${fill} fill`, n.strokeStyle && n.strokeStyle !== 'solid' ? `${n.strokeStyle} border` : ''].filter(Boolean).join(', ')
    lines.push(
      `- ${n.id}: ${JSON.stringify(label(n.id) ?? '')}${shape}${look ? ` (${look})` : ''} at ${r(n.x)},${r(n.y)} size ${r(n.width)}x${r(n.height)}${parent && ids.has(parent) ? `, inside ${parent}` : ''}`
    )
  }
  if (!nodes.length) lines.push('- (none yet)')
  // What the user has selected is what "this", "these" and "it" usually mean. A selected label means its shape.
  const picked = [
    ...new Set(
      selected
        .map((id) => els.find((e) => e.id === id))
        .map((e) => (e && e.type === 'text' && e.containerId ? e.containerId : e?.id))
        .filter((id): id is string => Boolean(id && ids.has(id)))
    )
  ]
  lines.push(`Selected now: ${picked.length ? picked.join(', ') : 'nothing'}`)
  lines.push('Connections:')
  const arrows = els.filter((a) => live(a) && a.type === 'arrow' && a.startBinding && a.endBinding)
  for (const a of arrows) {
    const text = label(a.id)
    lines.push(`- ${a.startBinding!.elementId} -> ${a.endBinding!.elementId}${text ? `: ${JSON.stringify(text)}` : ''}`)
  }
  if (!arrows.length) lines.push('- (none yet)')
  return lines.join('\n')
}

/** The ops in a model's reply: the last JSON object in it with an `ops` list. */
export function parseOps(reply: string): Op[] {
  const candidates = [...reply.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1])
  const bare = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)
  for (const text of [...candidates.reverse(), bare]) {
    try {
      const parsed = JSON.parse(text)
      if (Array.isArray(parsed?.ops)) return parsed.ops.filter((op: Op) => op && typeof op.op === 'string')
    } catch {
      // not this one
    }
  }
  throw new Error('The model did not answer with a list of changes')
}

// Applying changes

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'part'

function touch(el: El): void {
  el.version = ((el.version as number) ?? 1) + 1
  el.versionNonce = Math.floor(Math.random() * 2 ** 31)
  el.updated = Date.now()
}

/** Apply the model's changes. Returns the new elements and what changed, in words. */
export function applyOps(
  all: readonly ExcalidrawElement[],
  ops: Op[],
  selected: readonly string[] = []
): { elements: ExcalidrawElement[]; summary: string; selection: string[] | null; added: string[]; removed: string[] } {
  const els: El[] = all.map((el) => ({ ...el }) as unknown as El)
  const byId = (id: string | null | undefined): El | undefined => (id ? els.find((e) => e.id === id && live(e)) : undefined)
  const node = (id: string | null | undefined): El | undefined => {
    const el = byId(id)
    return el && isNode(el) ? el : undefined
  }
  const labelOf = (id: string): El | undefined => els.find((t) => live(t) && t.type === 'text' && t.containerId === id)
  const parentOf = (el: El): string | undefined => {
    const p = el.customData?.parentId as string | undefined
    return node(p) ? p : undefined
  }
  const childrenOf = (id: string | undefined): El[] => els.filter((e) => isNode(e) && parentOf(e) === id)
  const subtree = (el: El): El[] => [el, ...childrenOf(el.id).flatMap(subtree)]
  const touched = new Set<string>()
  const done: string[] = []

  const shift = (el: El, dx: number, dy: number): void => {
    for (const n of subtree(el)) {
      n.x += dx
      n.y += dy
      touched.add(n.id)
    }
  }

  /** Grow a container to hold its children, pushing its neighbours out of the way, then its own container. */
  const grow = (id: string | undefined): void => {
    const box = node(id)
    if (!box) return
    const kids = childrenOf(box.id)
    if (!kids.length) return
    const right = Math.max(...kids.map((k) => k.x + k.width)) + PAD
    const bottom = Math.max(...kids.map((k) => k.y + k.height)) + PAD
    const oldRight = box.x + box.width
    const oldBottom = box.y + box.height
    const dx = Math.max(0, right - oldRight)
    const dy = Math.max(0, bottom - oldBottom)
    if (!dx && !dy) return
    box.width += dx
    box.height += dy
    touched.add(box.id)
    for (const sibling of childrenOf(parentOf(box)).filter((s) => s.id !== box.id)) {
      const overlapsRows = sibling.y < oldBottom && sibling.y + sibling.height > box.y
      const overlapsColumns = sibling.x < oldRight && sibling.x + sibling.width > box.x
      if (dx && sibling.x >= oldRight - 1 && overlapsRows) shift(sibling, dx, 0)
      else if (dy && sibling.y >= oldBottom - 1 && overlapsColumns) shift(sibling, 0, dy)
    }
    grow(parentOf(box))
  }

  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: El): boolean =>
    a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

  /** Where a new component of this size goes in a container, or at the top level. */
  const slot = (parent: El | undefined, w: number, h: number, skip?: string): [number, number] => {
    const siblings = childrenOf(parent?.id).filter((s) => s.id !== skip)
    const gap = parent ? GAP : TOP_GAP
    const rowGap = parent ? ROW_GAP : TOP_GAP
    const maxRow = parent ? MAX_ROW : MAX_TOP_ROW
    if (!siblings.length) {
      if (parent) return [parent.x + PAD, parent.y + HEADER]
      const everything = els.filter(isNode)
      if (!everything.length) return [0, 0]
      return [Math.min(...everything.map((e) => e.x)), Math.max(...everything.map((e) => e.y + e.height)) + TOP_GAP]
    }
    const left = parent ? parent.x + PAD : Math.min(...siblings.map((s) => s.x))
    const below: [number, number] = [left, Math.max(...siblings.map((s) => s.y + s.height)) + rowGap]
    // The last row: everything level with the lowest-starting sibling, whatever its height.
    const lastTop = Math.max(...siblings.map((s) => s.y))
    const row = siblings.filter((s) => s.y <= lastTop + 1 && s.y + s.height > lastTop)
    const end = Math.max(...row.map((s) => s.x + s.width))
    const top = Math.min(...row.map((s) => s.y))
    if (end + gap + w - left > maxRow) return below
    // Never on top of anything already there.
    const spot = { x: end + gap, y: top, width: w, height: h }
    const others = parent ? siblings : els.filter((n) => isNode(n) && !parentOf(n) && n.id !== skip)
    return others.some((n) => overlaps(spot, n)) ? below : [spot.x, spot.y]
  }

  const topOf = (el: El): El => {
    let top = el
    for (let p = parentOf(top); p; p = parentOf(top)) top = node(p)!
    return top
  }
  const added = new Set<string>()

  /**
   * Widen the gap between two connected components that sit side by side until their
   * arrow's label fits, pushing whatever is to the right along with the further one.
   */
  const makeRoom = (a: El, b: El, label: string | undefined): void => {
    const needed = labelWidth(label)
    if (!needed) return
    const [l, r] = a.x <= b.x ? [a, b] : [b, a]
    const side = l.y < r.y + r.height && l.y + l.height > r.y
    if (!side) return
    const gap = r.x - (l.x + l.width)
    if (gap < 0 || gap >= needed) return
    // Move the right one at the level where the two part ways: siblings, or two top-level trees.
    const mover = parentOf(l) === parentOf(r) ? r : topOf(r)
    if (mover === topOf(l)) return
    const level = parentOf(mover)
    const delta = needed - gap
    for (const n of childrenOf(level)) if (n.x >= mover.x - 1) shift(n, delta, 0)
    grow(level)
  }

  const removeArrows = (keep: (a: El) => boolean): void => {
    for (const a of els) {
      if (!live(a) || a.type !== 'arrow' || keep(a)) continue
      a.isDeleted = true
      touch(a)
      const text = labelOf(a.id)
      if (text) {
        text.isDeleted = true
        touch(text)
      }
    }
  }

  // Set by a select op: the components to select once the change is applied. Null leaves the user's selection alone.
  let selection: string[] | null = null
  const removed: string[] = []
  const newIds: string[] = []
  const many = (op: { id?: string; ids?: string[] }): El[] =>
    [...new Set([...(op.ids ?? []), ...(op.id ? [op.id] : [])])].map((id) => node(id)).filter((n): n is El => Boolean(n))
  const bounds = (items: El[]): { x: number; y: number; width: number; height: number } => {
    const x = Math.min(...items.map((n) => n.x))
    const y = Math.min(...items.map((n) => n.y))
    return { x, y, width: Math.max(...items.map((n) => n.x + n.width)) - x, height: Math.max(...items.map((n) => n.y + n.height)) - y }
  }

  /**
   * Put some components below, above or beside others, centred on them, keeping their own
   * arrangement. Whatever is already in that spot at the same level is pushed further along.
   */
  const place = (targets: El[], where: Where, anchors: El[]): boolean => {
    targets = targets.filter((t) => !anchors.includes(t))
    if (!targets.length || !anchors.length) return false
    const t = bounds(targets)
    const a = bounds(anchors)
    const nested = Boolean(parentOf(targets[0]))
    // Between rows, room for an arrow and its label.
    const gap = where === 'below' || where === 'above' ? (nested ? 70 : 110) : nested ? GAP : TOP_GAP
    const [x, y] =
      where === 'below'
        ? [a.x + a.width / 2 - t.width / 2, a.y + a.height + gap]
        : where === 'above'
          ? [a.x + a.width / 2 - t.width / 2, a.y - gap - t.height]
          : where === 'left'
            ? [a.x - gap - t.width, a.y + a.height / 2 - t.height / 2]
            : [a.x + a.width + gap, a.y + a.height / 2 - t.height / 2]
    const dx = x - t.x
    const dy = y - t.y
    for (const target of targets) shift(target, dx, dy)
    // Make way: what now overlaps at the same level moves on in the same direction.
    const spot = { x, y, width: t.width, height: t.height }
    const level = parentOf(targets[0])
    const moved = new Set(targets.flatMap(subtree).map((n) => n.id))
    for (const other of childrenOf(level)) {
      if (moved.has(other.id) || anchors.includes(other) || !overlaps(spot, other)) continue
      if (where === 'below') shift(other, 0, spot.y + spot.height + GAP - other.y)
      else if (where === 'above') shift(other, 0, spot.y - GAP - other.height - other.y)
      else if (where === 'left') shift(other, spot.x - GAP - other.width - other.x, 0)
      else shift(other, spot.x + spot.width + GAP - other.x, 0)
    }
    grow(level)
    return true
  }

  /** Line components up in a row or a column, in the order given, from where the first one is. */
  const arrange = (items: El[], as: 'row' | 'column'): boolean => {
    if (items.length < 2) return false
    const start = bounds(items)
    const nested = Boolean(parentOf(items[0]))
    let at = as === 'row' ? start.x : start.y
    for (const item of items) {
      if (as === 'row') shift(item, at - item.x, start.y - item.y)
      else shift(item, start.x - item.x, at - item.y)
      at += (as === 'row' ? item.width : item.height) + (as === 'row' ? (nested ? GAP : TOP_GAP) : nested ? 70 : 110)
    }
    grow(parentOf(items[0]))
    return true
  }

  /**
   * A deleted element keeps its id in the file. A new one with the same id would clash, and
   * Excalidraw would give the new one a random id, losing its label and arrows. So the new
   * element replaces the deleted one, and the deleted one's old label goes with it.
   */
  const reuse = (ids: string[]): void => {
    for (let i = els.length - 1; i >= 0; i--) {
      const e = els[i]
      if (e.isDeleted && (ids.includes(e.id) || (e.containerId && ids.includes(e.containerId)))) els.splice(i, 1)
    }
  }

  for (const op of ops) {
    if (op.op === 'add') {
      const label = String(op.label ?? '').trim()
      if (!label) continue
      const existing = node(op.id)
      if (existing) {
        const text = labelOf(existing.id)
        if (text && text.text !== label) Object.assign(text, { text: label, originalText: label }), touch(text)
        continue
      }
      const parent = node(op.in ?? undefined)
      const width = Math.max(MIN_W, Math.round(label.length * CHAR_W + 2 * PAD))
      const [x, y] = slot(parent, width, NODE_H)
      let id = slug(op.id || label)
      while (byId(id)) id += '-2'
      const created = convertToExcalidrawElements(
        [
          {
            type: SHAPE[op.shape ?? 'box'] ?? 'rectangle',
            id,
            x,
            y,
            width,
            height: NODE_H,
            roundness: { type: 3 },
            label: { text: label },
            customData: parent ? { parentId: parent.id } : {}
          }
        ] as never,
        { regenerateIds: false }
      ) as unknown as El[]
      // Children go just after their container, so they are drawn above it.
      // Removing the deleted copies first, so the positions below are counted after it.
      reuse(created.map((e) => e.id))
      const after = parent ? Math.max(...subtree(parent).map((n) => els.indexOf(n)), els.indexOf(parent)) + 1 : els.length
      els.splice(after, 0, ...created)
      touched.add(id)
      added.add(id)
      newIds.push(id)
      if (parent) {
        grow(parent.id)
        touched.add(parent.id)
      }
      if (op.where && op.of) {
        const anchors = (Array.isArray(op.of) ? op.of : [op.of]).map((a) => node(a)).filter((n): n is El => Boolean(n))
        if (place([node(id)!], op.where, anchors)) added.delete(id)
      }
      done.push(`added ${label}`)
    } else if (op.op === 'connect') {
      const a = node(op.from)
      const b = node(op.to)
      if (!a || !b || a === b) continue
      const exists = els.find((e) => live(e) && e.type === 'arrow' && e.startBinding?.elementId === a.id && e.endBinding?.elementId === b.id)
      if (exists) {
        const text = labelOf(exists.id)
        if (op.label && text && text.text !== op.label) Object.assign(text, { text: op.label, originalText: op.label }), touch(text)
        continue
      }
      const id = `${a.id}-to-${b.id}`
      const [arrow, ...label] = convertToExcalidrawElements(
        [{ type: 'arrow', id, x: 0, y: 0, width: 1, height: 1, elbowed: true, roundness: null, ...(op.label ? { label: { text: op.label } } : {}) }] as never,
        { regenerateIds: false }
      ) as unknown as El[]
      // An elbow arrow's ends must say where on each box they sit, or Excalidraw's restore
      // drops the bindings. The route is redone once everything is placed.
      const [sa, sb] = sides(a, b)
      arrow.startBinding = { elementId: a.id, focus: 0, gap: ARROW_GAP, fixedPoint: FIXED[sa] } as El['startBinding']
      arrow.endBinding = { elementId: b.id, focus: 0, gap: ARROW_GAP, fixedPoint: FIXED[sb] } as El['endBinding']
      reuse([arrow.id, ...label.map((l) => l.id)])
      els.push(arrow, ...label)
      makeRoom(a, b, op.label)
      touched.add(a.id)
      touched.add(b.id)
      done.push(`connected ${op.from} to ${op.to}`)
    } else if (op.op === 'rename') {
      const target = byId(op.id)
      const text = target && labelOf(target.id)
      if (text && op.label) {
        Object.assign(text, { text: op.label, originalText: op.label })
        touch(text)
        touched.add(target.id)
        done.push(`renamed ${op.id}`)
      }
    } else if (op.op === 'move') {
      const parent = node(op.in ?? undefined)
      for (const target of many(op)) {
        // Never into itself or something inside it.
        if (parent && subtree(target).includes(parent)) continue
        const old = parentOf(target)
        target.customData = { ...target.customData, parentId: parent?.id }
        const [x, y] = slot(parent, target.width, target.height, target.id)
        shift(target, x - target.x, y - target.y)
        grow(parent?.id)
        if (old) touched.add(old)
        done.push(`moved ${target.id}${parent ? ` into ${parent.id}` : ' out'}`)
      }
    } else if (op.op === 'place') {
      const anchors = (Array.isArray(op.of) ? op.of : [op.of]).map((a) => node(a)).filter((n): n is El => Boolean(n))
      const targets = many(op)
      if (['below', 'above', 'left', 'right'].includes(op.where) && place(targets, op.where, anchors)) {
        done.push(`put ${targets.map((t) => t.id).join(', ')} ${op.where === 'left' || op.where === 'right' ? `${op.where} of` : op.where} ${anchors.map((a) => a.id).join(', ')}`)
      }
    } else if (op.op === 'select') {
      const ids = (op.ids ?? []).filter((id) => node(id))
      // Adding to or taking from a selection starts from what the user has selected now.
      const current: string[] =
        selection ??
        selected.map((id) => byId(id)).map((e) => (e?.type === 'text' && e.containerId ? e.containerId : e?.id)).filter((id): id is string => Boolean(id && node(id)))
      const next: string[] = op.mode === 'add' ? [...new Set([...current, ...ids])] : op.mode === 'remove' ? current.filter((id) => !ids.includes(id)) : ids
      selection = next
      done.push(next.length ? `selected ${next.join(', ')}` : 'selected nothing')
    } else if (op.op === 'style') {
      const items = many(op)
      if (!items.length) continue
      const fill = colorOf(op.fill)
      const stroke = colorOf(op.stroke)
      for (const item of items) {
        if (fill === 'none') item.backgroundColor = 'transparent'
        else if (fill) {
          item.backgroundColor = fill.fill
          item.fillStyle = 'solid'
        }
        if (stroke && stroke !== 'none') item.strokeColor = stroke.stroke
        if (op.border && ['solid', 'dashed', 'dotted'].includes(op.border)) item.strokeStyle = op.border
        if (op.shape && SHAPE[op.shape]) {
          item.type = SHAPE[op.shape]
          item.roundness = item.type === 'rectangle' ? { type: 3 } : item.type === 'diamond' ? { type: 2 } : null
        }
        if (op.size === 'bigger' || op.size === 'smaller') {
          const k = op.size === 'bigger' ? 1.25 : 0.8
          // Never smaller than what is inside it.
          const kids = childrenOf(item.id)
          const minW = kids.length ? Math.max(...kids.map((c) => c.x + c.width)) + PAD - item.x : MIN_W * 0.6
          const minH = kids.length ? Math.max(...kids.map((c) => c.y + c.height)) + PAD - item.y : NODE_H * 0.6
          const width = Math.max(minW, Math.round(item.width * k))
          const height = Math.max(minH, Math.round(item.height * k))
          // Grow from the centre, except a container, which grows from its top left so its contents stay put.
          if (!kids.length) {
            item.x -= (width - item.width) / 2
            item.y -= (height - item.height) / 2
          }
          item.width = width
          item.height = height
          grow(parentOf(item))
        }
        touched.add(item.id)
      }
      done.push(`restyled ${items.map((i) => i.id).join(', ')}`)
    } else if (op.op === 'nudge') {
      const items = many(op)
      const step = op.amount === 'lot' ? 160 : op.amount === 'bit' ? 40 : 80
      const [dx, dy] = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] }[op.direction] ?? [0, 0]
      if (!items.length || (!dx && !dy)) continue
      for (const item of items) shift(item, dx, dy)
      grow(parentOf(items[0]))
      done.push(`moved ${items.map((i) => i.id).join(', ')} ${op.direction}`)
    } else if (op.op === 'arrange') {
      const items = many(op)
      if (arrange(items, op.as === 'column' ? 'column' : 'row')) done.push(`lined up ${items.length} in a ${op.as === 'column' ? 'column' : 'row'}`)
    } else if (op.op === 'remove') {
      const target = node(op.id)
      if (!target) continue
      const gone = new Set(subtree(target).map((n) => n.id))
      removed.push(...gone)
      for (const id of gone) {
        const el = byId(id)!
        el.isDeleted = true
        touch(el)
        const text = labelOf(id)
        if (text) {
          text.isDeleted = true
          touch(text)
        }
      }
      removeArrows((a) => !gone.has(a.startBinding?.elementId ?? '') && !gone.has(a.endBinding?.elementId ?? ''))
      done.push(`removed ${op.id}`)
    } else if (op.op === 'disconnect') {
      const ends = new Set([op.from, op.to])
      const before = els.filter((a) => live(a) && a.type === 'arrow').length
      removeArrows((a) => !(ends.has(a.startBinding?.elementId ?? '') && ends.has(a.endBinding?.elementId ?? '')))
      if (els.filter((a) => live(a) && a.type === 'arrow').length < before) done.push(`disconnected ${op.from} and ${op.to}`)
    }
  }

  // A new top-level component wired into something inside a container goes on the side
  // of that container facing it, level with it, so its arrow does not cross the others.
  for (const id of added) {
    const el = node(id)
    if (!el || parentOf(el) || childrenOf(el.id).length) continue
    const arrow = els.find((a) => live(a) && a.type === 'arrow' && (a.startBinding?.elementId === id || a.endBinding?.elementId === id))
    const other = node(arrow && (arrow.startBinding?.elementId === id ? arrow.endBinding?.elementId : arrow.startBinding?.elementId))
    if (!other) continue
    const host = topOf(other)
    if (host.id === el.id || host === other) continue
    const left = other.x + other.width / 2 < host.x + host.width / 2
    const gap = Math.max(TOP_GAP, labelWidth(labelOf(arrow!.id)?.text))
    const spot = {
      x: left ? host.x - gap - el.width : host.x + host.width + gap,
      y: other.y + other.height / 2 - el.height / 2,
      width: el.width,
      height: el.height
    }
    if (els.some((n) => isNode(n) && n.id !== el.id && !parentOf(n) && overlaps(spot, n))) continue
    el.x = spot.x
    el.y = spot.y
    touched.add(el.id)
  }

  // A parent set here comes with its group, as nesting.ts gives one. Without it, the nesting
  // pass would read the missing group as the user ungrouping the shape by hand and detach it.
  for (const el of els) {
    const parent = isNode(el) ? parentOf(el) : undefined
    const groups = (el.groupIds as string[] | undefined) ?? []
    if (parent && !groups.includes(`auto:${parent}`)) {
      el.groupIds = [...groups, `auto:${parent}`]
      touched.add(el.id)
    }
  }

  for (const id of touched) {
    const el = byId(id)
    if (el) touch(el)
  }

  // Re-measure labels and make bindings agree in both directions, then put each label and
  // arrow where its shapes now are.
  const restored = restoreElements(els as never, null, { refreshDimensions: true, repairBindings: true }) as unknown as El[]
  const find = (id: string): El | undefined => restored.find((e) => e.id === id && live(e))
  for (const el of restored) {
    if (!live(el)) continue
    if (el.type === 'arrow' && el.startBinding && el.endBinding) {
      const a = find(el.startBinding.elementId)
      const b = find(el.endBinding.elementId)
      if (a && b && (touched.has(a.id) || touched.has(b.id))) {
        if (el.elbowed) routeElbow(el, a, b, obstaclesFor(restored, a, b), restored)
        else routeArrow(el, a, b)
      }
    } else if (isNode(el) && touched.has(el.id)) {
      const text = restored.find((t) => live(t) && t.type === 'text' && t.containerId === el.id)
      const holds = restored.some((c) => isNode(c) && (c.customData?.parentId as string | undefined) === el.id)
      if (text) placeLabel(text, el, holds)
    }
  }
  for (const text of restored) {
    if (!live(text) || text.type !== 'text' || !text.containerId) continue
    const arrow = find(text.containerId)
    if (arrow?.type === 'arrow' && (touched.has(arrow.startBinding?.elementId ?? '') || touched.has(arrow.endBinding?.elementId ?? ''))) {
      const [px, py] = labelSpot(arrow.points as Point[])
      text.x = arrow.x + px - text.width / 2
      text.y = arrow.y + py - text.height / 2
      touch(text)
    }
  }

  return { elements: restored as unknown as ExcalidrawElement[], summary: done.join(', '), selection, added: newIds, removed }
}

/** A container's name sits at its top once it holds something, in the middle otherwise. */
function placeLabel(text: El, box: El, top: boolean): void {
  text.verticalAlign = top ? 'top' : 'middle'
  text.x = box.x + (box.width - text.width) / 2
  text.y = top ? box.y + LABEL_TOP : box.y + (box.height - text.height) / 2
  touch(text)
}

/** A straight arrow from the edge of one box to the edge of the other, along the line between their centres. */
function routeArrow(arrow: El, a: El, b: El): void {
  const ca = [a.x + a.width / 2, a.y + a.height / 2]
  const cb = [b.x + b.width / 2, b.y + b.height / 2]
  const vx = cb[0] - ca[0]
  const vy = cb[1] - ca[1]
  const edge = (box: El): number => {
    const tx = vx ? box.width / 2 / Math.abs(vx) : Infinity
    const ty = vy ? box.height / 2 / Math.abs(vy) : Infinity
    return Math.min(tx, ty)
  }
  const length = Math.hypot(vx, vy) || 1
  const gap = ARROW_GAP / length
  const ta = edge(a) + gap
  const tb = 1 - edge(b) - gap
  const start = [ca[0] + vx * ta, ca[1] + vy * ta]
  const end = [ca[0] + vx * tb, ca[1] + vy * tb]
  arrow.x = start[0]
  arrow.y = start[1]
  arrow.points = [
    [0, 0],
    [end[0] - start[0], end[1] - start[1]]
  ]
  arrow.width = Math.abs(end[0] - start[0])
  arrow.height = Math.abs(end[1] - start[1])
  touch(arrow)
}

// Right-angled arrows. Excalidraw re-routes an elbow arrow itself once the user drags one of its
// boxes, but it does not offer its router, so the first route is made here: out of the side
// facing the other box, across, and in, going over or under any box in the way.

type Point = [number, number]
type Side = 'left' | 'right' | 'top' | 'bottom'
type Rect = { x: number; y: number; width: number; height: number }
// How far a line keeps from a box it goes around.
const DETOUR = 18
const CLEAR = 16
// Where on its box each side's end is fixed, as Excalidraw's elbow arrows record it.
const FIXED: Record<Side, Point> = { left: [0, 0.5], right: [1, 0.5], top: [0.5, 0], bottom: [0.5, 1] }

function sides(a: El, b: El): [Side, Side] {
  if (b.x >= a.x + a.width + CLEAR) return ['right', 'left']
  if (a.x >= b.x + b.width + CLEAR) return ['left', 'right']
  if (b.y >= a.y + a.height) return ['bottom', 'top']
  return ['top', 'bottom']
}

function anchor(box: El, side: Side): Point {
  const [fx, fy] = FIXED[side]
  const out = side === 'left' || side === 'top' ? -ARROW_GAP : ARROW_GAP
  return side === 'left' || side === 'right' ? [box.x + box.width * fx + out, box.y + box.height * fy] : [box.x + box.width * fx, box.y + box.height * fy + out]
}

/** Every component a line between a and b must not cross: all but the two, what holds them, and what they hold. */
function obstaclesFor(all: El[], a: El, b: El): Rect[] {
  const parent = (el: El): El | undefined => all.find((p) => live(p) && p.id === (el.customData?.parentId as string | undefined))
  const skip = new Set([a.id, b.id])
  for (const end of [a, b]) for (let p = parent(end); p && !skip.has(p.id); p = parent(p)) skip.add(p.id)
  const within = (el: El, end: El): boolean => {
    for (let p = parent(el); p; p = parent(p)) if (p.id === end.id) return true
    return false
  }
  // Bands and package groups sit behind everything: lines cross them freely.
  return all.filter((n) => isNode(n) && !n.customData?.layoutShape && !skip.has(n.id) && !within(n, a) && !within(n, b))
}

function crosses(p: Point, q: Point, r: Rect): boolean {
  return Math.max(p[0], q[0]) > r.x + 1 && Math.min(p[0], q[0]) < r.x + r.width - 1 && Math.max(p[1], q[1]) > r.y + 1 && Math.min(p[1], q[1]) < r.y + r.height - 1
}
const blocked = (points: Point[], obstacles: Rect[]): Rect[] => obstacles.filter((r) => points.some((p, i) => i > 0 && crosses(points[i - 1], p, r)))
const length = (points: Point[]): number => points.reduce((sum, p, i) => (i ? sum + Math.abs(p[0] - points[i - 1][0]) + Math.abs(p[1] - points[i - 1][1]) : 0), 0)

/** The plain route if nothing is in the way, otherwise the shorter of going over or under. */
function orthogonal(s: Point, t: Point, horizontal: boolean, obstacles: Rect[]): Point[] {
  const plain: Point[] = horizontal
    ? [s, [(s[0] + t[0]) / 2, s[1]], [(s[0] + t[0]) / 2, t[1]], t]
    : [s, [s[0], (s[1] + t[1]) / 2], [t[0], (s[1] + t[1]) / 2], t]
  const hits = blocked(plain, obstacles)
  if (!hits.length) return plain
  const routes: Point[][] = []
  for (const way of [-1, 1]) {
    let around = hits
    for (let tries = 0; tries < 4; tries++) {
      let route: Point[]
      if (horizontal) {
        const dir = Math.sign(t[0] - s[0]) || 1
        const y = way < 0 ? Math.min(...around.map((r) => r.y)) - DETOUR : Math.max(...around.map((r) => r.y + r.height)) + DETOUR
        route = [s, [s[0] + dir * DETOUR, s[1]], [s[0] + dir * DETOUR, y], [t[0] - dir * DETOUR, y], [t[0] - dir * DETOUR, t[1]], t]
      } else {
        const dir = Math.sign(t[1] - s[1]) || 1
        const x = way < 0 ? Math.min(...around.map((r) => r.x)) - DETOUR : Math.max(...around.map((r) => r.x + r.width)) + DETOUR
        route = [s, [s[0], s[1] + dir * DETOUR], [x, s[1] + dir * DETOUR], [x, t[1] - dir * DETOUR], [t[0], t[1] - dir * DETOUR], t]
      }
      const more = blocked(route, obstacles)
      if (!more.length) {
        routes.push(route)
        break
      }
      around = [...new Set([...around, ...more])]
    }
  }
  return routes.length ? routes.sort((p, q) => length(p) - length(q))[0] : plain
}

/** Drop repeated points and points in the middle of a straight run. */
function simplify(points: Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0] - p[0]) < 0.5 && Math.abs(last[1] - p[1]) < 0.5) continue
    const before = out[out.length - 2]
    if (before && last && ((Math.abs(before[0] - last[0]) < 0.5 && Math.abs(last[0] - p[0]) < 0.5) || (Math.abs(before[1] - last[1]) < 0.5 && Math.abs(last[1] - p[1]) < 0.5))) out.pop()
    out.push(p)
  }
  return out
}

function routeElbow(arrow: El, a: El, b: El, obstacles: Rect[], everything: El[] = []): void {
  let [sa, sb] = sides(a, b)
  // A row (a method in a class box) is joined at its side, never through its box's header:
  // rows stacked one above the other are left and reached on the right.
  const row = (el: El): boolean => typeof el.customData?.parentId === 'string'
  if ((row(a) || row(b)) && (sa === 'top' || sa === 'bottom')) [sa, sb] = ['right', 'right']
  const s = anchor(a, sa)
  const t = anchor(b, sb)
  const plain = orthogonal(s, t, sa === 'left' || sa === 'right', obstacles)
  // The box a row sits in, which the route leaves before it turns.
  const holder = (el: El): Rect | undefined => {
    let box: El | undefined
    for (let p = el.customData?.parentId as string | undefined; p; p = box?.customData?.parentId as string | undefined) {
      const next = everything.find((e) => e.id === p && live(e))
      if (!next) break
      box = next
    }
    return box
  }
  const around = sa === sb || blocked(plain, obstacles).length ? route(s, sa, t, sb, obstacles, holder(a), holder(b)) : null
  const points = simplify(around ?? plain)
  const [x, y] = points[0]
  const relative = points.map(([px, py]) => [px - x, py - y] as Point)
  arrow.x = x
  arrow.y = y
  arrow.points = relative
  arrow.width = Math.max(...relative.map((p) => p[0])) - Math.min(...relative.map((p) => p[0]))
  arrow.height = Math.max(...relative.map((p) => p[1])) - Math.min(...relative.map((p) => p[1]))
  arrow.elbowed = true
  arrow.roundness = null
  arrow.fixedSegments = null
  arrow.startIsSpecial = false
  arrow.endIsSpecial = false
  arrow.startBinding = { elementId: a.id, focus: 0, gap: ARROW_GAP, fixedPoint: FIXED[sa] } as El['startBinding']
  arrow.endBinding = { elementId: b.id, focus: 0, gap: ARROW_GAP, fixedPoint: FIXED[sb] } as El['endBinding']
  touch(arrow)
}

/** Where an arrow's label goes: the middle of its longest stretch, relative to the arrow. */
function labelSpot(points: Point[]): Point {
  let best: Point = points[points.length - 1].map((v) => v / 2) as Point
  let longest = -1
  for (let i = 1; i < points.length; i++) {
    const l = Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1])
    if (l > longest) {
      longest = l
      best = [(points[i][0] + points[i - 1][0]) / 2, (points[i][1] + points[i - 1][1]) / 2]
    }
  }
  return best
}

export type ArrowStyle = 'elbow' | 'straight'

const joined = (els: El[]): { arrow: El; a: El; b: El }[] => {
  const byId = new Map(els.filter(live).map((el) => [el.id, el]))
  const out: { arrow: El; a: El; b: El }[] = []
  for (const arrow of els) {
    if (!live(arrow) || arrow.type !== 'arrow' || !arrow.startBinding || !arrow.endBinding) continue
    const a = byId.get(arrow.startBinding.elementId)
    const b = byId.get(arrow.endBinding.elementId)
    if (a && b && a.type !== 'arrow' && b.type !== 'arrow') out.push({ arrow, a, b })
  }
  return out
}

/** How the drawing's arrows between two shapes are drawn: all elbowed, all straight, mixed, or none. */
export function arrowStyleOf(all: readonly ExcalidrawElement[]): ArrowStyle | 'mixed' | null {
  const styles = new Set(joined(all as unknown as El[]).map(({ arrow }) => (arrow.elbowed ? 'elbow' : 'straight')))
  return styles.size === 0 ? null : styles.size === 1 ? ([...styles][0] as ArrowStyle) : 'mixed'
}

/**
 * Redraw every arrow that joins two shapes as an elbow (right angles, around boxes in the
 * way) or a straight line, keeping its bindings and moving its label with it.
 */
export function setArrowStyle(all: readonly ExcalidrawElement[], style: ArrowStyle): ExcalidrawElement[] {
  const els = all.map((el) => ({ ...el })) as unknown as El[]
  const changed = new Set<string>()
  for (const { arrow, a, b } of joined(els)) {
    if (style === 'elbow') routeElbow(arrow, a, b, obstaclesFor(els, a, b), els)
    else {
      arrow.elbowed = false
      arrow.fixedSegments = null
      arrow.roundness = null
      arrow.startBinding = { elementId: a.id, focus: 0, gap: ARROW_GAP } as El['startBinding']
      arrow.endBinding = { elementId: b.id, focus: 0, gap: ARROW_GAP } as El['endBinding']
      routeArrow(arrow, a, b)
    }
    changed.add(arrow.id)
  }
  for (const text of els) {
    if (!live(text) || text.type !== 'text' || !text.containerId || !changed.has(text.containerId)) continue
    const arrow = els.find((e) => e.id === text.containerId)!
    const [px, py] = labelSpot(arrow.points as Point[])
    text.x = arrow.x + px - text.width / 2
    text.y = arrow.y + py - text.height / 2
    touch(text)
  }
  return els as unknown as ExcalidrawElement[]
}

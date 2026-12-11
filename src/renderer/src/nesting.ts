import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

// Shapes drawn inside other shapes become their children. A child records its parent in
// `customData.parentId` and joins an automatic group with it, so moving a box moves what
// is in it. Groups nest: something inside a box inside a machine is in both groups.
// Children are always drawn above their parents.
//
// Automatic groups are named `auto:<parent id>`, so groups the user makes by hand are left
// alone. Ungrouping a child by hand (⌘⇧G) detaches it: it stays out of that parent,
// recorded in `customData.unnested`, until it is moved out of it.

const GROUP_PREFIX = 'auto:'
const group = (parentId: string): string => GROUP_PREFIX + parentId
// Shapes that can hold others, and shapes that can be held.
const CONTAINERS = new Set(['rectangle', 'ellipse', 'diamond'])
const NESTABLE = new Set(['rectangle', 'ellipse', 'diamond', 'text', 'image', 'freedraw'])
// Slack for a shape drawn edge to edge with its container.
const TOLERANCE = 1

type El = ExcalidrawElement
type Data = { parentId?: string; unnested?: string } & Record<string, unknown>

const data = (el: El): Data => (el.customData ?? {}) as Data
const live = (el: El): boolean => !el.isDeleted
const nestable = (el: El): boolean => live(el) && NESTABLE.has(el.type) && !(el.type === 'text' && el.containerId) && !el.frameId && !el.customData?.layoutShape
const area = (el: El): number => Math.abs(el.width * el.height)

function inside(child: El, parent: El): boolean {
  return (
    child.x >= parent.x - TOLERANCE &&
    child.y >= parent.y - TOLERANCE &&
    child.x + child.width <= parent.x + parent.width + TOLERANCE &&
    child.y + child.height <= parent.y + parent.height + TOLERANCE
  )
}

/** The smallest container that holds this shape, skipping one it was ungrouped from. */
function containerOf(el: El, containers: El[]): El | null {
  let best: El | null = null
  for (const c of containers) {
    if (c.id === el.id || c.id === data(el).unnested || area(c) <= area(el) || !inside(el, c)) continue
    if (!best || area(c) < area(best)) best = c
  }
  return best
}

function touch(el: El, patch: Partial<El>): El {
  return {
    ...el,
    ...patch,
    version: el.version + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now()
  } as El
}

/**
 * Recompute parents for the shapes that changed since `versions`, and the groups and order
 * that follow from them. Returns the new elements, or null when nothing needs to change.
 */
export function nest(elements: readonly El[], versions: ReadonlyMap<string, number>): El[] | null {
  const byId = new Map(elements.map((el) => [el.id, el]))
  const changed = new Set(elements.filter((el) => versions.get(el.id) !== el.version).map((el) => el.id))
  if (!changed.size) return null
  // Bands and package groups a layout draws sit behind shapes without holding them.
  const containers = elements.filter((el) => live(el) && CONTAINERS.has(el.type) && !el.frameId && !el.customData?.layoutShape)
  const parentOf = (el: El): string | undefined => {
    const id = data(el).parentId
    return id && byId.get(id) && live(byId.get(id)!) ? id : undefined
  }

  // Which shapes to look at: the ones that changed, and the ones a changed container now
  // holds or used to hold.
  const next = new Map<string, Data>()
  for (const el of elements) {
    if (!nestable(el)) continue
    const old = parentOf(el)
    let d = data(el)
    // Ungrouped by hand from its parent: stays out of it.
    if (changed.has(el.id) && old && !el.groupIds.includes(group(old)) && versions.has(el.id)) {
      d = { ...d, unnested: old, parentId: undefined }
    }
    // Moved out of a parent it was ungrouped from: free to join it again later.
    const unnested = d.unnested ? byId.get(d.unnested) : undefined
    if (d.unnested && (!unnested || !live(unnested) || !inside(el, unnested))) d = { ...d, unnested: undefined }
    const found = containerOf({ ...el, customData: d } as El, containers)?.id
    const relevant = changed.has(el.id) || (found && changed.has(found)) || (old && changed.has(old))
    const parentId = relevant ? found : d.parentId === undefined ? undefined : old
    if (parentId !== data(el).parentId || d.unnested !== data(el).unnested) next.set(el.id, { ...d, parentId })
  }

  // Never a cycle: a parent cannot sit inside its own child.
  const parent = (id: string): string | undefined => (next.has(id) ? next.get(id)!.parentId : parentOf(byId.get(id)!))
  for (const id of next.keys()) {
    const seen = new Set([id])
    for (let p = parent(id); p; p = parent(p)) {
      if (seen.has(p)) {
        next.set(id, { ...next.get(id)!, parentId: undefined })
        break
      }
      seen.add(p)
    }
  }

  // Groups follow from parents: an element's own group if it holds anything, then each ancestor's.
  const holds = new Set<string>()
  for (const el of elements) {
    if (!live(el)) continue
    const p = parent(el.id)
    if (p) holds.add(p)
  }
  const autoGroups = (el: El): string[] => {
    const ids = holds.has(el.id) ? [group(el.id)] : []
    const seen = new Set([el.id])
    for (let p = parent(el.id); p && !seen.has(p); p = parent(p)) {
      seen.add(p)
      ids.push(group(p))
    }
    return ids
  }

  let any = false
  const updated = elements.map((el) => {
    if (!live(el)) return el
    // A label shares its shape's groups, as Excalidraw expects.
    const owner = el.type === 'text' && el.containerId ? byId.get(el.containerId) : el
    const own = owner ? autoGroups(owner) : []
    const manual = el.groupIds.filter((g) => !g.startsWith(GROUP_PREFIX))
    const groupIds = [...own, ...manual]
    const sameGroups = groupIds.length === el.groupIds.length && groupIds.every((g, i) => g === el.groupIds[i])
    const d = next.get(el.id)
    if (sameGroups && !d) return el
    any = true
    const customData = d ? Object.fromEntries(Object.entries({ ...data(el), ...d }).filter(([, v]) => v !== undefined)) : el.customData
    return touch(el, { groupIds, customData } as Partial<El>)
  })

  const ordered = childrenOnTop(updated, parent)
  if (!any && ordered === updated) return null
  return ordered
}

/**
 * Children drawn above their parents. Keeps the existing order where it already holds, and
 * otherwise moves a child (with its label) to just after its parent.
 */
function childrenOnTop(elements: El[], parent: (id: string) => string | undefined): El[] {
  const index = new Map(elements.map((el, i) => [el.id, i]))
  const broken = elements.some((el) => {
    const p = live(el) ? parent(el.id) : undefined
    return p !== undefined && (index.get(p) ?? -1) > index.get(el.id)!
  })
  if (!broken) return elements

  // Everything that must come after something else: children after parents, labels after shapes.
  const after = (el: El): string | undefined => (el.type === 'text' && el.containerId ? el.containerId : live(el) ? parent(el.id) : undefined)
  const waiting = new Map<string, El[]>()
  const out: El[] = []
  const emitted = new Set<string>()
  const emit = (el: El): void => {
    out.push(el)
    emitted.add(el.id)
    for (const child of waiting.get(el.id) ?? []) emit(child)
    waiting.delete(el.id)
  }
  for (const el of elements) {
    const first = after(el)
    if (first && index.has(first) && !emitted.has(first)) waiting.set(first, [...(waiting.get(first) ?? []), el])
    else emit(el)
  }
  // Anything still waiting points at something missing; keep it rather than drop it.
  for (const rest of waiting.values()) for (const el of rest) if (!emitted.has(el.id)) emit(el)
  return out
}

/** The parent recorded on a shape, if it still exists. */
export function parentIdOf(el: El): string | undefined {
  return data(el).parentId
}

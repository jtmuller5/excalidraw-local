import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

// Shapes and arrows can say where the thing they stand for is defined, in
// `customData.data.source`: a file path with an optional :line, or a web address.
// ⌘/Ctrl+click opens it, and holding ⌘/Ctrl outlines everything that has one.

type El = ExcalidrawElement

/** Where an element's thing is defined, if it says. */
export const sourceOf = (el: El): string | undefined => {
  const source = (el.customData?.data as { source?: unknown } | undefined)?.source
  return typeof source === 'string' && source.trim() ? source.trim() : undefined
}

export const area = (el: El): number => Math.abs(el.width * el.height)

export const contains = (el: El, x: number, y: number): boolean =>
  x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height

/** The smallest linked shape that holds the point: a method row wins over its class. */
export function linkedAt(x: number, y: number, scene: readonly El[], skip?: string): El | null {
  let best: El | null = null
  for (const el of scene) {
    if (el.isDeleted || el.id === skip || el.type === 'arrow' || el.type === 'text' || !sourceOf(el) || !contains(el, x, y)) continue
    if (!best || area(el) < area(best)) best = el
  }
  return best
}

/**
 * A free-standing label laid over a box (a class name, say) has no link of its own; it
 * borrows the link of the smallest linked shape under its centre.
 */
export const linkedUnder = (label: El, scene: readonly El[]): El | null =>
  linkedAt(label.x + label.width / 2, label.y + label.height / 2, scene, label.id)

/** The element whose link a click on `el` should open: its label's shape, itself, or the shape under it. */
export function linkOwner(el: El, scene: readonly El[]): El | null {
  if (el.type === 'text' && el.containerId) {
    const container = scene.find((c) => c.id === el.containerId)
    if (container && sourceOf(container)) return container
  }
  if (sourceOf(el)) return el
  return el.type === 'text' ? linkedUnder(el, scene) : null
}

/** A URL that opens a source: a web address as it is, a file path in VS Code Insiders. */
export const sourceUrl = (source: string): string | null =>
  /^https?:\/\//.test(source) ? source : source.startsWith('/') ? `vscode-insiders://file${source}` : null

export function openSource(source: string | undefined): void {
  const url = source && sourceUrl(source)
  if (url) window.open(url)
}

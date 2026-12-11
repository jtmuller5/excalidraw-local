import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

/**
 * What a drawing shows can depend on three things, all stored on the elements as
 * `customData` so they travel with the file:
 *
 * - **Inputs**: `showWhen: { Scenario: "No EDI" }` draws an element only while the
 *   "Scenario" dropdown is set to "No EDI". The inputs and their options are whatever the
 *   elements mention; nothing else declares them.
 * - **Layers**: `layer: "Data types"` puts an element on a layer the user can switch off.
 * - **Zoom**: `minZoom: 1.2` draws an element only at 120% zoom or closer.
 *
 * Untagged elements are always drawn.
 */
export type Input = { name: string; options: string[] }
export type Selection = Record<string, string>
/** Everything that decides what is drawn right now. `zoom` null ignores minZoom. */
export type View = { selection: Selection; hiddenLayers: string[]; zoom: number | null }
type Elements = readonly ExcalidrawElement[]

const KEY = 'inputs:'
const LAYERS_KEY = 'layers:'
const TAGS = ['showWhen', 'layer', 'minZoom'] as const

const conditions = (el: ExcalidrawElement): [string, string[]][] =>
  Object.entries((el.customData?.showWhen ?? {}) as Record<string, string | string[]>).map(([name, value]) => [
    name,
    Array.isArray(value) ? value : [value]
  ])

/** A label follows its shape or arrow, so only the container needs tagging. */
export function tagLabels(elements: Elements): ExcalidrawElement[] {
  const byId = new Map(elements.map((el) => [el.id, el]))
  return elements.map((el) => {
    const container = 'containerId' in el && el.containerId ? byId.get(el.containerId) : undefined
    if (!container) return el
    const inherited = Object.fromEntries(TAGS.filter((tag) => container.customData?.[tag] !== undefined).map((tag) => [tag, container.customData![tag]]))
    const differs = TAGS.some((tag) => el.customData?.[tag] !== container.customData?.[tag])
    if (!differs) return el
    const customData: Record<string, unknown> = { ...el.customData }
    for (const tag of TAGS) delete customData[tag]
    return { ...el, customData: { ...customData, ...inherited } }
  })
}

export function layersOf(elements: Elements): string[] {
  const layers: string[] = []
  for (const el of elements) {
    const layer = el.customData?.layer
    if (typeof layer === 'string' && layer && !layers.includes(layer) && !el.isDeleted) layers.push(layer)
  }
  return layers
}

export function inputsOf(elements: Elements): Input[] {
  const inputs = new Map<string, string[]>()
  for (const el of elements) {
    for (const [name, values] of conditions(el)) {
      const options = inputs.get(name) ?? []
      for (const value of values) if (!options.includes(value)) options.push(value)
      inputs.set(name, options)
    }
  }
  return [...inputs].map(([name, options]) => ({ name, options }))
}

export function isShown(el: ExcalidrawElement, view: View): boolean {
  if (!conditions(el).every(([name, values]) => values.includes(view.selection[name]))) return false
  const layer = el.customData?.layer
  if (typeof layer === 'string' && view.hiddenLayers.includes(layer)) return false
  const minZoom = el.customData?.minZoom
  // A little slack, so an element set to appear "from here" is not lost to rounding.
  return !(typeof minZoom === 'number' && view.zoom !== null && view.zoom < minZoom - 0.001)
}

type Bound = { startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null; containerId?: string | null }

/**
 * Split a drawing into what the view shows and what it holds back. An arrow into a held-back
 * shape is held back with it (with its label): left on screen, Excalidraw would unbind it.
 */
export function split(elements: Elements, view: View): { shown: ExcalidrawElement[]; hidden: ExcalidrawElement[] } {
  const away = new Set(elements.filter((el) => !isShown(el, view)).map((el) => el.id))
  const ends = (el: ExcalidrawElement): string[] => {
    const b = el as ExcalidrawElement & Bound
    return [b.startBinding?.elementId, b.endBinding?.elementId].filter((id): id is string => !!id)
  }
  for (const el of elements) if (el.type === 'arrow' && ends(el).some((id) => away.has(id))) away.add(el.id)
  for (const el of elements) {
    const container = (el as ExcalidrawElement & Bound).containerId
    if (el.type === 'text' && container && away.has(container)) away.add(el.id)
  }
  const shown: ExcalidrawElement[] = []
  const hidden: ExcalidrawElement[] = []
  for (const el of elements) (away.has(el.id) ? hidden : shown).push(el)
  return { shown, hidden }
}

/** The layers switched off for a drawing. Layers are on unless switched off. */
export function loadHiddenLayers(path: string): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYERS_KEY + path) ?? '[]')
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

export function saveHiddenLayers(path: string, layers: string[]): void {
  localStorage.setItem(LAYERS_KEY + path, JSON.stringify(layers))
}

/**
 * Put held-back elements back among the visible ones for saving. Excalidraw orders
 * elements by their fractional `index`, so sorting on it restores the original stacking
 * and keeps the saved file identical however often the inputs are switched.
 */
export function merge(shown: Elements, hidden: Elements): ExcalidrawElement[] {
  if (!hidden.length) return [...shown]
  const ids = new Set(shown.map((el) => el.id))
  const all = [...shown, ...hidden.filter((el) => !ids.has(el.id))]
  const position = new Map(all.map((el, i) => [el.id, i]))
  return all.sort((a, b) => {
    if (a.index && b.index && a.index !== b.index) return a.index < b.index ? -1 : 1
    if (!a.index !== !b.index) return a.index ? -1 : 1
    return position.get(a.id)! - position.get(b.id)!
  })
}

/** The remembered choice for each input of a drawing, defaulting to its first option. */
export function loadSelection(path: string, inputs: Input[]): Selection {
  let saved: Selection = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY + path) ?? '{}')
  } catch {
    // Fall through to the defaults.
  }
  return Object.fromEntries(inputs.map(({ name, options }) => [name, options.includes(saved[name]) ? saved[name] : options[0]]))
}

export function saveSelection(path: string, selection: Selection): void {
  localStorage.setItem(KEY + path, JSON.stringify(selection))
}

export const isSelectionKey = (key: string | null, path: string): boolean => key === KEY + path || key === LAYERS_KEY + path

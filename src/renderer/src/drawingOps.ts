import { restoreElements, serializeAsJSON } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { mergeDrawings } from './merge'
import { flattenTrace } from './flatten'
import { setArrowStyle } from './live/graph'
import { isMerged } from '../../shared'
import type { Schema } from '../../schema'

// Building new drawings from open ones: merges and flattened traces. Pure modules make the
// elements; this measures their text, repairs bindings and draws the arrows as elbows.

type El = ExcalidrawElement

/** Measure text and repair bindings on elements made outside Excalidraw, with elbow arrows. */
export function finish(elements: readonly El[]): El[] {
  const restored = restoreElements(elements as never, null, { refreshDimensions: true, repairBindings: true }) as unknown as El[]
  return setArrowStyle(restored, 'elbow')
}

export const drawingJson = (elements: readonly El[]): string => serializeAsJSON(elements, {}, {}, 'local')

/** The drawings Merge would combine: every open .excalidraw tab that is not itself a merge. */
export const mergeable = (tabs: string[]): string[] => tabs.filter((p) => p.endsWith('.excalidraw') && !isMerged(p))

/** Merge drawings into a temporary one. Returns its path. */
export async function createMerge(paths: string[], nameOf: (path: string) => string): Promise<string> {
  const sources = await Promise.all(
    paths.map(async (path) => ({ name: nameOf(path), elements: (JSON.parse(await window.api.read(path)).elements ?? []) as El[] }))
  )
  const schema: Schema | null = (await window.api.getSchema(paths[0]))?.schema ?? null
  const elements = finish(mergeDrawings(sources, schema))
  // The title remembers where the sources are, so Save can put the merge beside them.
  const folder = paths[0].includes('/') ? paths[0].slice(0, paths[0].lastIndexOf('/')) : ''
  const titled = elements.map((el) => (el.id === 'merge-title' ? ({ ...el, customData: { ...el.customData, mergeFolder: folder } } as El) : el))
  return window.api.createMerged(`Merge of ${sources.map((s) => s.name).join(' + ')}`, drawingJson(titled))
}

/** The traced part of a drawing as its own temporary drawing, one row per step. Returns its path. */
export async function createFlattened(elements: readonly El[], path: string, name: string, schema: Schema | null): Promise<string> {
  const folder = isMerged(path) ? saveFolderOf(elements) : path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const flat = finish(flattenTrace(elements, schema, `Trace of ${name}`)).map((el) =>
    el.id === 'flatten-title' ? ({ ...el, customData: { ...el.customData, mergeFolder: folder } } as El) : el
  )
  return window.api.createMerged(`Trace of ${name}`, drawingJson(flat))
}

/** Where a temporary drawing is saved: beside the drawings it was made from. */
export const saveFolderOf = (elements: readonly El[]): string => {
  const folder = elements.find((el) => typeof el.customData?.mergeFolder === 'string')?.customData?.mergeFolder
  return typeof folder === 'string' ? folder : ''
}

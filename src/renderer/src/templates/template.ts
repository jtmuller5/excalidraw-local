import { restoreElements } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BasedOn, TemplateData, TemplateVersion } from '../../../shared'

// A template is a whole drawing. Publishing copies everything on it into the drawing's
// `template.versions`, so a version never changes after it is made.
//
// A diagram starts as a copy of a template version and records `basedOn: { template,
// version }`. Each copied element is tagged in `customData.fromTemplate` with the template
// element it copies. When the template publishes a newer version the diagram is out of
// date, and it moves only when the user says so.
//
// Changes are reported per part: a group, a frame with what is in it, or a shape on its
// own with its label. That is the unit the user draws, so it is the unit they decide about.

type Snapshot = Record<string, unknown>
export type FromTemplate = { template: string; version: number; source: string }
export type Part = { id: string; name: string; elements: Snapshot[] }
export type Change = { type: 'added' | 'removed' | 'changed'; part: string; text: string }

// Fields that change on every edit or are rebuilt when a copy is made, so re-saving a
// drawing is never a change.
const VOLATILE = new Set(['version', 'versionNonce', 'updated', 'seed', 'index', 'isDeleted', 'locked', 'link'])

const randomId = (): string => Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8)

export function snapshot(elements: readonly ExcalidrawElement[]): Snapshot[] {
  return elements
    .filter((el) => !el.isDeleted)
    .map((el) => {
      const copy: Snapshot = {}
      for (const [k, v] of Object.entries(el)) if (!VOLATILE.has(k)) copy[k] = v
      return copy
    })
}

/** The parts of a snapshot: groups, frames with their contents, and shapes with their labels. */
export function partsOf(elements: Snapshot[]): Part[] {
  const byId = new Map(elements.map((el) => [String(el.id), el]))
  const keyOf = (el: Snapshot): string => {
    const groups = (el.groupIds as string[] | undefined) ?? []
    if (groups.length) return 'g:' + groups[groups.length - 1]
    const container = el.containerId ? byId.get(String(el.containerId)) : undefined
    if (container) return keyOf(container)
    if (el.frameId && byId.has(String(el.frameId))) return String(el.frameId)
    return String(el.id)
  }
  const parts = new Map<string, Snapshot[]>()
  for (const el of elements) parts.set(keyOf(el), [...(parts.get(keyOf(el)) ?? []), el])
  return [...parts].map(([id, els]) => ({ id, name: nameOf(id, els), elements: els }))
}

function nameOf(id: string, els: Snapshot[]): string {
  const frame = els.find((e) => e.id === id && (e.type === 'frame' || e.type === 'magicframe'))
  const text = els.find((e) => e.type === 'text')?.text
  const name = String((frame?.name as string | undefined) || text || els[0]?.type || 'part').replace(/\s+/g, ' ').trim()
  return name.length > 40 ? name.slice(0, 39) + '…' : name
}

/** What a part looks like and where it sits, without anything Excalidraw recomputes. */
function look(part: Part): string {
  const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v) : Array.isArray(v) ? v.map(round) : v)
  const fields = ['type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'roundness', 'text', 'fontSize', 'fontFamily', 'textAlign', 'points', 'name']
  return JSON.stringify(
    part.elements
      .map((el) => JSON.stringify(Object.fromEntries(fields.filter((k) => k in el).map((k) => [k, round(el[k])]))))
      .sort()
  )
}

/** What changed between two versions, part by part. */
export function diffVersions(before: Snapshot[], after: Snapshot[]): Change[] {
  const a = partsOf(before)
  const b = partsOf(after)
  const out: Change[] = []
  for (const p of b) {
    const was = a.find((x) => x.id === p.id)
    if (!was) out.push({ type: 'added', part: p.id, text: `Added "${p.name}"` })
    else if (look(was) !== look(p)) out.push({ type: 'changed', part: p.id, text: was.name === p.name ? `Changed "${p.name}"` : `"${was.name}" became "${p.name}"` })
  }
  for (const p of a) if (!b.some((x) => x.id === p.id)) out.push({ type: 'removed', part: p.id, text: `Removed "${p.name}"` })
  return out
}

export const latest = (t: TemplateData): TemplateVersion | undefined => t.versions[t.versions.length - 1]
export const versionOf = (t: TemplateData, n: number): TemplateVersion | undefined => t.versions.find((v) => v.version === n)
/** Versions made before templates were whole drawings have no elements. */
export const elementsOf = (v: TemplateVersion | undefined): Snapshot[] => (Array.isArray(v?.elements) ? v.elements : [])

export const newTemplate = (): TemplateData => ({ id: 'tp-' + randomId().slice(0, 8), versions: [] })

export function publish(t: TemplateData, elements: readonly ExcalidrawElement[], note: string): TemplateData {
  const version = (latest(t)?.version ?? 0) + 1
  return { ...t, versions: [...t.versions, { version, date: new Date().toISOString().slice(0, 10), note, elements: snapshot(elements) }] }
}

export const fromTemplate = (el: ExcalidrawElement): FromTemplate | undefined => el.customData?.fromTemplate as FromTemplate | undefined

/**
 * Copies of template elements, moved by `shift`, with fresh ids and everything that pointed
 * at an old id repointed. `texts` keeps what was typed into a copy being redrawn, keyed by
 * the template element.
 */
export function copy(elements: Snapshot[], template: string, version: number, shift = { x: 0, y: 0 }, texts: Map<string, string> = new Map()): Snapshot[] {
  const ids = new Map(elements.map((el) => [String(el.id), randomId()]))
  const groups = new Map<string, string>()
  const group = (g: string): string => groups.get(g) ?? (groups.set(g, randomId()), groups.get(g)!)
  const remap = (id: unknown): unknown => (typeof id === 'string' ? (ids.get(id) ?? id) : id)
  return elements.map((el) => {
    const source = String(el.id)
    const out: Snapshot = JSON.parse(JSON.stringify(el))
    out.id = ids.get(source)
    out.x = Number(el.x) + shift.x
    out.y = Number(el.y) + shift.y
    out.groupIds = ((el.groupIds as string[] | undefined) ?? []).map(group)
    out.frameId = el.frameId && ids.has(String(el.frameId)) ? ids.get(String(el.frameId)) : null
    if (el.containerId) out.containerId = remap(el.containerId)
    if (Array.isArray(el.boundElements)) out.boundElements = (el.boundElements as { id: string; type: string }[]).filter((b) => ids.has(b.id)).map((b) => ({ ...b, id: remap(b.id) }))
    for (const end of ['startBinding', 'endBinding']) {
      const binding = el[end] as { elementId: string } | null | undefined
      if (binding) out[end] = ids.has(binding.elementId) ? { ...binding, elementId: remap(binding.elementId) } : null
    }
    const kept = texts.get(source)
    if (kept !== undefined && el.type === 'text') {
      out.text = kept
      out.originalText = kept
    }
    out.customData = { ...((el.customData as object) ?? {}), fromTemplate: { template, version, source } satisfies FromTemplate }
    return out
  })
}

/** Add copied elements to a drawing, letting Excalidraw fill in what a new element needs. */
export function withCopies(existing: readonly ExcalidrawElement[], copies: Snapshot[]): ExcalidrawElement[] {
  return restoreElements([...existing, ...copies] as never, null, { refreshDimensions: true, repairBindings: true })
}

/** A new diagram: a copy of a template version, and the template's images it uses. */
export function newDiagram(basedOn: BasedOn, elements: Snapshot[], files: Record<string, unknown>): string {
  const copies = withCopies([], copy(elements, basedOn.template, basedOn.version))
  const used = new Set(copies.flatMap((el) => ('fileId' in el && el.fileId ? [el.fileId] : [])))
  const kept = Object.fromEntries(Object.entries(files ?? {}).filter(([id]) => used.has(id as never)))
  return JSON.stringify({ type: 'excalidraw', version: 2, source: 'excalidraw-local', elements: copies, appState: {}, files: kept, basedOn }, null, 2)
}

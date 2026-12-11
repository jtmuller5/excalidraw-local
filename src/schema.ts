// Folder schemas: the kinds of thing a folder's drawings show. A folder's `.schema.json` lists
// its types in order, and applies to every drawing in it and below it, until a deeper
// folder has a schema of its own. An element is tagged with a type in
// `customData.schemaType` (the type's id) and, optionally, the thing's name in
// `customData.schemaName` (a class name, a flag), which the type search finds.

export const SCHEMA_FILE = '.schema.json'

export type SchemaType = {
  id: string
  name: string
  /** A colour for the type's band in merged and laid-out drawings, and its chip. */
  color?: string
  /** Drawn in a band to the right of the rest: outside services and the like. */
  side?: boolean
}
export type Schema = { types: SchemaType[] }
/** A schema and the folder it lives in ('' is the drawings folder itself). */
export type FolderSchema = { folder: string; schema: Schema }

/** A type id from its name: lowercase words joined by hyphens. */
export const slug = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'type'

/** Read a schema file's contents, keeping only well-formed types with distinct ids. */
export function parseSchema(raw: unknown): Schema {
  let data = raw
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw)
    } catch {
      return { types: [] }
    }
  }
  const list = Array.isArray((data as { types?: unknown })?.types) ? (data as { types: unknown[] }).types : []
  const seen = new Set<string>()
  const types: SchemaType[] = []
  for (const t of list) {
    if (!t || typeof t !== 'object') continue
    const { id, name, color, side } = t as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim()) continue
    const key = typeof id === 'string' && id.trim() ? id.trim() : slug(name)
    if (seen.has(key)) continue
    seen.add(key)
    types.push({
      id: key,
      name: name.trim(),
      ...(typeof color === 'string' && color ? { color } : {}),
      ...(side === true ? { side: true } : {})
    })
  }
  return { types }
}

export const serializeSchema = (schema: Schema): string => JSON.stringify(parseSchema(schema), null, 2) + '\n'

/** The folders a schema lookup tries for a path, nearest first, ending with the root (''). */
export function schemaFolders(path: string, isFolder: boolean): string[] {
  const parts = path.split('/').filter(Boolean)
  if (!isFolder) parts.pop()
  const out: string[] = []
  for (let i = parts.length; i >= 0; i--) out.push(parts.slice(0, i).join('/'))
  return out
}

/** A pale fill for a type's band: the colour mixed with white. */
export function tint(color: string | undefined, amount = 0.85): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? '')
  if (!m) return '#f8f9fa'
  const n = parseInt(m[1], 16)
  const mix = (c: number): number => Math.round(c + (255 - c) * amount)
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((c) => mix(c).toString(16).padStart(2, '0')).join('')
}

/** What an element says about itself: its schema type id and name. */
export const typeOf = (el: { customData?: Record<string, unknown> | null }): string | undefined =>
  typeof el.customData?.schemaType === 'string' ? el.customData.schemaType : undefined
export const nameOfThing = (el: { customData?: Record<string, unknown> | null }): string | undefined =>
  typeof el.customData?.schemaName === 'string' ? el.customData.schemaName : undefined

import { ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import { parseSchema, SCHEMA_FILE, schemaFolders, serializeSchema } from '../schema'
import type { FolderSchema, Schema } from '../schema'
import type { SearchHit, SearchQuery } from '../shared'

// Folder schemas on disk, and the search over the tags they give drawings. Shared by the
// app (through IPC) and the MCP server, which calls these directly.

/** The schema that applies to a drawing or folder: the nearest `.schema.json` at or above it. */
export async function schemaFor(root: string, path: string, isFolder = false): Promise<FolderSchema | null> {
  for (const folder of schemaFolders(path, isFolder)) {
    try {
      const raw = await fs.readFile(join(root, folder, SCHEMA_FILE), 'utf8')
      return { folder, schema: parseSchema(raw) }
    } catch {
      // No schema here; try the folder above.
    }
  }
  return null
}

/** Write a folder's own schema, or with null remove it. */
export async function writeSchema(root: string, folder: string, schema: Schema | null): Promise<void> {
  const file = join(root, folder, SCHEMA_FILE)
  if (schema) await fs.writeFile(file, serializeSchema(schema))
  else await fs.rm(file, { force: true })
}

/** Every folder that has a schema of its own. */
export async function schemaFoldersIn(root: string, folder = ''): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const entries = await fs.readdir(join(root, rel), { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.name === SCHEMA_FILE) out.push(rel)
      else if (e.isDirectory() && !e.name.startsWith('.')) await walk(rel ? `${rel}/${e.name}` : e.name)
    }
  }
  await walk(folder)
  return out.sort()
}

/** Every drawing under a folder, as paths relative to the root. */
export async function drawingsIn(root: string, folder = ''): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    const entries = await fs.readdir(join(root, rel), { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const path = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) await walk(path)
      else if (e.name.endsWith('.excalidraw')) out.push(path)
    }
  }
  await walk(folder)
  return out.sort()
}

type Tagged = { id: string; type?: string; name?: string; isDeleted?: boolean; customData?: Record<string, unknown> }

/** The tagged elements of one drawing. */
export async function taggedIn(root: string, path: string): Promise<{ id: string; type: string; name?: string }[]> {
  try {
    const data = JSON.parse(await fs.readFile(join(root, path), 'utf8')) as { elements?: Tagged[] }
    return (data.elements ?? [])
      .filter((el) => !el.isDeleted && typeof el.customData?.schemaType === 'string')
      .map((el) => ({
        id: el.id,
        type: el.customData!.schemaType as string,
        ...(typeof el.customData?.schemaName === 'string' ? { name: el.customData.schemaName as string } : {})
      }))
  } catch {
    return []
  }
}

/**
 * Drawings holding tagged things that match: by type, by name (a case-insensitive part of
 * it, or the whole name with `exact`), or both. Most matches first.
 */
export async function searchDrawings(root: string, query: SearchQuery): Promise<SearchHit[]> {
  const text = query.text?.trim().toLowerCase() ?? ''
  if (!text && !query.type) return []
  const hits: SearchHit[] = []
  for (const path of await drawingsIn(root, query.folder ?? '')) {
    const matches = (await taggedIn(root, path)).filter((t) => {
      if (query.type && t.type !== query.type) return false
      if (!text) return true
      const name = t.name?.toLowerCase() ?? ''
      return query.exact ? name === text : name.includes(text)
    })
    if (matches.length) hits.push({ path, matches })
  }
  return hits.sort((a, b) => b.matches.length - a.matches.length || a.path.localeCompare(b.path))
}

/** Files shared by the matching things across drawings, ranked: the code most flows go through. */
export function rank(hits: SearchHit[]): { name: string; type: string; drawings: number }[] {
  const count = new Map<string, { name: string; type: string; drawings: Set<string> }>()
  for (const hit of hits)
    for (const m of hit.matches) {
      if (!m.name) continue
      const key = `${m.type}\u0000${m.name}`
      const entry = count.get(key) ?? { name: m.name, type: m.type, drawings: new Set() }
      entry.drawings.add(hit.path)
      count.set(key, entry)
    }
  return [...count.values()].map((e) => ({ name: e.name, type: e.type, drawings: e.drawings.size })).sort((a, b) => b.drawings - a.drawings || a.name.localeCompare(b.name))
}

export function registerSchemaIpc(root: string, check: (rel: string) => void): void {
  ipcMain.handle('getSchema', (_e, path: string, isFolder?: boolean) => {
    check(path)
    return schemaFor(root, path, isFolder)
  })
  ipcMain.handle('setSchema', (_e, folder: string, schema: Schema | null) => {
    check(folder)
    return writeSchema(root, folder, schema)
  })
  ipcMain.handle('listSchemas', async () => Promise.all((await schemaFoldersIn(root)).map(async (folder) => (await schemaFor(root, folder, true))!)))
  ipcMain.handle('searchDrawings', (_e, query: SearchQuery) => {
    if (query.folder) check(query.folder)
    return searchDrawings(root, query)
  })
}

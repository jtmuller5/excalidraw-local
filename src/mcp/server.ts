// The app's drawings for agents: an MCP server over stdio. It reads and writes the drawings
// folder directly, so it works whether or not the app is running; `open_drawing` hands a
// drawing to the app through its `excalidraw-local://` link.
//
// Register it with:  claude mcp add -s user excalidraw-local -- node <repo>/out/mcp/server.mjs
// Set EXCALIDRAW_ROOT to use a drawings folder other than ~/Excalidraw.

import { execFile } from 'child_process'
import { promises as fs } from 'fs'
import { homedir } from 'os'
import { join, resolve, sep } from 'path'
import { createInterface } from 'readline'
import { drawingLink } from '../link'
import { parseSchema } from '../schema'
import { drawingsIn, rank, schemaFoldersIn, schemaFor, searchDrawings, writeSchema } from '../main/schemas'

const ROOT = resolve(process.env.EXCALIDRAW_ROOT || join(homedir(), 'Excalidraw'))
const VERSION = '1.0.0'

/** A path from a caller, refused if it leaves the drawings folder. */
function inside(path = ''): string {
  const clean = path.replace(/^\/+/, '')
  const abs = resolve(ROOT, clean)
  if (abs !== ROOT && !abs.startsWith(ROOT + sep)) throw new Error(`Outside the drawings folder: ${path}`)
  return clean
}

type El = {
  id: string
  type: string
  isDeleted?: boolean
  text?: string
  containerId?: string | null
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
  customData?: Record<string, unknown>
}

/** A drawing as text: its tagged things by type (with names and code links), and what calls what. */
async function describe(path: string): Promise<string> {
  const data = JSON.parse(await fs.readFile(join(ROOT, inside(path)), 'utf8')) as { elements?: El[] }
  const els = (data.elements ?? []).filter((e) => !e.isDeleted)
  const byId = new Map(els.map((e) => [e.id, e]))
  const label = (e: El): string => {
    const named = e.customData?.schemaName
    if (typeof named === 'string') return named
    const text = els.find((t) => t.type === 'text' && t.containerId === e.id)?.text
    return text?.trim() || e.id
  }
  const schema = await schemaFor(ROOT, inside(path))
  const typeName = (id: string): string => schema?.schema.types.find((t) => t.id === id)?.name ?? id
  const lines: string[] = [`Drawing: ${path}`]
  if (schema) lines.push(`Schema: from ${schema.folder || 'the drawings folder'} (${schema.schema.types.map((t) => t.name).join(', ')})`)
  const groups = new Map<string, string[]>()
  for (const e of els) {
    const type = e.customData?.schemaType
    if (typeof type !== 'string') continue
    const source = (e.customData?.data as { source?: string } | undefined)?.source
    const parent = typeof e.customData?.parentId === 'string' ? byId.get(e.customData.parentId) : undefined
    const line = `- ${label(e)}${parent ? ` (in ${label(parent)})` : ''}${source ? ` at ${source}` : ''}`
    groups.set(type, [...(groups.get(type) ?? []), line])
  }
  for (const [type, list] of groups) lines.push('', `${typeName(type)}:`, ...list)
  const arrows = els.filter((e) => e.type === 'arrow' && e.startBinding && e.endBinding)
  if (arrows.length) {
    lines.push('', 'Arrows:')
    for (const a of arrows) {
      const from = byId.get(a.startBinding!.elementId)
      const to = byId.get(a.endBinding!.elementId)
      if (from && to) lines.push(`- ${label(from)} -> ${label(to)}`)
    }
  }
  const free = els.filter((e) => e.type === 'text' && !e.containerId && !e.customData?.layoutShape).map((e) => e.text?.trim()).filter(Boolean)
  if (free.length) lines.push('', 'Text:', ...free.map((t) => `- ${t}`))
  return lines.join('\n')
}

async function folders(): Promise<string[]> {
  const out: string[] = []
  const walk = async (rel: string): Promise<void> => {
    for (const e of await fs.readdir(join(ROOT, rel), { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      const path = rel ? `${rel}/${e.name}` : e.name
      out.push(path)
      await walk(path)
    }
  }
  await walk('')
  return out
}

function openLink(path: string): Promise<void> {
  const link = drawingLink(inside(path))
  const [cmd, args] = process.platform === 'darwin' ? ['open', [link]] : ['xdg-open', [link]]
  return new Promise((ok, fail) => execFile(cmd, args, (e) => (e ? fail(e) : ok())))
}

type Tool = { name: string; description: string; inputSchema: Record<string, unknown>; run(args: Record<string, unknown>): Promise<unknown> }
const str = (description: string) => ({ type: 'string', description })
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })

const TOOLS: Tool[] = [
  {
    name: 'list_folders',
    description: 'Every folder in the drawings folder, and which have a schema of their own.',
    inputSchema: obj({}),
    run: async () => {
      const withSchema = new Set(await schemaFoldersIn(ROOT))
      return (await folders()).map((f) => (withSchema.has(f) ? `${f} (schema)` : f)).join('\n') || '(no folders)'
    }
  },
  {
    name: 'get_schema',
    description: 'The schema that applies to a folder or drawing: its types in band order, and the folder it is defined in.',
    inputSchema: obj({ path: str('A folder or drawing path relative to the drawings folder; empty for the top') }),
    run: async ({ path }) => {
      const p = inside(path as string)
      return (await schemaFor(ROOT, p, !p.endsWith('.excalidraw'))) ?? 'No schema applies here.'
    }
  },
  {
    name: 'set_schema',
    description:
      'Set a folder\'s own schema. Types are listed in band order; each has a name, an optional id (from the name if left out), colour ("#1971c2") and side (true for things drawn to the right, such as outside services). Elements are tagged with customData.schemaType (the type id) and customData.schemaName.',
    inputSchema: obj(
      {
        folder: str('The folder, relative to the drawings folder; empty for the top'),
        types: { type: 'array', items: obj({ id: str('Type id'), name: str('Type name'), color: str('Band colour'), side: { type: 'boolean' } }, ['name']) }
      },
      ['folder', 'types']
    ),
    run: async ({ folder, types }) => {
      const schema = parseSchema({ types })
      await writeSchema(ROOT, inside(folder as string), schema)
      return schema
    }
  },
  {
    name: 'remove_schema',
    description: "Remove a folder's own schema. Drawings in it then use the nearest schema above.",
    inputSchema: obj({ folder: str('The folder') }, ['folder']),
    run: async ({ folder }) => {
      await writeSchema(ROOT, inside(folder as string), null)
      return 'Removed.'
    }
  },
  {
    name: 'create_folder',
    description: 'Create a folder (and any missing parents) in the drawings folder.',
    inputSchema: obj({ folder: str('The folder to create') }, ['folder']),
    run: async ({ folder }) => {
      await fs.mkdir(join(ROOT, inside(folder as string)), { recursive: true })
      return 'Created.'
    }
  },
  {
    name: 'search_drawings',
    description:
      'Find drawings holding tagged things, by name (part of it, or the whole with exact), by type id, or both. With rank, also lists the things that appear in the most matching drawings: the code most flows go through.',
    inputSchema: obj({
      name: str('Part of a thing\'s name, such as a class name'),
      type: str('A schema type id'),
      exact: { type: 'boolean', description: 'Match the whole name' },
      folder: str('Only drawings under this folder'),
      rank: { type: 'boolean', description: 'Also rank the things shared across the matches' }
    }),
    run: async ({ name, type, exact, folder, rank: ranked }) => {
      const hits = await searchDrawings(ROOT, { text: name as string, type: type as string, exact: !!exact, folder: folder ? inside(folder as string) : undefined })
      if (!hits.length) return 'Nothing matches.'
      const lines = hits.map((h) => `${h.path} (${h.matches.length}): ${h.matches.map((m) => `${m.type}:${m.name ?? m.id}`).join(', ')}\n  ${drawingLink(h.path)}`)
      if (ranked) lines.push('', 'Shared across the matches:', ...rank(hits).slice(0, 30).map((r) => `- ${r.name} (${r.type}) in ${r.drawings}`))
      return lines.join('\n')
    }
  },
  {
    name: 'list_drawings',
    description: 'Every drawing under a folder, with its link.',
    inputSchema: obj({ folder: str('The folder; empty for all') }),
    run: async ({ folder }) => (await drawingsIn(ROOT, inside(folder as string))).map((p) => `${p}  ${drawingLink(p)}`).join('\n') || '(none)'
  },
  {
    name: 'describe_drawing',
    description: 'A drawing as text: its tagged things by type with names and code locations, its arrows, and its free text.',
    inputSchema: obj({ path: str('The drawing, relative to the drawings folder') }, ['path']),
    run: async ({ path }) => describe(path as string)
  },
  {
    name: 'open_drawing',
    description: 'Open a drawing in the Excalidraw Local app on this machine.',
    inputSchema: obj({ path: str('The drawing, relative to the drawings folder') }, ['path']),
    run: async ({ path }) => {
      await openLink(path as string)
      return `Opened ${drawingLink(inside(path as string))}`
    }
  }
]

type Request = { jsonrpc: '2.0'; id?: number | string; method: string; params?: Record<string, unknown> }

async function handle(req: Request): Promise<unknown> {
  switch (req.method) {
    case 'initialize':
      return {
        protocolVersion: (req.params?.protocolVersion as string) ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'excalidraw-local', version: VERSION }
      }
    case 'tools/list':
      return { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === req.params?.name)
      if (!tool) throw Object.assign(new Error(`Unknown tool: ${req.params?.name}`), { code: -32602 })
      try {
        const result = await tool.run((req.params?.arguments as Record<string, unknown>) ?? {})
        return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 2) }] }
      } catch (e) {
        return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true }
      }
    }
    case 'ping':
      return {}
    default:
      throw Object.assign(new Error(`Method not found: ${req.method}`), { code: -32601 })
  }
}

const send = (message: unknown): void => void process.stdout.write(JSON.stringify(message) + '\n')

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return
  let req: Request
  try {
    req = JSON.parse(line)
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
  }
  // Notifications (no id) get no answer.
  if (req.id === undefined) return
  try {
    send({ jsonrpc: '2.0', id: req.id, result: await handle(req) })
  } catch (e) {
    const err = e as Error & { code?: number }
    send({ jsonrpc: '2.0', id: req.id, error: { code: err.code ?? -32603, message: err.message } })
  }
})

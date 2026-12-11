import { app, dialog, ipcMain, shell } from 'electron'
import { execFile } from 'child_process'
import { existsSync, promises as fs } from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'
import type { Kind, SkillInfo } from '../shared'
import { speaker } from './services'

// The app edits the "kinds" of one Claude skill: by default the user's `diagram` skill, which
// tells agents how to illustrate things for this app. Each kind is a folder
// kinds/<slug>/ whose README.md starts with a `when:` line, and the skill's SKILL.md
// carries a routing table generated from those lines.
const DEFAULT_SKILL_DIR = join(homedir(), '.claude', 'skills', 'diagram')
const SETTINGS_FILE = (): string => join(app.getPath('userData'), 'settings.json')
const SLUG = /^[a-z0-9][a-z0-9-]*$/
const TEXT_FILE = /\.(md|txt|json|sh|mmd|html|ya?ml)$/
const TABLE_START = '<!-- kinds:start (generated from the `when:` line of each kinds/*/README.md; edit those, not this table) -->'
const TABLE_END = '<!-- kinds:end -->'
const FALLBACK_ROW = '| Anything else | No house style yet. Follow "No kind matches" below. |'
const DOMAINS_START = '<!-- domains:start (generated from the front matter of each domains/*/README.md; edit those, not this table) -->'
const DOMAINS_END = '<!-- domains:end -->'

// Kinds say how a kind of diagram looks; domains say how one of the user's systems is drawn.
// Both are folders of markdown in the skill, edited the same way.
type Collection = 'kinds' | 'domains'
const collectionOf = (value: unknown): Collection => (value === 'domains' ? 'domains' : 'kinds')
const SYNC_TIMEOUT_MS = 60_000

export async function skillDir(): Promise<string> {
  try {
    return JSON.parse(await fs.readFile(SETTINGS_FILE(), 'utf8')).skillDir || DEFAULT_SKILL_DIR
  } catch {
    return DEFAULT_SKILL_DIR
  }
}

async function kindDir(slug: string, collection: Collection = 'kinds'): Promise<string> {
  if (!SLUG.test(slug)) throw new Error(`"${slug}" is not a valid ${collection === 'domains' ? 'domain' : 'kind'} name`)
  return join(await skillDir(), collection, slug)
}

async function kindFile(slug: string, file: string, collection: Collection = 'kinds'): Promise<string> {
  if (file.includes('/') || file.includes('\\') || file.startsWith('.')) throw new Error(`Bad file name: ${file}`)
  return join(await kindDir(slug, collection), file)
}

/** Split a README into its front matter (`when:`, and `projects:` for a domain) and the instructions below it. */
function parseReadme(text: string): { when: string; projects: string; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n*/.exec(text)
  if (!match) return { when: '', projects: '', body: text }
  const when = /^when:[ \t]*(.*)$/m.exec(match[1])?.[1].trim() ?? ''
  const projects = /^projects:[ \t]*(.*)$/m.exec(match[1])?.[1].trim() ?? ''
  return { when, projects, body: text.slice(match[0].length) }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const formatReadme = (when: string, body: string, projects?: string): string =>
  `---\nwhen: ${oneLine(when)}\n${projects === undefined ? '' : `projects: ${oneLine(projects)}\n`}---\n\n${body.trimStart()}`

async function listKinds(dir: string, collection: Collection = 'kinds'): Promise<Kind[]> {
  const entries = await fs.readdir(join(dir, collection), { withFileTypes: true }).catch(() => [])
  const kinds: Kind[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !SLUG.test(entry.name)) continue
    const folder = join(dir, collection, entry.name)
    const readme = await fs.readFile(join(folder, 'README.md'), 'utf8').catch(() => '')
    const files = (await fs.readdir(folder)).filter((name) => TEXT_FILE.test(name) && name !== 'README.md').sort()
    const { when, projects } = parseReadme(readme)
    kinds.push({ slug: entry.name, when, projects: projects.split(',').map((p) => p.trim()).filter(Boolean), files: ['README.md', ...files] })
  }
  return kinds.sort((a, b) => a.slug.localeCompare(b.slug))
}

/** Rewrite the routing table in SKILL.md so it lists exactly the kinds on disk. */
async function writeRouter(dir: string): Promise<void> {
  const file = join(dir, 'SKILL.md')
  const text = await fs.readFile(file, 'utf8')
  const rows = (await listKinds(dir)).map(
    (kind) => `| ${(kind.when || kind.slug).replace(/\|/g, '\\|')} | \`kinds/${kind.slug}/README.md\` |`
  )
  // The header names the person the skill works for (Settings → Services), as the skill reads it.
  const who = await speaker()
  const table = [TABLE_START, `| ${who.charAt(0).toUpperCase() + who.slice(1)} wants | Read |`, '|---|---|', ...rows, FALLBACK_ROW, TABLE_END].join('\n')

  const start = text.indexOf('<!-- kinds:start')
  const end = text.indexOf(TABLE_END)
  let next: string
  if (start !== -1 && end > start) {
    next = text.slice(0, start) + table + text.slice(end + TABLE_END.length)
  } else {
    // First run on a hand-written skill: take over its existing table.
    const existing = /^\| [^|]+ wants \| Read \|\n(?:\|.*\n?)*/m.exec(text)
    if (!existing) throw new Error('SKILL.md has no kinds table to update')
    next = text.slice(0, existing.index) + table + '\n' + text.slice(existing.index + existing[0].length)
  }
  // The domains table, between its markers, when the skill has one.
  const domainRows = (await listKinds(dir, 'domains')).map(
    (d) => `| ${d.slug} | ${(d.when || '').replace(/\|/g, '\\|')} | ${d.projects.join(', ')} | \`domains/${d.slug}/README.md\` |`
  )
  const domains = [DOMAINS_START, '| Domain | Covers | Projects | Read |', '|---|---|---|---|', ...(domainRows.length ? domainRows : ['| (none yet) | | | |']), DOMAINS_END].join('\n')
  const dStart = next.indexOf('<!-- domains:start')
  const dEnd = next.indexOf(DOMAINS_END)
  if (dStart !== -1 && dEnd > dStart) next = next.slice(0, dStart) + domains + next.slice(dEnd + DOMAINS_END.length)
  if (next !== text) await fs.writeFile(file, next)
}

/**
 * Sync the skill through git, if its repo has an `.auto-sync.sh`: that script pulls when
 * there is nothing to commit, and otherwise commits, rebases and pushes. It never leaves a
 * rebase half-done. Returns a line for the settings page.
 */
async function sync(): Promise<string> {
  let dir = await skillDir()
  let script = ''
  for (let i = 0; i < 4 && !script; i++, dir = dirname(dir)) {
    if (existsSync(join(dir, '.auto-sync.sh'))) script = join(dir, '.auto-sync.sh')
  }
  if (!script) return 'Not synced through git: no .auto-sync.sh found above the skill folder.'
  return new Promise((done) => {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH ?? ''}` }
    execFile('/bin/bash', [script], { env, timeout: SYNC_TIMEOUT_MS }, (error, _stdout, stderr) => {
      const problem = stderr.trim() || error?.message
      done(problem ? `Sync problem: ${problem}` : `Synced through git at ${new Date().toLocaleTimeString()}.`)
    })
  })
}

async function info(): Promise<SkillInfo> {
  const dir = await skillDir()
  const found = existsSync(join(dir, 'SKILL.md'))
  return { dir, found, kinds: found ? await listKinds(dir) : [], domains: found ? await listKinds(dir, 'domains') : [] }
}

/** What a new domain's README asks to be filled in. */
const domainTemplate = (title: string): string =>
  [
    `# ${title}`,
    '',
    'What this system is, in a sentence or two, as you would explain it.',
    '',
    '## The parts',
    '',
    '- Each part of the system an agent may draw, with the name to use on the diagram, and what it is.',
    '',
    '## How to draw them',
    '',
    '- Shapes and colours for each kind of part (for example: services as boxes, outside companies dashed, databases blue).',
    '',
    '## Layout',
    '',
    '- Where things go (for example: callers at the top, data at the bottom, one column per environment).',
    '',
    '## Leave out',
    '',
    '- Parts that are real but only clutter a diagram of this system.',
    ''
  ].join('\n')

export function registerSkillIpc(): void {
  ipcMain.handle('skill:info', info)
  ipcMain.handle('skill:sync', sync)

  ipcMain.handle('skill:chooseDir', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Choose a Claude skill folder',
      defaultPath: await skillDir(),
      properties: ['openDirectory', 'showHiddenFiles']
    })
    if (!picked.canceled && picked.filePaths[0]) {
      await fs.writeFile(SETTINGS_FILE(), JSON.stringify({ skillDir: picked.filePaths[0] }, null, 2))
    }
    return info()
  })

  ipcMain.handle('skill:read', async (_e, slug: string, file: string, collection?: Collection) => {
    const text = await fs.readFile(await kindFile(slug, file, collectionOf(collection)), 'utf8')
    return file === 'README.md' ? parseReadme(text) : { when: '', projects: '', body: text }
  })

  ipcMain.handle('skill:write', async (_e, slug: string, file: string, body: string, when: string, collection?: Collection, projects?: string) => {
    const c = collectionOf(collection)
    await fs.writeFile(await kindFile(slug, file, c), file === 'README.md' ? formatReadme(when, body, c === 'domains' ? (projects ?? '') : undefined) : body)
    if (file === 'README.md') await writeRouter(await skillDir())
  })

  ipcMain.handle('skill:create', async (_e, name: string, when: string, collection?: Collection, projects?: string) => {
    const c = collectionOf(collection)
    const slug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    const folder = await kindDir(slug, c)
    if (existsSync(folder)) throw new Error(`A ${c === 'domains' ? 'domain' : 'kind'} called "${slug}" already exists`)
    await fs.mkdir(folder, { recursive: true })
    const title = name.trim().replace(/^./, (ch) => ch.toUpperCase())
    if (c === 'domains') {
      await fs.writeFile(join(folder, 'README.md'), formatReadme(when, domainTemplate(title), projects ?? ''))
      await writeRouter(await skillDir())
      return slug
    }
    const body = [
      `# ${title}`,
      '',
      'What this kind of illustration is for, in a sentence or two.',
      '',
      '## Rules',
      '',
      '- The visual rules an agent must follow, one per line.',
      '',
      '## Output',
      '',
      'Which output to use by default: a drawing (`../../outputs/excalidraw.md`), an HTML page',
      '(`../../outputs/html.md`) or the clipboard (`../../outputs/clibbits.md`).',
      ''
    ].join('\n')
    await fs.writeFile(join(folder, 'README.md'), formatReadme(when, body))
    await writeRouter(await skillDir())
    return slug
  })

  ipcMain.handle('skill:delete', async (_e, slug: string, collection?: Collection) => {
    await shell.trashItem(await kindDir(slug, collectionOf(collection)))
    await writeRouter(await skillDir())
  })

  ipcMain.handle('skill:reveal', async () => shell.openPath(await skillDir()).then(() => undefined))
}

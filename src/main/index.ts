import { app, BrowserWindow, ipcMain, Menu, net, protocol, screen, shell } from 'electron'
import { existsSync, mkdirSync, promises as fs, rmSync, watch, writeFileSync } from 'fs'
import { basename, dirname, join, relative, resolve, sep } from 'path'
import { pathToFileURL } from 'url'
import type { TemplateIndex, TreeNode } from '../shared'
import { isMerged, MERGED_FOLDER } from '../shared'
import { registerSkillIpc } from './skill'
import { registerModelIpc } from './models'
import { registerLiveIpc } from './live'
import { registerServicesIpc } from './services'
import { LINK_SCHEME, linkTarget } from '../link'
import { registerSchemaIpc } from './schemaIpc'
import { registerRegenerateIpc } from './regenerate'
import { SCHEMA_FILE } from '../schema'

// Drawings are plain .excalidraw files in real folders, so Finder, Spotlight and git
// all work on them, and excalidraw.com can open them too.
// Not under ~/Documents: macOS guards that folder per code signature, and an ad-hoc
// signed build gets a new signature, and so loses access, on every rebuild.
const ROOT = join(app.getPath('home'), 'Excalidraw')
const EXT = '.excalidraw'
// Mermaid files dropped in by agents. The renderer converts one to a drawing when it is opened.
const MERMAID_EXT = '.mmd'
// Pages written by agents, shown in place of the canvas.
const PAGE_EXT = '.html'
// Pages load as drawing://files/<path>, so their relative links resolve inside the folder.
const PAGE_SCHEME = 'drawing'
const WATCH_DEBOUNCE_MS = 150

protocol.registerSchemesAsPrivileged([
  { scheme: PAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
])
const LIBRARY = join(ROOT, 'library.excalidrawlib')
const EMPTY_SCENE = JSON.stringify(
  { type: 'excalidraw', version: 2, source: 'excalidraw-local', elements: [], appState: {}, files: {} },
  null,
  2
)

/** Resolve a renderer-supplied relative path, refusing anything outside ROOT. */
function abs(rel: string): string {
  const p = resolve(ROOT, rel)
  if (p !== ROOT && !p.startsWith(ROOT + sep)) throw new Error(`Path outside drawings folder: ${rel}`)
  return p
}

const rel = (p: string): string => relative(ROOT, p).split(sep).join('/')

/** The drawing extension of a file name, or '' for folders and anything else. */
const fileExt = (name: string): string => [EXT, MERMAID_EXT, PAGE_EXT].find((ext) => name.endsWith(ext)) ?? ''

function cleanName(name: string): string {
  const cleaned = name.replace(/[/\\:]/g, '-').replace(/^\.+/, '').trim()
  if (!cleaned) throw new Error('Name cannot be empty')
  return cleaned
}

/** First free path for `name` in `dir`: "Untitled", "Untitled 2", ... */
function freePath(dir: string, name: string, ext: string): string {
  for (let i = 1; ; i++) {
    const p = join(dir, (i === 1 ? name : `${name} ${i}`) + ext)
    if (!existsSync(p)) return p
  }
}

async function readTree(dir: string): Promise<TreeNode[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nodes: TreeNode[] = []
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      const schema = existsSync(join(p, SCHEMA_FILE))
      nodes.push({ type: 'folder', name: e.name, path: rel(p), children: await readTree(p), ...(schema ? { schema: true as const } : {}) })
    } else if (fileExt(e.name)) {
      nodes.push({ type: 'file', name: e.name.slice(0, -fileExt(e.name).length), path: rel(p) })
    }
  }
  return nodes.sort(
    (a, b) =>
      (a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  )
}

/**
 * Every drawing that is a template or was built from one. Templates and diagrams carry a
 * top-level `template` or `basedOn` key, which excalidraw.com ignores.
 */
async function templateIndex(): Promise<TemplateIndex> {
  const index: TemplateIndex = { templates: [], diagrams: [] }
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue
      const p = join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.name.endsWith(EXT)) {
        const text = await fs.readFile(p, 'utf8').catch(() => '')
        if (!text.includes('"template"') && !text.includes('"basedOn"')) continue
        try {
          const data = JSON.parse(text)
          if (data.template?.id) index.templates.push({ path: rel(p), template: data.template })
          if (data.basedOn?.template) index.diagrams.push({ path: rel(p), basedOn: data.basedOn })
        } catch {
          // Half-written or not JSON: skip it until it is whole.
        }
      }
    }
  }
  await walk(ROOT)
  return index
}

function registerIpc(): void {
  ipcMain.handle('tree', () => readTree(ROOT))

  ipcMain.handle('createFolder', async (_e, parent: string) => {
    const p = freePath(abs(parent), 'New Folder', '')
    await fs.mkdir(p)
    return rel(p)
  })

  ipcMain.handle('createFile', async (_e, parent: string) => {
    const p = freePath(abs(parent), 'Untitled', EXT)
    await fs.writeFile(p, EMPTY_SCENE)
    return rel(p)
  })

  ipcMain.handle('createDrawing', async (_e, parent: string, name: string, content: string) => {
    const p = freePath(abs(parent), cleanName(name), EXT)
    await fs.writeFile(p, content)
    return rel(p)
  })

  ipcMain.handle('createMerged', async (_e, name: string, content: string) => {
    const dir = join(ROOT, MERGED_FOLDER)
    await fs.mkdir(dir, { recursive: true })
    const p = freePath(dir, cleanName(name), EXT)
    await fs.writeFile(p, content)
    return rel(p)
  })

  ipcMain.handle('discardMerged', async (_e, path: string) => {
    if (!isMerged(path) || path.includes('..')) throw new Error(`Not a merged drawing: ${path}`)
    await fs.rm(abs(path), { force: true })
  })

  ipcMain.handle('templateIndex', () => templateIndex())

  ipcMain.handle('read', (_e, path: string) => fs.readFile(abs(path), 'utf8'))

  ipcMain.handle('write', (_e, path: string, data: string) => fs.writeFile(abs(path), data))

  // Used on window close, when an async write could be cut off.
  ipcMain.on('writeSync', (e, path: string, data: string) => {
    try {
      writeFileSync(abs(path), data)
    } finally {
      e.returnValue = null
    }
  })

  ipcMain.handle('rename', async (_e, path: string, name: string) => {
    const from = abs(path)
    const ext = (await fs.stat(from)).isDirectory() ? '' : fileExt(from)
    const to = join(dirname(from), cleanName(name) + ext)
    if (to === from) return rel(from)
    // A case-only rename hits the same file on macOS's case-insensitive disk.
    if (existsSync(to) && to.toLowerCase() !== from.toLowerCase()) {
      throw new Error(`"${basename(to, ext)}" already exists`)
    }
    await fs.rename(from, to)
    return rel(to)
  })

  ipcMain.handle('move', async (_e, path: string, folder: string) => {
    const from = abs(path)
    const dir = abs(folder)
    if (dirname(from) === dir) return rel(from)
    if (dir === from || dir.startsWith(from + sep)) throw new Error('Cannot move a folder into itself')
    const ext = (await fs.stat(from)).isDirectory() ? '' : fileExt(from)
    const to = freePath(dir, basename(from, ext), ext)
    await fs.rename(from, to)
    return rel(to)
  })

  ipcMain.handle('trash', (_e, path: string) => {
    if (!path) throw new Error('Cannot delete the drawings folder')
    return shell.trashItem(abs(path))
  })

  ipcMain.handle('convert', async (_e, path: string, data: string) => {
    const from = abs(path)
    const to = freePath(dirname(from), basename(from, MERMAID_EXT), EXT)
    await fs.writeFile(to, data)
    await shell.trashItem(from)
    return rel(to)
  })

  ipcMain.handle('reveal', (_e, path: string) => {
    const p = abs(path)
    if (p === ROOT) return shell.openPath(p).then(() => undefined)
    shell.showItemInFolder(p)
  })

  ipcMain.handle('root', () => ROOT)
  ipcMain.handle('takeOpenRequest', () => {
    const path = openRequest
    openRequest = null
    return path
  })

  ipcMain.handle('readLibrary', () => fs.readFile(LIBRARY, 'utf8').catch(() => null))
  ipcMain.handle('writeLibrary', (_e, data: string) => fs.writeFile(LIBRARY, data))
}

/** Tell the windows which paths changed on disk, so agents and Finder edits show up live. */
function watchRoot(): void {
  const changed = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  const watcher = watch(ROOT, { recursive: true }, (_event, filename) => {
    // Hidden files are ignored, except schemas: a changed schema redraws what uses it.
    if (!filename || (basename(filename).startsWith('.') && basename(filename) !== SCHEMA_FILE)) return
    changed.add(filename.split(sep).join('/'))
    clearTimeout(timer)
    timer = setTimeout(() => {
      const paths = [...changed]
      changed.clear()
      for (const win of BrowserWindow.getAllWindows()) {
        // Every frame, so the right-hand side of a split window hears about changes too.
        for (const frame of win.webContents.mainFrame.framesInSubtree) {
          try {
            frame.send('changed', paths)
          } catch {
            // A frame that went away between listing and sending.
          }
        }
      }
    }, WATCH_DEBOUNCE_MS)
  })
  watcher.on('error', (e) => console.error('Watching the drawings folder failed:', e))
}

const PRELOAD = join(__dirname, '../preload/index.js')

/** Serve files from the drawings folder to pages, and nothing from anywhere else. */
function servePages(): void {
  protocol.handle(PAGE_SCHEME, async (request) => {
    try {
      const file = abs(decodeURIComponent(new URL(request.url).pathname.slice(1)))
      const response = await net.fetch(pathToFileURL(file).toString())
      const headers = new Headers(response.headers)
      // Agents rewrite pages in place, so never show a cached copy.
      headers.set('Cache-Control', 'no-store')
      return new Response(response.body, { status: response.status, headers })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function loadRenderer(win: BrowserWindow, query: Record<string, string> = {}): void {
  // Links in drawings, pages and Excalidraw's own menus open in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // vscode-insiders: is the inspector's "Open" for a file an arrow's data type lives in.
    if (/^(https?|vscode-insiders):/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // And a link clicked in the app itself (in a chat reply), which would replace the app.
  win.webContents.on('will-navigate', (e) => {
    if (!/^https?:/.test(e.url) || e.url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')) return
    e.preventDefault()
    shell.openExternal(e.url)
  })
  // So does a plain link in a page, which would otherwise replace the page inside the app.
  win.webContents.on('will-frame-navigate', (e) => {
    if (e.frame?.parent !== win.webContents.mainFrame || !/^https?:/.test(e.url)) return
    e.preventDefault()
    shell.openExternal(e.url)
  })
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) win.loadURL(`${dev}?${new URLSearchParams(query)}`)
  else win.loadFile(join(__dirname, '../renderer/index.html'), { query })
}

let editor: BrowserWindow | null = null
// A drawing to open that arrived before the editor window could take it.
let openRequest: string | null = null

/**
 * Open a drawing by its file path, as asked by Finder, `open -a "Excalidraw Local" <file>`
 * or the command line. Only files inside the drawings folder can be opened.
 */
function requestOpen(file: string): void {
  const target = resolve(file)
  if (!target.startsWith(ROOT + sep) || !fileExt(target)) return
  if (editor && !editor.webContents.isLoading()) {
    editor.webContents.send('openRequest', rel(target))
    if (editor.isMinimized()) editor.restore()
    editor.focus()
    return
  }
  // The window is absent or still loading. It collects this with takeOpenRequest.
  openRequest = rel(target)
  if (!editor && app.isReady()) createWindow()
}

// macOS delivers files this way, possibly before the app is ready.
app.on('open-file', (e, file) => {
  e.preventDefault()
  requestOpen(file)
})

// `excalidraw-local://open?path=…` links, from an agent or a browser. The installed app
// registers the scheme through its Info.plist; this covers a development build.
app.setAsDefaultProtocolClient(LINK_SCHEME)
app.on('open-url', (e, link) => {
  e.preventDefault()
  const target = linkTarget(link, ROOT)
  if (target) requestOpen(target)
})

function createWindow(query: Record<string, string> = {}): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    // The preload runs in frames too, for the right-hand side of a split window. It
    // refuses to expose anything to agent-written pages.
    webPreferences: { preload: PRELOAD, nodeIntegrationInSubFrames: true }
  })
  editor = win
  win.on('closed', () => {
    if (editor === win) editor = null
  })
  loadRenderer(win, query)
}

/** Show the settings dialog in the editor window, opening one if every window is closed. */
function openSettings(): void {
  if (!editor) return createWindow({ settings: '1' })
  if (editor.isMinimized()) editor.restore()
  editor.focus()
  editor.webContents.send('openSettings')
}

/** macOS's standard menus, plus Settings… (⌘,) in the app's own menu. */
function buildMenu(): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: app.name,
        submenu: [
          { role: 'about' },
          { type: 'separator' },
          { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: openSettings },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ])
  )
}

// The one presentation window, and the editor window that opened it.
let presentation: { win: BrowserWindow; owner: BrowserWindow } | null = null

/**
 * Slides play in their own window, so the editor stays free. With a second display
 * connected the window opens full screen there; otherwise it is an ordinary window.
 */
function openPresentation(owner: BrowserWindow, path: string, index: number): void {
  presentation?.win.close()
  const here = screen.getDisplayMatching(owner.getBounds())
  const other = screen.getAllDisplays().find((display) => display.id !== here.id)
  const win = new BrowserWindow({
    ...(other ? other.workArea : { width: 1280, height: 720 }),
    fullscreen: Boolean(other),
    title: basename(path, EXT),
    titleBarStyle: 'hiddenInset',
    webPreferences: { preload: PRELOAD }
  })
  presentation = { win, owner }

  const closeWithOwner = (): void => win.close()
  owner.once('closed', closeWithOwner)
  win.on('closed', () => {
    if (presentation?.win === win) presentation = null
    if (owner.isDestroyed()) return
    owner.removeListener('closed', closeWithOwner)
    owner.webContents.send('slideState', null)
  })
  loadRenderer(win, { present: path, slide: String(index) })
}

function registerPresentationIpc(): void {
  ipcMain.handle('openPresentation', (e, path: string, index: number) => {
    abs(path)
    const owner = BrowserWindow.fromWebContents(e.sender)
    if (owner) openPresentation(owner, path, index)
  })
  ipcMain.on('closePresentation', () => presentation?.win.close())
  ipcMain.on('slideCommand', (_e, command) => presentation?.win.webContents.send('slideCommand', command))
  ipcMain.on('slideState', (e, state) => {
    if (e.sender === presentation?.win.webContents) presentation.owner.webContents.send('slideState', state)
  })
}

app.whenReady().then(() => {
  mkdirSync(ROOT, { recursive: true })
  // Merges and flattened traces are temporary: none survive a restart.
  rmSync(join(ROOT, MERGED_FOLDER), { recursive: true, force: true })
  registerIpc()
  registerPresentationIpc()
  registerSkillIpc()
  registerModelIpc()
  registerLiveIpc()
  registerServicesIpc()
  registerSchemaIpc(ROOT, abs)
  registerRegenerateIpc(abs)
  buildMenu()
  servePages()
  // Other platforms, and tests, pass the file as a command-line argument.
  const argument = process.argv.slice(1).find((arg) => fileExt(arg) && existsSync(arg))
  if (argument) requestOpen(argument)
  if (!editor) createWindow()
  // Live updates are optional. The app must still open if the folder cannot be watched.
  try {
    watchRoot()
  } catch (e) {
    console.error('Watching the drawings folder failed:', e)
  }
  app.on('activate', () => {
    if (!editor) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

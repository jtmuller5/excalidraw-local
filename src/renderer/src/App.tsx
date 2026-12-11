import { useCallback, useEffect, useRef, useState } from 'react'
import { CaptureUpdateAction, convertToExcalidrawElements, Excalidraw, serializeAsJSON, serializeLibraryAsJSON } from '@excalidraw/excalidraw'
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  ExcalidrawProps,
  LibraryItems
} from '@excalidraw/excalidraw/types'
import type { TemplateIndex, TreeNode } from '../../shared'
import { TemplatePanel } from './templates/TemplatePanel'
import type { DrawingMeta } from './templates/TemplatePanel'
import { latest, newTemplate } from './templates/template'
import { SettingsDialog } from './SettingsDialog'
import type { SettingsTab } from './SettingsDialog'
import { ChatPanel } from './ChatPanel'
import type { ApplyEdit, ChatContext } from './ChatPanel'
import { applyDrawingEdit } from './edits'
import { describeDrawing, describePage } from './context'
import { Icon, Sidebar } from './Sidebar'
import { usePresentation } from './usePresentation'
import { merge } from './inputs'
import { useDrawingView } from './useDrawingView'
import { Inspector } from './Inspector'
import { CodeLinks } from './CodeLinks'
import { sourceOf } from './codeLink'
import { EditorTabs } from './EditorTabs'
import { useTabs } from './useTabs'
import { Resizer } from './Resizer'
import { SchemaDialog } from './SchemaDialog'
import { createFlattened, createMerge, finish, mergeable, saveFolderOf } from './drawingOps'
import { highlight, sourcesOf } from './merge'
import { bands, layoutOf } from './layout'
import { isMerged } from '../../shared'
import type { FolderSchema, Schema } from '../../schema'
import { SCHEMA_FILE } from '../../schema'
import { focusEnds, trace, undim } from './trace'
import type { Direction, Ends } from './trace'
import { DrawingTools } from './DrawingTools'
import { layered } from './layout'
import type { Layout } from './layout'
import { arrowStyleOf, setArrowStyle } from './live/graph'
import type { ArrowStyle } from './live/graph'
import { nest } from './nesting'
import { loadServices } from './services'
import { useLive } from './live/useLive'
import { LiveBar } from './live/LiveBar'
import { EXCALIDRAW_TOOL_LETTERS, loadSettings, normalizeKey } from './settings'
import type { ToolName } from './settings'
import { usePaneBridge, useSplit } from './split'
import type { SplitControl } from './split'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

type Scene = Parameters<NonNullable<ExcalidrawProps['onChange']>>
/** The open file: a drawing for the Excalidraw editor, or an HTML page shown as it is. */
type Doc = { id: number; path: string; data: ExcalidrawInitialDataState; page?: true }

const api = window.api
const SAVE_DELAY_MS = 500
const LAST_OPEN_KEY = 'lastOpen'
const SIDEBAR_KEY = 'sidebarOpen'
// The right-hand panel: closed, or open on one of its tabs.
const PANEL_KEY = 'rightPanel'
type PanelTab = 'properties' | 'chat'
// Fitting leaves a margin around the drawing, clear of Excalidraw's toolbars.
const FIT_ZOOM_FACTOR = 0.95

/** The file's contents: what is on screen plus any elements the drawing's inputs hold back. */
const serialize = (scene: Scene, hidden: readonly ExcalidrawElement[], meta: DrawingMeta): string => {
  // A trace's fading is a view: the file keeps each element's own opacity and colour.
  const json = serializeAsJSON(undim(merge(scene[0], hidden)), scene[1], scene[2], 'local')
  // A template's versions, or the template a diagram was built from, ride along at the top level.
  return meta.template || meta.basedOn ? JSON.stringify({ ...JSON.parse(json), ...meta }, null, 2) : json
}

export const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.(excalidraw|mmd|html)$/, '')

const MERMAID_EXT = '.mmd'
const PAGE_EXT = '.html'

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
const pageUrl = (path: string): string => `drawing://files/${path.split('/').map(encodeURIComponent).join('/')}`
/** A drawing in Excalidraw's simplified element format, which agents write by hand. */
const SKELETON_TYPE = 'excalidraw-skeleton'

type Skeleton = Parameters<typeof convertToExcalidrawElements>[0]

/**
 * Excalidraw treats an arrow or line `width` of 0 as missing and substitutes 100, which
 * bends every exactly vertical arrow towards the right. A hair's width keeps it straight.
 */
const straighten = (elements: Skeleton): Skeleton =>
  (elements ?? []).map((el) => ((el.type === 'arrow' || el.type === 'line') && el.width === 0 ? { ...el, width: 0.01 } : el))

const toDrawing = (elements: Skeleton, files: unknown = {}): string =>
  serializeAsJSON(
    convertToExcalidrawElements(straighten(elements), { regenerateIds: false }),
    {},
    (files ?? {}) as Scene[2],
    'local'
  )

const FONT = 'Excalifont'
const fontRegistered = (): boolean => [...document.fonts].some((face) => face.family === FONT)

/**
 * Labels are sized when a file is converted, so the hand-drawn font must be loaded
 * first. Excalidraw only registers its fonts once an editor has mounted.
 */
async function loadFont(text: string): Promise<void> {
  for (let tries = 0; tries < 40 && !fontRegistered(); tries++) await new Promise((r) => setTimeout(r, 50))
  await document.fonts.load(`20px ${FONT}`, text).catch(() => undefined)
}

async function mermaidToDrawing(source: string): Promise<string> {
  const { parseMermaidToExcalidraw } = await import('@excalidraw/mermaid-to-excalidraw')
  // A diagram pasted from Clibbits starts with its header line.
  const { elements, files } = await parseMermaidToExcalidraw(source.replace(/^::clibbits[^\n]*::\n/, ''))
  return toDrawing(elements as Skeleton, files)
}

function useSystemTheme(): 'light' | 'dark' {
  const query = window.matchMedia('(prefers-color-scheme: dark)')
  const [dark, setDark] = useState(query.matches)
  useEffect(() => {
    const onChange = (e: MediaQueryListEvent): void => setDark(e.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [query])
  return dark ? 'dark' : 'light'
}

/** `pane` is set when this is the right-hand side of a split window, showing that file. */
export function App({ pane }: { pane?: string } = {}) {
  const [tree, setTree] = useState<TreeNode[]>([])
  const [doc, setDoc] = useState<Doc | null>(null)
  const [library, setLibrary] = useState<LibraryItems | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The file to reopen next launch. Only the main side remembers; a split pane is restored by the split. */
  const remember = useCallback(
    (path: string | null) => {
      if (pane) return
      if (path) localStorage.setItem(LAST_OPEN_KEY, path)
      else localStorage.removeItem(LAST_OPEN_KEY)
    },
    [pane]
  )
  const splitRef = useRef<SplitControl | null>(null)
  const [settingsOpen, setSettingsOpen] = useState<SettingsTab | null>(null)
  const [panel, setPanel] = useState<PanelTab | null>(() => {
    // Open on Properties until the user closes it, so the panel is found without knowing the shortcut.
    const saved = localStorage.getItem(PANEL_KEY)
    return saved === null ? 'properties' : saved === 'properties' || saved === 'chat' ? saved : null
  })
  const lastTab = useRef<PanelTab>(panel ?? 'properties')
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'false')
  const theme = useSystemTheme()
  const editor = useRef<ExcalidrawImperativeAPI | null>(null)
  const { slide, start: startPresenting, command: slideCommand } = usePresentation(editor)
  const tabs = useTabs(!pane, doc?.path ?? null)
  // The schema that applies to the open drawing, and the schema being edited, if any.
  const [schema, setSchema] = useState<FolderSchema | null>(null)
  const [schemaEdit, setSchemaEdit] = useState<{ folder: string; initial: Schema | null; inherited: FolderSchema | null } | null>(null)
  const docPath = doc?.path ?? null
  const loadSchema = useCallback(() => {
    if (!docPath) return setSchema(null)
    // A merge uses the schema of the drawings it was made from.
    const where = isMerged(docPath)
      ? api.read(docPath).then((raw) => [saveFolderOf(JSON.parse(raw).elements ?? []), true] as const)
      : Promise.resolve([docPath, false] as const)
    where.then(([path, isFolder]) => api.getSchema(path, isFolder)).then(setSchema, () => setSchema(null))
  }, [docPath])
  useEffect(loadSchema, [loadSchema])
  // The file watcher's callback is made once, so it reaches the current loader through a ref.
  const schemaChanged = useRef(loadSchema)
  schemaChanged.current = loadSchema

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      localStorage.setItem(SIDEBAR_KEY, String(!open))
      return !open
    })
  }, [])

  /** Open the right-hand panel on a tab, or close it when it is already showing that tab. */
  const showPanel = useCallback((tab: PanelTab | null | 'toggle') => {
    setPanel((current) => {
      const next = tab === 'toggle' ? (current ? null : lastTab.current) : tab === current ? null : tab
      if (next) lastTab.current = next
      localStorage.setItem(PANEL_KEY, next ?? '')
      return next
    })
  }, [])

  // Cmd+\ toggles the sidebar, Cmd+I the properties and Cmd+J the chat. Capture phase, so
  // Excalidraw never sees them.
  useEffect(() => {
    if (pane) return
    const onKey = (e: KeyboardEvent): void => {
      if (!e.metaKey || !['\\', 'i', 'j'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'j') showPanel('chat')
      else if (e.key === 'i') showPanel('properties')
      else toggleSidebar()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [toggleSidebar, showPanel, pane])

  // The user's own keys for the drawing tools (Settings → Keys). Capture phase on the window, so
  // they are handled before Excalidraw, and Excalidraw's letters the user did not keep do nothing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      // Not while Settings is open, and only over a drawing.
      if (document.querySelector('.dialog-backdrop') || !document.querySelector('.excalidraw')) return
      const excalidraw = editor.current
      if (!excalidraw || excalidraw.getAppState().editingTextElement) return
      const key = normalizeKey(e.key)
      const tool = Object.entries(loadSettings().toolKeys).find(([, k]) => k === key)?.[0]
      if (tool) {
        e.preventDefault()
        e.stopImmediatePropagation()
        excalidraw.setActiveTool({ type: tool as ToolName })
      } else if (EXCALIDRAW_TOOL_LETTERS.includes(key)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // The open file's path lives in a ref so a rename or move never remounts the canvas.
  const pathRef = useRef<string | null>(null)
  const view = useDrawingView(editor, pathRef)
  const hidden = view.hidden
  // The editor's selection and zoom, for the inspector.
  const [picked, setPicked] = useState<{ ids: string[]; zoom: number }>({ ids: [], zoom: 1 })
  // Elements to select once a drawing opened from a search has loaded.
  const revealAfterOpen = useRef<{ path: string; ids: string[] } | null>(null)
  const revealRef = useRef<(ids: string[]) => void>(() => undefined)
  // What the trace on screen shows, or null when nothing is traced.
  const [traced, setTraced] = useState<string | null>(null)
  // In a merged drawing, the source whose part is highlighted.
  const [lit, setLit] = useState<string | null>(null)
  // Whether the diagram skill can regenerate code diagrams.
  const [canRegenerate, setCanRegenerate] = useState(false)
  useEffect(() => void api.canRegenerate().then(setCanRegenerate, () => undefined), [])
  const pending = useRef<Scene | null>(null)
  const lastSaved = useRef<string | null>(null)
  // What we believe the open file holds on disk, to tell our own writes from outside edits.
  const onDisk = useRef<string | null>(null)
  const lastLibrary = useRef<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const nextId = useRef(1)
  // The open drawing's template data, kept apart from the scene and written back with it.
  const meta = useRef<DrawingMeta>({})
  const [drawingMeta, setDrawingMeta] = useState<DrawingMeta>({})
  const [templates, setTemplates] = useState<TemplateIndex | null>(null)
  // Counts saves, so the template panel redraws what it reads from the scene.
  const [, setSaves] = useState(0)
  const indexTimer = useRef<number | undefined>(undefined)
  const refreshTemplates = useCallback(() => {
    window.clearTimeout(indexTimer.current)
    indexTimer.current = window.setTimeout(() => api.templateIndex().then(setTemplates).catch(() => undefined), 300)
  }, [])
  const setMeta = (next: DrawingMeta): void => {
    meta.current = next
    setDrawingMeta(next)
  }

  const fail = useCallback((e: unknown) => {
    setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '\w+': (Error: )?/, '') : String(e))
  }, [])

  const refresh = useCallback(() => api.tree().then(setTree).catch(fail), [fail])
  // Tabs of files that left the drawings folder (deleted, or moved by something else) close.
  const treeLoaded = useRef(false)
  useEffect(() => {
    const files = new Set<string>()
    const walk = (nodes: TreeNode[]): void => nodes.forEach((n) => (n.type === 'file' ? files.add(n.path) : walk(n.children ?? [])))
    walk(tree)
    if (!treeLoaded.current && !files.size) return
    treeLoaded.current = true
    tabs.drop((p) => !files.has(p) && !p.startsWith('.'))
  }, [tree, tabs.drop])

  const flush = useCallback(
    (sync = false): Promise<void> | void => {
      window.clearTimeout(timer.current)
      const path = pathRef.current
      const scene = pending.current
      pending.current = null
      if (!path || !scene) return
      const json = serialize(scene, hidden.current, meta.current)
      if (json === lastSaved.current) return
      lastSaved.current = json
      onDisk.current = json
      setSaves((n) => n + 1)
      if (sync) return api.writeSync(path, json)
      return api.write(path, json).catch(fail)
    },
    [fail]
  )

  const close = useCallback(() => {
    window.clearTimeout(timer.current)
    pending.current = null
    pathRef.current = null
    remember(null)
    setDoc(null)
  }, [])

  /** Read a file and show it, first converting Mermaid and skeleton files to real drawings. */
  const load = useCallback(async (path: string) => {
    let raw = await api.read(path)
    if (path.endsWith(PAGE_EXT)) {
      pathRef.current = path
      onDisk.current = raw
      pending.current = null
      window.clearTimeout(timer.current)
      remember(path)
      // A new id remounts the frame, which is how a rewritten page reloads.
      view.clear()
      setDoc({ id: nextId.current++, path, data: {}, page: true })
      return
    }
    const converting = path.endsWith(MERMAID_EXT) || JSON.parse(raw).type === SKELETON_TYPE
    if (converting && !fontRegistered()) {
      // Mount an empty editor so the fonts exist. It has no path, so nothing it does is saved.
      pathRef.current = null
      pending.current = null
      setDoc({ id: nextId.current++, path, data: {} })
    }
    if (path.endsWith(MERMAID_EXT)) {
      await loadFont(raw)
      raw = await mermaidToDrawing(raw)
      path = await api.convert(path, raw)
    } else if (JSON.parse(raw).type === SKELETON_TYPE) {
      const skeleton = JSON.parse(raw)
      await loadFont(raw)
      raw = toDrawing(skeleton.elements, skeleton.files)
      await api.write(path, raw)
    }
    const data = JSON.parse(raw)
    setMeta({ ...(data.template ? { template: data.template } : {}), ...(data.basedOn ? { basedOn: data.basedOn } : {}) })
    setTraced(null)
    setLit(null)
    const shown = view.open(path, undim(data.elements ?? []), data.appState?.zoom?.value ?? 1)
    pathRef.current = path
    lastSaved.current = null
    onDisk.current = raw
    pending.current = null
    window.clearTimeout(timer.current)
    remember(path)
    setDoc({
      id: nextId.current++,
      path,
      data: {
        elements: shown,
        appState: data.appState,
        files: data.files,
        // Drawings made outside the app have no saved viewport, so centre them.
        scrollToContent: data.appState?.scrollX === undefined
      }
    })
  }, [])

  const open = useCallback(
    async (path: string) => {
      if (path === pathRef.current) return
      try {
        await flush()
        await load(path)
      } catch (e) {
        fail(e)
      }
    },
    [flush, load, fail]
  )

  /** Reload the open drawing when something other than this app rewrote it. */
  const onChanged = useCallback(
    async (paths: string[]) => {
      refresh()
      if (paths.some((p) => p.endsWith('.excalidraw'))) refreshTemplates()
      if (paths.some((p) => p.endsWith(SCHEMA_FILE))) schemaChanged.current()
      const path = pathRef.current
      if (!path) return
      // A page also reloads when a file beside it changes: its stylesheet, script or images.
      const asset =
        path.endsWith(PAGE_EXT) && paths.some((p) => p !== path && dirOf(p) === dirOf(path) && !/\.(excalidraw|mmd)$/.test(p))
      if (!paths.includes(path) && !asset) return
      let raw: string
      try {
        raw = await api.read(path)
      } catch {
        return close()
      }
      if (path !== pathRef.current || (raw === onDisk.current && !asset)) return
      load(path).catch(fail)
    },
    [refresh, close, load, fail, refreshTemplates]
  )

  useEffect(() => {
    // The user's name and service addresses, for prompts and Live drawing.
    loadServices().catch(() => undefined)
    api
      .readLibrary()
      .then((raw) => setLibrary(raw ? (JSON.parse(raw).libraryItems ?? []) : []))
      .catch(() => setLibrary([]))
    refresh()
    refreshTemplates()
    // A drawing the app was launched to show wins over the one open last time. A split
    // pane shows the file it was opened with, and leaves Finder's requests to the main side.
    if (pane) open(pane)
    else
      api.takeOpenRequest().then((requested) => {
        const first = requested ?? localStorage.getItem(LAST_OPEN_KEY)
        if (first) open(first).then(() => requested || setError(null))
      })
    const unrequest = pane ? () => undefined : api.onOpenRequest((path) => refresh().then(() => open(path)))
    // Settings… in the app menu. A window opened just to show settings says so in its query.
    const unsettings = pane ? () => undefined : api.onOpenSettings(() => setSettingsOpen('kinds'))
    if (!pane && new URLSearchParams(window.location.search).has('settings')) setSettingsOpen('kinds')
    const unwatch = api.onChanged(onChanged)
    const onUnload = (): void => void flush(true)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      unwatch()
      unrequest()
      unsettings()
      window.removeEventListener('beforeunload', onUnload)
    }
    // The pane is opened once, with its first file; later ones arrive by message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, open, flush, onChanged])

  // Nesting: each shape's version as last seen, so a pass only looks at what changed.
  const nestVersions = useRef<Map<string, number> | null>(null)
  const nestTimer = useRef<number | undefined>(undefined)
  const NEST_DELAY_MS = 120
  /** Make shapes drawn inside others their children, once the pointer is up and nothing is mid-edit. */
  const runNesting = useCallback(() => {
    const excalidraw = editor.current
    if (!excalidraw) return
    const state = excalidraw.getAppState()
    if (state.cursorButton === 'down' || state.newElement || state.editingTextElement || state.multiElement || state.resizingElement || state.selectedElementsAreBeingDragged) {
      window.clearTimeout(nestTimer.current)
      nestTimer.current = window.setTimeout(runNesting, NEST_DELAY_MS)
      return
    }
    const elements = excalidraw.getSceneElementsIncludingDeleted()
    const versions = nestVersions.current
    let result: readonly ExcalidrawElement[] = elements
    if (versions && loadSettings().autoGroup) {
      const next = nest(elements, versions)
      if (next) {
        // nest() only reorders and updates what Excalidraw gave it; Excalidraw renumbers the order.
        excalidraw.updateScene({ elements: next as typeof elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY })
        result = next
      }
    }
    nestVersions.current = new Map(result.map((el) => [el.id, el.version]))
  }, [])

  const onChange = useCallback(
    (...scene: Scene) => {
      const ids = Object.keys(scene[1].selectedElementIds).filter((id) => scene[1].selectedElementIds[id])
      const zoom = scene[1].zoom.value
      setPicked((prev) => (prev.zoom === zoom && prev.ids.join() === ids.join() ? prev : { ids, zoom }))
      view.zoomTo(zoom)
      // The first change after opening is Excalidraw echoing the loaded file: use
      // it as the baseline so that just opening a drawing does not rewrite it.
      if (lastSaved.current === null) {
        const wanted = revealAfterOpen.current
        if (wanted && wanted.path === pathRef.current) {
          revealAfterOpen.current = null
          requestAnimationFrame(() => revealRef.current(wanted.ids))
        }
        nestVersions.current = new Map(scene[0].map((el) => [el.id, el.version]))
        lastSaved.current = serialize(scene, hidden.current, meta.current)
        setSaves((n) => n + 1)
        return
      }
      pending.current = scene
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS)
      window.clearTimeout(nestTimer.current)
      nestTimer.current = window.setTimeout(runNesting, NEST_DELAY_MS)
    },
    [flush, view.zoomTo, runNesting]
  )

  const onLibraryChange = useCallback(
    (items: LibraryItems) => {
      const json = serializeLibraryAsJSON(items)
      if (lastLibrary.current === null) {
        lastLibrary.current = json
        return
      }
      if (json === lastLibrary.current) return
      lastLibrary.current = json
      api.writeLibrary(json).catch(fail)
    },
    [fail]
  )

  /** Excalidraw keeps an element selected after the view hides it; the inspector should not. */
  const onScreen = (ids: string[]): string[] => ids.filter((id) => !hidden.current.some((el) => el.id === id))

  /** Show the parts of the drawing that match a new choice for one of its inputs. */
  const choose = (name: string, value: string): void => {
    view.choose(name, value)
    // Hand the keyboard back to the canvas, so tool shortcuts work straight away.
    ;(document.activeElement as HTMLElement | null)?.blur()
    const excalidraw = editor.current
    requestAnimationFrame(() =>
      excalidraw?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: FIT_ZOOM_FACTOR, animate: true })
    )
  }

  /** Fade everything a trace or focus leaves out. Every layer shows while it is on. */
  const showTrace = (make: (elements: ExcalidrawElement[]) => { elements: ExcalidrawElement[]; count: number }, what: string): void => {
    view.revealLayers(true)
    setLit(null)
    const { elements, count } = make(view.all())
    view.restyle(elements)
    setTraced(`${what}: ${count} ${count === 1 ? 'shape' : 'shapes'}`)
  }
  const TRACE_NAMES: Record<Direction, string> = { up: 'Callers', down: 'Callees', both: 'Callers and callees' }
  const traceFrom = (direction: Direction): void => showTrace((els) => trace(els, onScreen(picked.ids), direction), TRACE_NAMES[direction])
  const focusOn = (ends: Ends): void => showTrace((els) => focusEnds(els, ends), ends === 'starters' ? 'Starters' : 'Leaves')
  const clearTrace = (): void => {
    view.restyle(undim(view.all()))
    view.revealLayers(false)
    setTraced(null)
  }

  /** Redraw every arrow between two shapes elbowed or straight. One undo step. */
  const arrowStyle = (style: ArrowStyle): void => {
    if (traced || lit) clearTrace()
    setLit(null)
    view.replace(setArrowStyle(view.all(), style))
  }

  /** Lay the drawing out (in bands by type, or by its arrows), with elbow arrows, and fit it on screen. One undo step. */
  const layout = (mode: Layout): void => {
    if (traced || lit) clearTrace()
    setLit(null)
    const types = schema?.schema
    if (mode === 'bands' && !types?.types.length) return
    view.replace(mode === 'bands' ? finish(bands(view.all(), types!)) : setArrowStyle(layered(view.all(), mode), 'elbow'))
    requestAnimationFrame(() =>
      editor.current?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: FIT_ZOOM_FACTOR, animate: true })
    )
  }

  /** The open file as the chat model sees it: described as text, plus a screenshot on request. */
  const chatContext = (): ChatContext | null => {
    const path = pathRef.current
    if (!doc || !path) return null
    const title = nameOf(path)
    const image = async (): Promise<string | null> => {
      const area = document.querySelector('.editor')?.getBoundingClientRect()
      return area ? api.capture({ x: area.x, y: area.y, width: area.width, height: area.height }) : null
    }
    if (doc.page) return { kind: 'page', text: describePage(title, onDisk.current ?? ''), image }
    const excalidraw = editor.current
    if (!excalidraw) return null
    const text = describeDrawing(title, excalidraw.getSceneElements(), excalidraw.getAppState().selectedElementIds, view.inputs, view.selection, hidden.current)
    return { kind: 'drawing', text, image }
  }

  /** Apply a change the chat asked for to the file it was talking about. */
  const applyEdit: ApplyEdit = async (path, edit) => {
    if (path !== pathRef.current) throw new Error('A different file is open now')
    if (edit.kind === 'page') {
      const before = onDisk.current ?? (await api.read(path))
      await api.write(path, edit.html)
      return { note: 'Page updated.', undo: () => api.write(path, before) }
    }
    const excalidraw = editor.current
    if (!excalidraw) throw new Error('The drawing is not ready')
    const before = view.all()
    const { elements, summary } = applyDrawingEdit(before, edit.ops)
    view.replace(elements)
    return {
      note: summary,
      undo: async () => {
        if (path !== pathRef.current) throw new Error('A different file is open now')
        view.replace(before)
      }
    }
  }

  /** Change the open drawing's template data and save it straight away. */
  const saveMeta = (next: DrawingMeta): void => {
    const excalidraw = editor.current
    if (!excalidraw || !pathRef.current) return
    setMeta(next)
    pending.current = [excalidraw.getSceneElementsIncludingDeleted(), excalidraw.getAppState(), excalidraw.getFiles()] as unknown as Scene
    lastSaved.current ??= ''
    Promise.resolve(flush()).then(refreshTemplates)
  }

  const reveal = (ids: string[]): void => {
    const excalidraw = editor.current
    if (!excalidraw) return
    excalidraw.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) } })
    excalidraw.scrollToContent(
      excalidraw.getSceneElements().filter((el) => ids.includes(el.id)),
      { fitToViewport: false, animate: true }
    )
  }

  revealRef.current = reveal

  /** Templates get their own icon in the sidebar, and diagrams behind their template a dot. */
  const marks: Record<string, 'template' | 'stale'> = {}
  for (const t of templates?.templates ?? []) marks[t.path] = 'template'
  for (const d of templates?.diagrams ?? []) {
    const t = templates!.templates.find((x) => x.template.id === d.basedOn.template)
    const head = t && latest(t.template)
    if (head && d.basedOn.version < head.version) marks[d.path] = 'stale'
  }

  /** Keep the open file pointed at the right place after it, or a folder above it, moves. */
  const repoint = useCallback((from: string, to: string) => {
    const current = pathRef.current
    if (!current || (current !== from && !current.startsWith(from + '/'))) return
    const path = to + current.slice(from.length)
    pathRef.current = path
    remember(path)
    setDoc((d) => d && { ...d, path })
  }, [])

  /** Close tabs, showing another (or nothing) when the open drawing is among them. A merge closed is deleted. */
  const closeTabs = useCallback(
    (paths: string[], keep?: string) => {
      for (const p of paths) if (isMerged(p)) void api.discardMerged(p).catch(() => undefined)
      const next = tabs.close(paths, keep)
      if (next === null) {
        void flush()
        close()
      } else if (next) void open(next)
    },
    [tabs.close, flush, close, open]
  )

  const run = useCallback(
    async (action: () => Promise<void>) => {
      setError(null)
      try {
        await action()
      } catch (e) {
        fail(e)
      }
      await refresh()
    },
    [fail, refresh]
  )

  const actions = {
    open: (path: string) => (splitRef.current ? splitRef.current.open(path) : open(path)),
    newFile: (parent: string) =>
      run(async () => {
        const path = await api.createFile(parent)
        await refresh()
        await open(path)
        setRenaming(path)
      }),
    newTemplate: (parent: string) =>
      run(async () => {
        const body = JSON.stringify({ type: 'excalidraw', version: 2, source: 'excalidraw-local', elements: [], appState: {}, files: {}, template: newTemplate() }, null, 2)
        const path = await api.createDrawing(parent, 'Untitled template', body)
        await refresh()
        await open(path)
        setRenaming(path)
        refreshTemplates()
      }),
    newFolder: (parent: string) =>
      run(async () => {
        setRenaming(await api.createFolder(parent))
      }),
    rename: (path: string, name: string) =>
      run(async () => {
        setRenaming(null)
        if (!name.trim() || name === nameOf(path)) return
        await flush()
        const renamed = await api.rename(path, name)
        repoint(path, renamed)
        tabs.repoint(path, renamed)
        splitRef.current?.repoint(path, renamed)
      }),
    move: (path: string, folder: string) =>
      run(async () => {
        if (parentOf(path) === folder) return
        await flush()
        const moved = await api.move(path, folder)
        repoint(path, moved)
        tabs.repoint(path, moved)
        splitRef.current?.repoint(path, moved)
      }),
    trash: (node: TreeNode) =>
      run(async () => {
        if (node.type === 'folder' && node.children?.length && !confirm(`Move "${node.name}" and everything in it to the Trash?`)) return
        const current = pathRef.current
        if (current && (current === node.path || current.startsWith(node.path + '/'))) close()
        await api.trash(node.path)
        tabs.drop((p) => tabs.under(p, node.path))
      }),
    reveal: (path: string) => void api.reveal(path).catch(fail),
    startRename: setRenaming,
    merge: () =>
      run(async () => {
        await flush()
        await open(await createMerge(mergeable(tabs.tabs), nameOf))
      }),
    /** Open the traced part of the drawing as its own drawing, one row per step of the call chain. */
    flatten: () =>
      run(async () => {
        const path = pathRef.current
        if (!path) return
        await flush()
        await open(await createFlattened(view.all(), path, nameOf(path), schema?.schema ?? null))
      }),
    /** Redraw a code diagram from its code. Hand edits are replaced, so it asks first. */
    regenerate: () =>
      run(async () => {
        const path = pathRef.current
        if (!path || !confirm('Regenerate this diagram from the code? Changes made by hand are replaced.')) return
        await flush()
        await api.regenerate(path)
      }),
    /** Keep a merge or a flattened trace: move it beside its sources and start naming it. */
    saveMerged: () =>
      run(async () => {
        const path = pathRef.current
        if (!path || !isMerged(path)) return
        if (lit) clearTrace()
        setLit(null)
        await flush()
        const moved = await api.move(path, saveFolderOf(view.all()))
        repoint(path, moved)
        tabs.repoint(path, moved)
        setRenaming(moved)
      }),
    /** Fade everything one source of a merge did not add, or with the same source again, show it all. */
    highlightSource: (source: string) => {
      if (traced) view.revealLayers(false)
      setTraced(null)
      if (lit === source) {
        view.restyle(undim(view.all()))
        setLit(null)
      } else {
        view.restyle(highlight(view.all(), source))
        setLit(source)
      }
    },
    openAt: (path: string, ids: string[]) => {
      if (path === pathRef.current) return reveal(ids)
      revealAfterOpen.current = { path, ids }
      void open(path)
    },
    editSchema: (folder: string) =>
      run(async () => {
        const nearest = await api.getSchema(folder, true)
        const own = nearest?.folder === folder ? nearest.schema : null
        const inherited = own ? (folder ? await api.getSchema(parentOf(folder), true) : null) : nearest
        setSchemaEdit({ folder, initial: own, inherited })
      }),
    openSettings: () => setSettingsOpen('kinds')
  }

  const live = useLive({
    title: doc ? nameOf(doc.path) : '',
    select: (ids) =>
      editor.current?.updateScene({
        appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])), selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.NEVER
      }),
    selected: () => {
      const ids = editor.current?.getAppState().selectedElementIds ?? {}
      return Object.keys(ids).filter((id) => ids[id])
    },
    all: view.all,
    replace: view.replace
  })
  // Excalidraw caches its top-right buttons, so the Live button reaches the session through a ref.
  const liveToggle = useRef<() => void>(() => undefined)
  liveToggle.current = () => (live.state.on ? live.end() : void live.start())

  const editorArea = (
        <div className="editor">
          {doc?.page ? (
            // Sandboxed without same-origin: a page can run scripts and load its own files,
            // but cannot reach this app, its storage or the drawings.
            <>
            {!panel && !pane && (
              <button className="present-button icon-only page-chat-toggle" title="Show the right panel (⌘I, ⌘J)" onClick={() => showPanel('toggle')}>
                <Icon name="panelRight" />
              </button>
            )}
            <iframe
              key={doc.id}
              className="page"
              title={nameOf(doc.path)}
              src={pageUrl(doc.path)}
              sandbox="allow-scripts allow-popups allow-forms"
            />
            </>
          ) : doc && library ? (
            <Excalidraw
              key={doc.id}
              name={nameOf(doc.path)}
              theme={theme}
              handleKeyboardGlobally
              excalidrawAPI={(api) => (editor.current = api)}
              renderTopRightUI={() => (
                <>
                  {/* Always shown: Excalidraw caches this row and does not redraw it when the
                      panel opens or closes, so a button that came and went would get stuck. */}
                  {!pane && (
                    <button className="present-button icon-only" title="Show or hide properties and chat (⌘I, ⌘J)" onClick={() => showPanel('toggle')}>
                      <Icon name="panelRight" />
                    </button>
                  )}
                  <button
                    className="present-button icon-only"
                    title="Fit the whole drawing on screen (Shift+1)"
                    onClick={() =>
                      editor.current?.scrollToContent(undefined, {
                        fitToViewport: true,
                        viewportZoomFactor: FIT_ZOOM_FACTOR,
                        animate: true
                      })
                    }
                  >
                    <Icon name="fit" />
                  </button>
                  <button className="present-button" title="Talk through a system and have it drawn as you speak" onClick={() => liveToggle.current()}>
                    <Icon name="mic" />
                    Live
                  </button>
                  <button
                    className="present-button"
                    title="Present the frames as slides in a second window"
                    onClick={() => pathRef.current && startPresenting(pathRef.current, flush)}
                  >
                    <Icon name="present" />
                    Present
                  </button>
                </>
              )}
              initialData={{ ...doc.data, libraryItems: library }}
              onChange={onChange}
              onLibraryChange={onLibraryChange}
            />
          ) : (
            <div className="empty">
              <p>No drawing open</p>
              <button onClick={() => actions.newFile('')}>New drawing</button>
            </div>
          )}
          {doc && !doc.page && <CodeLinks editor={editor} />}
          {doc && !doc.page && <LiveBar state={live.state} onStop={live.end} onDismiss={live.dismiss} onEdit={live.edit} onStrike={live.strike} />}
        </div>
  )
  const { area: splitArea, control: splitControl } = useSplit({
    enabled: !pane,
    mainPath: doc?.path ?? null,
    openMain: (path) => void open(path),
    children: editorArea
  })
  splitRef.current = pane ? null : splitControl
  usePaneBridge(Boolean(pane), doc?.path ?? null, open, repoint)

  return (
    <div className="app">
      {sidebarOpen && !pane && (
        <Sidebar tree={tree} marks={marks} current={doc?.path ?? null} second={splitControl.sidePath} renaming={renaming} error={error} actions={actions} onCollapse={toggleSidebar} />
      )}
      {sidebarOpen && !pane && (
        <Resizer variable="--sidebar-width" side="left" fallback={248} min={180} max={520} />
      )}
      <main className="canvas">
        {pane ? null : sidebarOpen && !tabs.tabs.length ? (
          <div className="drag-strip" />
        ) : (
          // With the sidebar gone the traffic lights need room in the tab strip, or they
          // would sit on top of Excalidraw's menu button.
          <EditorTabs
            tabs={tabs.tabs}
            current={doc?.path ?? null}
            nameOf={nameOf}
            onOpen={(path) => void open(path)}
            onClose={closeTabs}
            trail={
              mergeable(tabs.tabs).length >= 2 ? (
                <button className="plain-button merge-button" title="Combine every open drawing into one" onClick={actions.merge}>
                  Merge
                </button>
              ) : undefined
            }
            lead={
              sidebarOpen ? undefined : (
                <button className="icon-button editor-tabs-lead" title="Show sidebar (⌘\)" onClick={toggleSidebar}>
                  <Icon name="sidebar" />
                </button>
              )
            }
          />
        )}
        {pane ? editorArea : splitArea}
        {slide && (
          <div className="presenter-bar">
            <button className="icon-button" title="Previous slide (Page Up)" onClick={() => slideCommand('prev')}>
              <Icon name="previous" />
            </button>
            <span className="presenter-count">
              {slide.index + 1} / {slide.count}
            </span>
            <button className="icon-button" title="Next slide (Page Down)" onClick={() => slideCommand('next')}>
              <Icon name="chevron" />
            </button>
            <button className="presenter-stop" onClick={api.closePresentation}>
              Stop
            </button>
          </div>
        )}
      </main>
      {panel && !pane && <Resizer variable="--panel-width" side="right" fallback={360} min={280} max={720} />}
      {/* Kept mounted while collapsed, so a conversation or a reply in progress survives. */}
      <aside className="right-panel" hidden={!panel || Boolean(pane)}>
        <header className="panel-header">
          <div className="file-tabs">
            <button className={panel === 'properties' ? 'file-tab selected' : 'file-tab'} title="Properties (⌘I)" onClick={() => showPanel('properties')}>
              Properties
            </button>
            <button className={panel === 'chat' ? 'file-tab selected' : 'file-tab'} title="Chat (⌘J)" onClick={() => showPanel('chat')}>
              Chat
            </button>
          </div>
          <span className="spacer" />
          <button className="icon-button" title="Hide the panel" onClick={() => showPanel(null)}>
            <Icon name="panelRight" />
          </button>
        </header>
        <div className="panel-body" hidden={panel !== 'properties'}>
          {(view.inputs.length > 0 || view.layers.length > 0 || (doc && isMerged(doc.path))) && doc && !doc.page && (
            <section className="view-controls">
              {isMerged(doc.path) && (
                <div className="layer-chips merge-row">
                  {sourcesOf(view.all()).length > 0 && <span className="view-label">Highlight</span>}
                  {sourcesOf(view.all()).map((source) => (
                    <button key={source} className={lit === source ? 'layer-chip source-chip on' : 'layer-chip source-chip'} title={`Fade what ${source} did not add`} onClick={() => actions.highlightSource(source)}>
                      {source}
                    </button>
                  ))}
                  <span className="spacer" />
                  <button className="plain-button" title="Keep this merge beside the drawings it was made from" onClick={actions.saveMerged}>
                    Save
                  </button>
                </div>
              )}
              {view.inputs.map((input) => (
                <label key={input.name} className="input-field">
                  <span>{input.name}</span>
                  <select value={view.selection[input.name]} onChange={(e) => choose(input.name, e.target.value)}>
                    {input.options.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                </label>
              ))}
              {view.layers.length > 0 && (
                <div className="layer-chips">
                  {view.layers.map((layer) => {
                    const on = !view.hiddenLayers.includes(layer)
                    return (
                      <button
                        key={layer}
                        className={on ? 'layer-chip on' : 'layer-chip'}
                        title={on ? `Hide the ${layer} layer` : `Show the ${layer} layer`}
                        onClick={() => view.toggleLayer(layer)}
                      >
                        {layer}
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          )}
          {doc && !doc.page && (
            <DrawingTools
              status={traced}
              canTrace={onScreen(picked.ids).length > 0}
              onTrace={traceFrom}
              onFocus={focusOn}
              onClear={clearTrace}
              arrowStyle={arrowStyleOf(view.all())}
              canBand={!!schema?.schema.types.length}
              onFlatten={traced?.startsWith('Call') ? actions.flatten : undefined}
              onRegenerate={canRegenerate && doc && !isMerged(doc.path) && view.all().some((el) => sourceOf(el)) ? actions.regenerate : undefined}
              layout={layoutOf(view.all())}
              onArrowStyle={arrowStyle}
              onLayout={layout}
            />
          )}
          {doc && !doc.page && (
            <TemplatePanel
              path={doc.path}
              meta={drawingMeta}
              index={templates}
              idle={onScreen(picked.ids).length === 0}
              elements={view.all}
              replace={view.replace}
              saveMeta={saveMeta}
              reveal={reveal}
              open={(path) => void open(path)}
              onError={fail}
            />
          )}
          {doc && !doc.page && onScreen(picked.ids).length > 0 ? (
            <Inspector ids={onScreen(picked.ids)} zoom={picked.zoom} layers={view.layers} types={schema?.schema.types ?? []} all={view.all} replace={view.replace} />
          ) : (
            <p className="hint panel-hint">
              {doc?.page ? 'Pages have no properties here.' : 'Select something on the canvas to set its layer, when it appears, or the code it stands for.'}
            </p>
          )}
        </div>
        <div className="panel-body" hidden={panel !== 'chat'}>
          <ChatPanel fileKey={doc?.path ?? null} context={chatContext} onEdit={applyEdit} onOpenSettings={() => setSettingsOpen('models')} />
        </div>
      </aside>
      {schemaEdit && (
        <SchemaDialog
          folder={schemaEdit.folder}
          initial={schemaEdit.initial}
          inherited={schemaEdit.inherited}
          onClose={() => setSchemaEdit(null)}
          onSave={(next) =>
            run(async () => {
              setSchemaEdit(null)
              await api.setSchema(schemaEdit.folder, next)
              loadSchema()
            })
          }
        />
      )}
      {settingsOpen && <SettingsDialog initialTab={settingsOpen} onClose={() => setSettingsOpen(null)} />}
    </div>
  )
}

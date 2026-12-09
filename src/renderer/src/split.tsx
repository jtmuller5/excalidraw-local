import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'

// Two drawings side by side, like Edge's split screen: drag a file from the sidebar to
// the left or right edge of the canvas. The right-hand pane is this same app loaded in a
// frame with `?pane=<path>`, so it saves, reloads and edits exactly like the main one.
// The two talk by postMessage: the pane reports what it shows and when it is clicked,
// and is told what to open.

/** Set on a sidebar drag of a file (not a folder), so the canvas knows it may split. */
export const FILE_DRAG_TYPE = 'application/x-excalidraw-local-file'
const SPLIT_KEY = 'split'
// How much of each side counts as "the edge" when dropping.
const EDGE = 0.22
const MIN_RATIO = 0.2
const MAX_RATIO = 0.8

export type PaneMessage =
  | { type: 'pane-path'; path: string | null }
  | { type: 'pane-focus' }
  | { type: 'open'; path: string }
  | { type: 'repoint'; from: string; to: string }
type Split = { path: string; ratio: number }
type Zone = 'left' | 'right' | 'main' | 'side'

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.\w+$/, '')
const isFileDrag = (e: DragEvent): boolean => e.dataTransfer.types.includes(FILE_DRAG_TYPE)

function readSplit(): Split | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SPLIT_KEY) ?? 'null')
    return saved && typeof saved.path === 'string' ? { path: saved.path, ratio: Number(saved.ratio) || 0.5 } : null
  } catch {
    return null
  }
}

/** The page URL with the pane query, so it works the same in dev and in the built app. */
const paneUrl = (path: string): string => `${location.origin}${location.pathname}?pane=${encodeURIComponent(path)}`

type Props = {
  /** Off in the pane itself, which never splits again. */
  enabled: boolean
  mainPath: string | null
  /** Open a drawing in the main pane. */
  openMain(path: string): void
  children: ReactNode
}

export type SplitControl = {
  /** Open a drawing in whichever pane was used last. */
  open(path: string): void
  /** The drawing in the right-hand pane, if the window is split. */
  sidePath: string | null
  /** A file or folder was renamed or moved: follow it if the pane shows it. */
  repoint(from: string, to: string): void
}

/**
 * The editor area, split or not. Returns the area and a control the sidebar uses to
 * open files in the right pane.
 */
export function useSplit({ enabled, mainPath, openMain, children }: Props): { area: ReactNode; control: SplitControl } {
  const [split, setSplit] = useState<Split | null>(() => (enabled ? readSplit() : null))
  // The frame's first address. Later files go to it by message, so it never reloads.
  const [frameSrc, setFrameSrc] = useState<string | null>(() => (split ? paneUrl(split.path) : null))
  const [focused, setFocused] = useState<'main' | 'side'>('main')
  const [fileDrag, setFileDrag] = useState(false)
  const [resizing, setResizing] = useState(false)
  const [zone, setZone] = useState<Zone | null>(null)
  const area = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    if (enabled) localStorage.setItem(SPLIT_KEY, JSON.stringify(split))
  }, [enabled, split])

  const close = useCallback(() => {
    setSplit(null)
    setFrameSrc(null)
    setFocused('main')
  }, [])

  // What the pane reports: the file it shows (after a rename, or none once it closes), and clicks.
  useEffect(() => {
    const onMessage = (e: MessageEvent<PaneMessage>): void => {
      if (!frame.current || e.source !== frame.current.contentWindow) return
      if (e.data?.type === 'pane-focus') setFocused('side')
      else if (e.data?.type === 'pane-path') {
        const path = e.data.path
        if (path) setSplit((s) => (s ? { ...s, path } : s))
        else close()
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [close])

  // While a file is dragged, the frame must not swallow the drag, or no edge can light up.
  useEffect(() => {
    const start = (e: globalThis.DragEvent): void => {
      if (e.dataTransfer?.types.includes(FILE_DRAG_TYPE)) setFileDrag(true)
    }
    const end = (): void => {
      setFileDrag(false)
      setZone(null)
    }
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end)
    document.addEventListener('drop', end)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end)
      document.removeEventListener('drop', end)
    }
  }, [])

  const openSide = useCallback(
    (path: string) => {
      if (split && frameSrc) {
        frame.current?.contentWindow?.postMessage({ type: 'open', path } satisfies PaneMessage, '*')
        setSplit({ ...split, path })
      } else {
        setSplit({ path, ratio: split?.ratio ?? 0.5 })
        setFrameSrc(paneUrl(path))
      }
    },
    [split, frameSrc]
  )

  const open = useCallback(
    (path: string) => {
      if (split && focused === 'side') {
        if (path !== mainPath) openSide(path)
      } else if (path !== split?.path) openMain(path)
    },
    [split, focused, mainPath, openMain, openSide]
  )

  /** Which drop zone a point is in: an edge to split, or the middle of a pane to replace it. */
  const zoneAt = (clientX: number): Zone => {
    const rect = area.current!.getBoundingClientRect()
    const x = (clientX - rect.left) / rect.width
    if (x < EDGE) return 'left'
    if (x > 1 - EDGE) return 'right'
    return split && x > split.ratio ? 'side' : 'main'
  }

  const drop = (path: string, where: Zone): void => {
    if (where === 'right' || where === 'side') {
      if (path !== mainPath) openSide(path)
      setFocused('side')
    } else if (where === 'left') {
      if (path === mainPath) return
      // The new file takes the left; what was there moves right.
      const previous = mainPath
      openMain(path)
      if (previous && previous !== split?.path) openSide(previous)
      else if (path === split?.path) close()
      setFocused('main')
    } else {
      if (path !== split?.path) openMain(path)
      setFocused('main')
    }
  }

  const startResize = (e: React.PointerEvent): void => {
    e.preventDefault()
    setResizing(true)
    const move = (m: PointerEvent): void => {
      const rect = area.current!.getBoundingClientRect()
      const ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, (m.clientX - rect.left) / rect.width))
      setSplit((s) => (s ? { ...s, ratio } : s))
    }
    const up = (): void => {
      setResizing(false)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const ratio = split?.ratio ?? 1
  const header = (path: string | null, which: 'main' | 'side', onClose: () => void): ReactNode => (
    <header className={`pane-header${focused === which ? ' focused' : ''}`}>
      <span className="pane-name">{path ? nameOf(path) : 'Nothing open'}</span>
      <button className="pane-close" title="Close this side" onClick={onClose}>
        ×
      </button>
    </header>
  )

  const element = (
    <div
      ref={area}
      className={`panes${resizing ? ' resizing' : ''}`}
      onDragOverCapture={(e) => {
        if (!isFileDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        setZone(zoneAt(e.clientX))
      }}
      onDragLeave={(e) => {
        if (!area.current?.contains(e.relatedTarget as Node | null)) setZone(null)
      }}
      onDropCapture={(e) => {
        if (!isFileDrag(e)) return
        e.preventDefault()
        e.stopPropagation()
        const path = e.dataTransfer.getData(FILE_DRAG_TYPE)
        const where = zoneAt(e.clientX)
        setZone(null)
        setFileDrag(false)
        if (path) drop(path, where)
      }}
    >
      <div className="main-pane" style={{ flexBasis: `${ratio * 100}%` }} onPointerDownCapture={() => setFocused('main')}>
        {split && header(mainPath, 'main', () => {
          openMain(split.path)
          close()
        })}
        {children}
      </div>
      {split && frameSrc && (
        <>
          <div className="split-divider" onPointerDown={startResize} title="Drag to resize" />
          <div className="side-pane" style={{ flexBasis: `${(1 - ratio) * 100}%` }}>
            {header(split.path, 'side', close)}
            <iframe ref={frame} className="pane-frame" title={nameOf(split.path)} src={frameSrc} style={{ pointerEvents: fileDrag || resizing ? 'none' : undefined }} />
          </div>
        </>
      )}
      {fileDrag && (
        <div className="drop-zones">
          <div className={`drop-zone left${zone === 'left' ? ' on' : ''}`}>{zone === 'left' && <span>Open on the left</span>}</div>
          <div className={`drop-zone right${zone === 'right' ? ' on' : ''}`}>{zone === 'right' && <span>Open on the right</span>}</div>
        </div>
      )}
    </div>
  )

  const repoint = useCallback(
    (from: string, to: string) => {
      const path = split?.path
      if (!path || (path !== from && !path.startsWith(from + '/'))) return
      frame.current?.contentWindow?.postMessage({ type: 'repoint', from, to } satisfies PaneMessage, '*')
      setSplit({ ...split, path: to + path.slice(from.length) })
    },
    [split]
  )

  return { area: element, control: { open, sidePath: split?.path ?? null, repoint } }
}

/** In the pane itself: tell the window what it shows, when it is clicked, and take files to open. */
export function usePaneBridge(enabled: boolean, path: string | null, open: (path: string) => void, repoint: (from: string, to: string) => void): void {
  // Nothing is open until the first file loads; only a file closing later empties the pane.
  const shown = useRef(false)
  useEffect(() => {
    if (!enabled || (!path && !shown.current)) return
    shown.current = Boolean(path)
    window.parent.postMessage({ type: 'pane-path', path } satisfies PaneMessage, '*')
  }, [enabled, path])

  useEffect(() => {
    if (!enabled) return
    const onMessage = (e: MessageEvent<PaneMessage>): void => {
      if (e.source !== window.parent) return
      if (e.data?.type === 'open') open(e.data.path)
      else if (e.data?.type === 'repoint') repoint(e.data.from, e.data.to)
    }
    const onPointer = (): void => window.parent.postMessage({ type: 'pane-focus' } satisfies PaneMessage, '*')
    window.addEventListener('message', onMessage)
    window.addEventListener('pointerdown', onPointer, true)
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('pointerdown', onPointer, true)
    }
  }, [enabled, open, repoint])
}

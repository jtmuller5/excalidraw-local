import { useCallback, useEffect, useRef, useState } from 'react'
import { Excalidraw } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI, ExcalidrawInitialDataState } from '@excalidraw/excalidraw/types'
import type { SlideCommand } from '../../shared'
import { loadSettings, normalizeKey } from './settings'
import { slides } from './slides'
import { inputsOf, isSelectionKey, loadHiddenLayers, loadSelection, split, tagLabels } from './inputs'

const api = window.api
const SLIDE_MS = 450
const NEXT_KEYS = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter']
const PREV_KEYS = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']
// Ways of changing a drawing that do not go through a key press.
const BLOCKED_EVENTS = ['contextmenu', 'paste', 'cut', 'drop']
// Slides show the frame's contents only, not the frame itself.
const FRAME_RENDERING = { enabled: true, clip: true, name: false, outline: false }

/** The drawing as the editor currently shows it: only the parts its inputs select. */
async function read(path: string): Promise<ExcalidrawInitialDataState> {
  const data = JSON.parse(await api.read(path))
  const elements = tagLabels(data.elements ?? [])
  // Slides follow the editor's inputs and layers. Zoom thresholds are for reading the
  // canvas, so a slide shows everything in its frame.
  const view = { selection: loadSelection(path, inputsOf(elements)), hiddenLayers: loadHiddenLayers(path), zoom: null }
  return { ...data, elements: split(elements, view).shown }
}

/** The presentation window: one frame of a drawing at a time. Nothing done here is saved. */
export function Presentation({ path, first }: { path: string; first: number }) {
  const [data, setData] = useState<ExcalidrawInitialDataState | null>(null)
  const [editor, setEditor] = useState<ExcalidrawImperativeAPI | null>(null)
  const [counter, setCounter] = useState('')
  const index = useRef(first)

  useEffect(() => {
    read(path).then(setData, () => window.close())
  }, [path])

  const show = useCallback(
    (target: number, animate = true) => {
      if (!editor) return
      const frames = slides(editor)
      if (!frames.length) return
      index.current = Math.max(0, Math.min(target, frames.length - 1))
      editor.scrollToContent(frames[index.current], {
        fitToViewport: true,
        viewportZoomFactor: 1,
        animate,
        duration: SLIDE_MS
      })
      setCounter(`${index.current + 1} / ${frames.length}`)
      api.reportSlide({ index: index.current, count: frames.length })
    },
    [editor]
  )

  useEffect(() => {
    if (!editor) return
    editor.updateScene({ appState: { frameRendering: FRAME_RENDERING } })
    const fit = (): void => show(index.current, false)
    const frame = requestAnimationFrame(fit)

    const run = (command: SlideCommand): void => show(index.current + (command === 'next' ? 1 : -1))
    const onKey = (e: KeyboardEvent): void => {
      // Read on every press, so a change made in the editor's settings applies at once.
      const { prevSlideKey, nextSlideKey } = loadSettings()
      const key = normalizeKey(e.key)
      // Cmd and Ctrl combinations are left for the app menu (Cmd+W) but kept from Excalidraw.
      if (e.metaKey || e.ctrlKey) return e.stopPropagation()
      if (key === 'Escape') window.close()
      else if (NEXT_KEYS.includes(key) || key === nextSlideKey) run('next')
      else if (PREV_KEYS.includes(key) || key === prevSlideKey) run('prev')
      else if (e.key === 'Home') show(0)
      else if (e.key === 'End') show(Number.MAX_SAFE_INTEGER)
      // No key reaches Excalidraw, so nothing typed here can change the slides.
      e.preventDefault()
      e.stopPropagation()
    }
    const block = (e: Event): void => {
      e.preventDefault()
      e.stopPropagation()
    }
    // Edits made in the editor window reach the file within a second: show them live.
    const refresh = async (): Promise<void> => {
      try {
        const next = await read(path)
        if (next.files) editor.addFiles(Object.values(next.files))
        editor.updateScene({ elements: next.elements ?? [] })
        fit()
      } catch (e) {
        // Most often a read that raced the editor's write. The next save brings it up to date.
        console.warn('Could not refresh the slides:', e)
      }
    }
    const unwatch = api.onChanged((paths) => paths.includes(path) && refresh())
    // Switching an input in the editor changes what the slides show too.
    const onStorage = (e: StorageEvent): void => {
      if (isSelectionKey(e.key, path)) refresh()
    }
    window.addEventListener('storage', onStorage)
    const uncommand = api.onSlideCommand(run)
    window.addEventListener('keydown', onKey, true)
    for (const type of BLOCKED_EVENTS) window.addEventListener(type, block, true)
    window.addEventListener('resize', fit)
    return () => {
      for (const type of BLOCKED_EVENTS) window.removeEventListener(type, block, true)
      cancelAnimationFrame(frame)
      unwatch()
      uncommand()
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', fit)
    }
  }, [editor, path, show])

  if (!data) return null
  return (
    <div className="app presenting">
      <main className="canvas">
        <div className="drag-strip" />
        <div className="editor">
          <Excalidraw
            excalidrawAPI={setEditor}
            // Dragging draws with the laser pointer. Excalidraw 0.18 always pans in view
            // mode, so this is a normal editor locked down instead: the laser is the only
            // tool, its UI is hidden by CSS, and keys and the context menu are swallowed.
            // Excalidraw falls back to its default tool whenever a scene loads, so re-assert it.
            onChange={(_elements, appState) => {
              if (appState.activeTool.type !== 'laser') editor?.setActiveTool({ type: 'laser' })
            }}
            initialData={{
              elements: data.elements,
              files: data.files,
              appState: { viewBackgroundColor: data.appState?.viewBackgroundColor }
            }}
          />
        </div>
        <div className="slide-counter">{counter}</div>
      </main>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import { sceneCoordsToViewportCoords, viewportCoordsToSceneCoords } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import { area, contains, linkedAt, linkOwner, openSource, sourceOf } from './codeLink'

type Box = { id: string; left: number; top: number; width: number; height: number; hot: boolean }

const held = (e: KeyboardEvent | PointerEvent): boolean => e.ctrlKey || e.metaKey

/** The element a click at a scene point lands on: the smallest shape or label holding it. */
function hit(x: number, y: number, scene: readonly ExcalidrawElement[]): ExcalidrawElement | null {
  let best: ExcalidrawElement | null = null
  for (const el of scene) {
    if (el.isDeleted || el.type === 'arrow' || el.type === 'line' || !contains(el, x, y)) continue
    if (!best || area(el) < area(best)) best = el
  }
  return best
}

/**
 * Code links on the canvas. ⌘/Ctrl+click on a shape, or on a label laid over one, opens
 * the file it is defined in. While ⌘/Ctrl is held, every linked shape is outlined, the one
 * under the pointer strongly: it is the one a click opens.
 */
export function CodeLinks({ editor }: { editor: MutableRefObject<ExcalidrawImperativeAPI | null> }) {
  const overlay = useRef<HTMLDivElement>(null)
  const pointer = useRef({ x: -1, y: -1 })
  const [on, setOn] = useState(false)
  const [boxes, setBoxes] = useState<Box[]>([])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => setOn(held(e))
    const off = (): void => setOn(false)
    const onMove = (e: PointerEvent): void => {
      pointer.current = { x: e.clientX, y: e.clientY }
      // A modifier pressed while another window had focus arrives with the pointer.
      setOn(held(e))
    }
    const onDown = (e: PointerEvent): void => {
      const excalidraw = editor.current
      if (!held(e) || e.button !== 0 || !excalidraw || !(e.target instanceof HTMLCanvasElement)) return
      if (!overlay.current?.parentElement?.contains(e.target)) return
      const state = excalidraw.getAppState()
      const { x, y } = viewportCoordsToSceneCoords({ clientX: e.clientX, clientY: e.clientY }, state)
      const scene = excalidraw.getSceneElements()
      const target = hit(x, y, scene)
      const owner = (target && linkOwner(target, scene)) ?? linkedAt(x, y, scene)
      const source = owner && sourceOf(owner)
      if (!source) return
      // Excalidraw would otherwise select (or deep-select) what was clicked.
      e.preventDefault()
      e.stopPropagation()
      openSource(source)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', off)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', off)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [editor])

  // While held, follow pan and zoom every frame.
  useEffect(() => {
    if (!on) {
      setBoxes([])
      return
    }
    let frame = 0
    const draw = (): void => {
      frame = requestAnimationFrame(draw)
      const excalidraw = editor.current
      const origin = overlay.current?.getBoundingClientRect()
      if (!excalidraw || !origin) return
      const state = excalidraw.getAppState()
      const scene = excalidraw.getSceneElements()
      const at = viewportCoordsToSceneCoords({ clientX: pointer.current.x, clientY: pointer.current.y }, state)
      const hot = linkedAt(at.x, at.y, scene)
      const next: Box[] = []
      for (const el of scene) {
        if (el.type === 'arrow' || el.type === 'text' || !sourceOf(el)) continue
        const corner = sceneCoordsToViewportCoords({ sceneX: el.x, sceneY: el.y }, state)
        next.push({
          id: el.id,
          left: corner.x - origin.left,
          top: corner.y - origin.top,
          width: el.width * state.zoom.value,
          height: el.height * state.zoom.value,
          hot: el.id === hot?.id
        })
      }
      setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [on, editor])

  return (
    <div ref={overlay} className="code-link-highlights">
      {boxes.map((b) => (
        <div key={b.id} className={b.hot ? 'code-link-highlight hot' : 'code-link-highlight'} style={{ left: b.left, top: b.top, width: b.width, height: b.height }} />
      ))}
    </div>
  )
}

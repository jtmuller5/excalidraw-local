import { useCallback, useEffect, useState } from 'react'
import type { RefObject } from 'react'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { SlideState } from '../../shared'
import { slides } from './slides'

const api = window.api

/**
 * The editor's side of a presentation. The slides play in a second window (see
 * Presentation.tsx) so this one stays a normal, editable view of the whole drawing.
 */
export function usePresentation(editor: RefObject<ExcalidrawImperativeAPI | null>) {
  const [slide, setSlide] = useState<SlideState | null>(null)

  useEffect(() => api.onSlideState(setSlide), [])

  /** `save` must put the drawing on disk first: the presentation window reads the file. */
  const start = useCallback(
    async (path: string, save: () => Promise<void> | void) => {
      const excalidraw = editor.current
      if (!excalidraw) return
      const frames = slides(excalidraw)
      if (!frames.length) {
        excalidraw.setToast({ message: 'Draw a frame (press F) around each part you want as a slide.', closable: true })
        return
      }
      await save()
      // Start from the selected frame, if there is one.
      const { selectedElementIds } = excalidraw.getAppState()
      const selected = frames.findIndex((frame) => selectedElementIds[frame.id])
      await api.openPresentation(path, Math.max(0, selected))
    },
    [editor]
  )

  const presenting = slide !== null

  // A clicker sends Page Up and Page Down, so those drive the slides from this window too.
  // The arrow keys stay with the editor here; they work in the presentation window.
  useEffect(() => {
    if (!presenting) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'PageDown' && e.key !== 'PageUp') return
      e.preventDefault()
      e.stopPropagation()
      api.slideCommand(e.key === 'PageDown' ? 'next' : 'prev')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [presenting])

  return { slide, start, command: api.slideCommand }
}

import { useCallback, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { CaptureUpdateAction } from '@excalidraw/excalidraw'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { inputsOf, layersOf, loadHiddenLayers, loadSelection, merge, saveHiddenLayers, saveSelection, split, tagLabels } from './inputs'
import type { Input, Selection, View } from './inputs'

/**
 * What the open drawing shows: its inputs, layers and zoom thresholds. Elements the view
 * hides are kept out of the editor entirely, held here, so they cannot be edited by
 * accident or stretch "fit to screen", and are merged back in whenever the file is saved.
 */
export function useDrawingView(editor: RefObject<ExcalidrawImperativeAPI | null>, pathRef: RefObject<string | null>) {
  const hidden = useRef<readonly ExcalidrawElement[]>([])
  const [inputs, setInputs] = useState<Input[]>([])
  const [layers, setLayers] = useState<string[]>([])
  const [selection, setSelection] = useState<Selection>({})
  const [hiddenLayers, setHiddenLayers] = useState<string[]>([])
  const view = useRef<View>({ selection: {}, hiddenLayers: [], zoom: null })
  // While a trace is on every layer shows, so switched-off layers leave no gaps in it. The
  // layer switches keep their state and apply again when the trace ends.
  const revealing = useRef(false)
  const shownBy = (v: View): View => (revealing.current ? { ...v, hiddenLayers: [] } : v)

  const remember = (elements: readonly ExcalidrawElement[], next: View): ExcalidrawElement[] => {
    const { shown, hidden: held } = split(elements, shownBy(next))
    hidden.current = held
    view.current = next
    setInputs(inputsOf(elements))
    setLayers(layersOf(elements))
    setSelection(next.selection)
    setHiddenLayers(next.hiddenLayers)
    return shown
  }

  /** A freshly opened drawing. Returns the elements to hand the editor. */
  const open = useCallback((path: string, raw: readonly ExcalidrawElement[], zoom: number | null): ExcalidrawElement[] => {
    const elements = tagLabels(raw)
    revealing.current = false
    return remember(elements, { selection: loadSelection(path, inputsOf(elements)), hiddenLayers: loadHiddenLayers(path), zoom })
  }, [])

  const clear = useCallback(() => {
    hidden.current = []
    setInputs([])
    setLayers([])
  }, [])

  /** Every element of the drawing, on screen or held back. */
  const all = useCallback(
    (): ExcalidrawElement[] => merge(editor.current?.getSceneElementsIncludingDeleted() ?? [], hidden.current),
    [editor]
  )

  /**
   * Put the drawing on screen under a view. `undoable` makes it one undo step (a content
   * change); otherwise history is untouched or, when the visible set changes because of
   * a choice, cleared so undo cannot resurrect what that choice put away.
   */
  const apply = useCallback(
    (elements: readonly ExcalidrawElement[], next: View, mode: 'undoable' | 'switch' | 'quiet') => {
      const excalidraw = editor.current
      if (!excalidraw) return
      const shown = remember(tagLabels(elements), next)
      excalidraw.updateScene({
        elements: shown,
        captureUpdate: mode === 'undoable' ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER
      })
      if (mode === 'switch') excalidraw.history.clear()
    },
    [editor]
  )

  const choose = useCallback(
    (name: string, value: string) => {
      const path = pathRef.current
      if (!path) return
      const next = { ...view.current, selection: { ...view.current.selection, [name]: value } }
      saveSelection(path, next.selection)
      apply(all(), next, 'switch')
    },
    [all, apply, pathRef]
  )

  const toggleLayer = useCallback(
    (layer: string) => {
      const path = pathRef.current
      if (!path) return
      const off = view.current.hiddenLayers
      const hiddenNext = off.includes(layer) ? off.filter((l) => l !== layer) : [...off, layer]
      saveHiddenLayers(path, hiddenNext)
      apply(all(), { ...view.current, hiddenLayers: hiddenNext }, 'switch')
    },
    [all, apply, pathRef]
  )

  /** Called on every editor change: elements with a zoom threshold come and go. */
  const zoomTo = useCallback(
    (zoom: number) => {
      if (zoom === view.current.zoom) return
      const elements = all()
      const next = { ...view.current, zoom }
      const before = new Set(hidden.current.map((el) => el.id))
      const after = split(elements, shownBy(next)).hidden
      view.current = next
      if (after.length === before.size && after.every((el) => before.has(el.id))) return
      apply(elements, next, 'quiet')
    },
    [all, apply]
  )

  /** Replace the whole drawing, for example with a chat edit or its undo. */
  const replace = useCallback(
    (elements: readonly ExcalidrawElement[]) => {
      const path = pathRef.current
      if (!path) return
      const tagged = tagLabels(elements)
      apply(tagged, { ...view.current, selection: loadSelection(path, inputsOf(tagged)) }, 'undoable')
    },
    [apply, pathRef]
  )

  /** Restyle what is on screen without an undo step: a trace fading and tinting. */
  const restyle = useCallback((elements: readonly ExcalidrawElement[]) => apply(elements, view.current, 'quiet'), [apply])

  /** Show every layer (while a trace is on), or go back to the layer switches. */
  const revealLayers = useCallback(
    (on: boolean) => {
      if (revealing.current === on) return
      revealing.current = on
      apply(all(), view.current, 'quiet')
    },
    [all, apply]
  )

  return { restyle, revealLayers, hidden, inputs, layers, selection, hiddenLayers, open, clear, all, choose, toggleLayer, zoomTo, replace }
}

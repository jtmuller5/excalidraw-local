import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'

export type Frame = ReturnType<ExcalidrawImperativeAPI['getSceneElements']>[number] & { name?: string | null }

/**
 * Slides are the drawing's frames. Named frames come first in name order ("1 Intro",
 * "2 Problem"); frames left unnamed keep the order they were created in.
 */
export function slides(api: ExcalidrawImperativeAPI): Frame[] {
  const frames = api.getSceneElements().filter((el) => el.type === 'frame') as Frame[]
  const order = new Map(frames.map((frame, i) => [frame.id, i]))
  return frames.sort((a, b) => {
    if (!a.name || !b.name) return (a.name ? 0 : 1) - (b.name ? 0 : 1) || order.get(a.id)! - order.get(b.id)!
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
}

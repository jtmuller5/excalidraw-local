import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'

// Complete elements made without Excalidraw's runtime, so pure modules (layout, merge,
// flatten) can add shapes and stay testable under Node. The app passes what they return
// through Excalidraw's restore, which measures text and repairs bindings.

type El = ExcalidrawElement
type Extra = Record<string, unknown>

const nonce = (): number => Math.floor(Math.random() * 2 ** 31)

function base(id: string, type: string, x: number, y: number, width: number, height: number, extra: Extra): El {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 1,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: nonce(),
    version: 1,
    versionNonce: nonce(),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    ...extra
  } as unknown as El
}

export const rect = (id: string, x: number, y: number, width: number, height: number, extra: Extra = {}): El =>
  base(id, 'rectangle', x, y, width, height, extra)

const FONT_SIZE = 16
/** A rough width for text before Excalidraw measures it. */
export const textWidth = (text: string, size = FONT_SIZE): number => Math.max(...text.split('\n').map((l) => l.length)) * size * 0.6

export function text(id: string, x: number, y: number, value: string, extra: Extra = {}): El {
  const size = (extra.fontSize as number | undefined) ?? FONT_SIZE
  const lines = value.split('\n').length
  return base(id, 'text', x, y, textWidth(value, size), lines * size * 1.25, {
    text: value,
    originalText: value,
    fontSize: size,
    fontFamily: 5,
    textAlign: 'left',
    verticalAlign: 'top',
    containerId: null,
    lineHeight: 1.25,
    autoResize: true,
    ...extra
  })
}

export function arrow(id: string, from: string, to: string, extra: Extra = {}): El {
  return base(id, 'arrow', 0, 0, 1, 1, {
    points: [
      [0, 0],
      [1, 1]
    ],
    startBinding: { elementId: from, focus: 0, gap: 6 },
    endBinding: { elementId: to, focus: 0, gap: 6 },
    startArrowhead: null,
    endArrowhead: 'arrow',
    elbowed: false,
    lastCommittedPoint: null,
    ...extra
  })
}

/** A changed copy of an element, with a new version so Excalidraw redraws it. */
export const touched = (el: El, patch: Extra): El =>
  ({ ...el, ...patch, version: el.version + 1, versionNonce: nonce(), updated: Date.now() }) as El

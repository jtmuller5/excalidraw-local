/**
 * User settings. They live in localStorage, which the editor and presentation windows
 * share, so a change in one is seen by the other the next time it reads.
 */
/** The drawing tools whose key can be chosen, with Excalidraw's own key for each. */
export const TOOLS = [
  { tool: 'selection', label: 'Select', key: 'v' },
  { tool: 'rectangle', label: 'Rectangle', key: 'r' },
  { tool: 'diamond', label: 'Diamond', key: 'd' },
  { tool: 'ellipse', label: 'Ellipse', key: 'o' },
  { tool: 'arrow', label: 'Arrow', key: 'a' },
  { tool: 'line', label: 'Line', key: 'l' },
  { tool: 'freedraw', label: 'Draw', key: 'p' },
  { tool: 'text', label: 'Text', key: 't' },
  { tool: 'eraser', label: 'Eraser', key: 'e' },
  { tool: 'hand', label: 'Hand (pan)', key: 'h' },
  { tool: 'frame', label: 'Frame', key: 'f' },
  { tool: 'laser', label: 'Laser pointer', key: 'k' }
] as const
export type ToolName = (typeof TOOLS)[number]['tool']

/**
 * Every letter Excalidraw itself switches tools with (X is a second key for Draw). A letter
 * here that is not one of the user's keys does nothing, so a tool they moved leaves its old letter.
 */
export const EXCALIDRAW_TOOL_LETTERS = ['v', 'r', 'd', 'o', 'a', 'l', 'p', 'x', 't', 'e', 'h', 'f', 'k']

export type Settings = {
  /** Extra keys for the previous and next slide, as `KeyboardEvent.key` values. '' is none. */
  prevSlideKey: string
  nextSlideKey: string
  /** Group a shape drawn inside another with it, as its child. */
  autoGroup: boolean
  /** The user's own instructions for live drawing, sent to the model with every update. */
  livePrompt: string
  /** The key that picks each drawing tool. '' is none. */
  toolKeys: Record<ToolName, string>
}

const KEY = 'settings'

// A and U sit under the left hand's arrow positions on the user's Dvorak layout, so slides can
// be driven one-handed while the other hand draws with the laser.
export const DEFAULT_SETTINGS: Settings = {
  prevSlideKey: 'a',
  nextSlideKey: 'u',
  autoGroup: true,
  // The user, 2026-12-02: "I usually want to have inputs on top and outputs on the bottom."
  toolKeys: Object.fromEntries(TOOLS.map((t) => [t.tool, t.key])) as Record<ToolName, string>,
  livePrompt: 'Lay diagrams out top to bottom: inputs at the top (users, clients, devices, incoming requests and events), outputs at the bottom (databases, files and outside services that get written to or sent to), and the processing in between.'
}

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { ...DEFAULT_SETTINGS, ...saved, toolKeys: { ...DEFAULT_SETTINGS.toolKeys, ...saved.toolKeys } }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(settings))
}

/** Letters match whatever the keyboard layout produces, with or without Shift or Caps Lock. */
export const normalizeKey = (key: string): string => (key.length === 1 ? key.toLowerCase() : key)

export function keyLabel(key: string): string {
  if (!key) return 'None'
  if (key === ' ') return 'Space'
  return key.length === 1 ? key.toUpperCase() : key
}

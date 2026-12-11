import { useCallback, useEffect, useRef, useState } from 'react'
import { isMerged } from '../../shared'

const TABS_KEY = 'openTabs'

const under = (path: string, prefix: string): boolean => path === prefix || path.startsWith(prefix + '/')

function load(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? '[]')
    // Merges are deleted on every launch, so their tabs are not brought back.
    return Array.isArray(saved) ? saved.filter((p) => typeof p === 'string' && !isMerged(p)) : []
  } catch {
    return []
  }
}

/**
 * The editor's open tabs, kept across launches. A file opened from anywhere gets a tab
 * next to the one that was showing. Only the main side of a split window has tabs.
 */
export function useTabs(enabled: boolean, current: string | null) {
  const [tabs, setTabs] = useState<string[]>(() => (enabled ? load() : []))
  const previous = useRef<string | null>(null)

  useEffect(() => {
    if (enabled) localStorage.setItem(TABS_KEY, JSON.stringify(tabs))
  }, [enabled, tabs])

  useEffect(() => {
    if (!enabled || !current) return
    setTabs((list) => {
      if (list.includes(current)) return list
      const at = previous.current ? list.indexOf(previous.current) : -1
      return at < 0 ? [...list, current] : [...list.slice(0, at + 1), current, ...list.slice(at + 1)]
    })
    previous.current = current
  }, [enabled, current])

  /** A file or folder moved: its tabs follow. */
  const repoint = useCallback((from: string, to: string) => {
    setTabs((list) => list.map((p) => (under(p, from) ? to + p.slice(from.length) : p)))
    if (previous.current && under(previous.current, from)) previous.current = to + previous.current.slice(from.length)
  }, [])

  /** Drop the tabs of a file or folder, or of anything no longer on disk. */
  const drop = useCallback((gone: (path: string) => boolean) => setTabs((list) => (list.some(gone) ? list.filter((p) => !gone(p)) : list)), [])

  /**
   * Close tabs. Returns the tab to show when the open one is among them: `keep`, else the
   * first one after it, else the nearest before it, else null for an empty editor.
   */
  const close = useCallback(
    (paths: string[], keep?: string): string | null | undefined => {
      const closing = new Set(paths)
      const next = tabs.filter((p) => !closing.has(p))
      setTabs(next)
      if (!current || !closing.has(current)) return undefined
      if (keep && next.includes(keep)) return keep
      const at = tabs.indexOf(current)
      return tabs.slice(at + 1).find((p) => !closing.has(p)) ?? [...tabs.slice(0, at)].reverse().find((p) => !closing.has(p)) ?? null
    },
    [tabs, current]
  )

  return { tabs, repoint, drop, close, under }
}

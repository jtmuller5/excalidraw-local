import { useCallback, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { ContextMenu } from './ContextMenu'
import type { MenuItem, MenuState } from './ContextMenu'

type Props = {
  tabs: string[]
  current: string | null
  nameOf(path: string): string
  onOpen(path: string): void
  /** Close these tabs. `keep` is the tab to show if the open one closes. */
  onClose(paths: string[], keep?: string): void
  /** Shown at the start of the strip, before the tabs (the sidebar toggle, when it is hidden). */
  lead?: ReactNode
  /** Shown at the end of the strip (Merge). */
  trail?: ReactNode
}

/** The menu for one tab: close it, the tabs either side of it, the others, or all. */
export function closeItems(path: string, tabs: string[], onClose: Props['onClose']): MenuItem[] {
  const at = tabs.indexOf(path)
  const left = tabs.slice(0, at)
  const right = tabs.slice(at + 1)
  const others = tabs.filter((t) => t !== path)
  return [
    { label: 'Close', run: () => onClose([path]) },
    { label: 'Close to the Left', run: () => onClose(left, path), disabled: !left.length },
    { label: 'Close to the Right', run: () => onClose(right, path), disabled: !right.length },
    { label: 'Close Others', run: () => onClose(others, path), disabled: !others.length },
    'separator',
    { label: 'Close All', run: () => onClose(tabs) }
  ]
}

/** The open drawings, one tab each, along the top of the canvas. */
export function EditorTabs({ tabs, current, nameOf, onOpen, onClose, lead, trail }: Props) {
  const [menu, setMenu] = useState<MenuState>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const openMenu = (e: MouseEvent, path: string): void => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items: closeItems(path, tabs, onClose) })
  }
  return (
    <div className="editor-tabs">
      {lead}
      <div className="editor-tab-list">
        {tabs.map((path) => (
          <div
            key={path}
            className={path === current ? 'editor-tab selected' : 'editor-tab'}
            title={path}
            onClick={() => onOpen(path)}
            onAuxClick={(e) => e.button === 1 && onClose([path])}
            onContextMenu={(e) => openMenu(e, path)}
          >
            <span className="editor-tab-name">{nameOf(path)}</span>
            <button
              className="editor-tab-close"
              title="Close"
              onClick={(e) => {
                e.stopPropagation()
                onClose([path])
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {trail}
      <ContextMenu menu={menu} onClose={closeMenu} />
    </div>
  )
}

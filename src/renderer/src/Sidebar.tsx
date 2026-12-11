import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent, MouseEvent, ReactNode } from 'react'
import type { TreeNode } from '../../shared'
import { FILE_DRAG_TYPE } from './split'
import { ContextMenu } from './ContextMenu'
import type { MenuState } from './ContextMenu'
import { drawingLink } from '../../link'
import { TypeSearch } from './TypeSearch'
import type { SearchHit } from '../../shared'

type Actions = {
  open(path: string): void
  newFile(parent: string): void
  newTemplate(parent: string): void
  newFolder(parent: string): void
  rename(path: string, name: string): void
  move(path: string, folder: string): void
  trash(node: TreeNode): void
  reveal(path: string): void
  startRename(path: string | null): void
  openSettings(): void
  /** Edit a folder's schema ('' for the one every drawing uses unless its folder has one). */
  editSchema(folder: string): void
  /** Open a drawing and select these elements in it. */
  openAt(path: string, ids: string[]): void
}

type Props = {
  tree: TreeNode[]
  /** Drawings that are templates, and diagrams behind their template. */
  marks: Record<string, 'template' | 'stale'>
  current: string | null
  /** The file in the right-hand side of a split window, if any. */
  second?: string | null
  renaming: string | null
  error: string | null
  actions: Actions
  onCollapse(): void
}

// Matches `.row` height in styles.css.
const ROW_HEIGHT = 26
const COLLAPSED_KEY = 'collapsedFolders'

const ICONS = {
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5',
  page: 'M4 5h16v14H4zM4 9h16M7 7h.01M10 7h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  template: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  newFile: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 12v6M9 15h6',
  newFolder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v5M9.5 13.5h5',
  rename: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  chevron: 'M9 6l6 6-6 6',
  previous: 'M15 6l-6 6 6 6',
  reveal: 'M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4',
  sidebar: 'M4 5h16v14H4zM9.5 5v14',
  present: 'M7 5l12 7-12 7z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  panelRight: 'M4 5h16v14H4zM14.5 5v14',
  chat: 'M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-4 3v-3H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4'
}

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={ICONS[name]} />
    </svg>
  )
}

function IconButton({ icon, title, onClick }: { icon: keyof typeof ICONS; title: string; onClick(): void }) {
  return (
    <button
      className="icon-button"
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      <Icon name={icon} />
    </button>
  )
}

function NameInput({ initial, onDone }: { initial: string; onDone(name: string): void }) {
  return (
    <input
      className="name-input"
      defaultValue={initial}
      autoFocus
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') onDone(initial)
      }}
    />
  )
}

export function Sidebar({ tree, marks, current, second, renaming, error, actions, onCollapse }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]')))
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuState>(null)
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [openHit, setOpenHit] = useState<string | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const copy = (text: string): void => void navigator.clipboard.writeText(text)

  /** The right-click menu for a file or folder. */
  const openMenu = (e: MouseEvent, node: TreeNode): void => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'Copy Name', run: () => copy(node.name) },
        { label: 'Copy Path', run: () => void window.api.root().then((root) => copy(`${root}/${node.path}`)) },
        ...(node.type === 'file' ? [{ label: 'Copy Link', run: () => copy(drawingLink(node.path)) }] : []),
        'separator',
        ...(node.type === 'folder' ? [{ label: node.schema ? 'Edit Schema…' : 'Add Schema…', run: () => actions.editSchema(node.path) }] : []),
        { label: 'Rename', run: () => actions.startRename(node.path) },
        { label: 'Move to Trash', run: () => actions.trash(node) },
        'separator',
        { label: 'Reveal in Finder', run: () => actions.reveal(node.path) }
      ]
    })
  }

  useEffect(() => localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed])), [collapsed])

  // Opening a drawing from outside (an agent, Finder) reveals it in the tree, and scrolls
  // to it once its row exists (its folders may only just have opened).
  const scrollTo = useRef<string | null>(null)
  useEffect(() => {
    scrollTo.current = current
  }, [current])
  useEffect(() => {
    const path = scrollTo.current
    if (!path) return
    const row = document.querySelector(`.sidebar .row[data-path="${CSS.escape(path)}"]`)
    if (!row) return
    scrollTo.current = null
    row.scrollIntoView({ block: 'nearest' })
  })

  useEffect(() => {
    if (!current) return
    const parts = current.split('/').slice(0, -1)
    const ancestors = parts.map((_, i) => parts.slice(0, i + 1).join('/'))
    setCollapsed((prev) => (ancestors.some((path) => prev.has(path)) ? new Set([...prev].filter((path) => !ancestors.includes(path))) : prev))
  }, [current])

  const toggle = (path: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) next.add(path)
      return next
    })

  const expand = (path: string): void =>
    setCollapsed((prev) => {
      if (!prev.has(path)) return prev
      const next = new Set(prev)
      next.delete(path)
      return next
    })

  /** Props that make an element accept a dragged row and move it into `folder`. */
  const dropInto = (folder: string) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDropTarget(folder)
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDropTarget(null)
      const path = e.dataTransfer.getData('text/plain')
      if (path) actions.move(path, folder)
    }
  })

  const renderNode = (node: TreeNode, depth: number): ReactNode => {
    const isFolder = node.type === 'folder'
    const open = isFolder && !collapsed.has(node.path)
    const className = ['row', isFolder && 'folder', node.path === current && 'selected', node.path === second && 'selected second', dropTarget === node.path && 'drop'].filter(Boolean).join(' ')
    return (
      <div key={node.path} {...(isFolder ? dropInto(node.path) : {})}>
        <div
          className={className}
          data-path={node.path}
          // Folders stay pinned below their parents while their contents scroll past, and
          // a file scrolled into view stops below every pinned folder above it.
          style={{
            paddingLeft: 8 + depth * 14,
            ...(isFolder ? { position: 'sticky', top: depth * ROW_HEIGHT, zIndex: 20 - depth } : {}),
            scrollMarginTop: depth * ROW_HEIGHT
          }}
          draggable={renaming !== node.path}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/plain', node.path)
            // A file can also be dropped on the canvas's edge to open it beside the current one.
            if (!isFolder) e.dataTransfer.setData(FILE_DRAG_TYPE, node.path)
          }}
          onClick={() => (isFolder ? toggle(node.path) : actions.open(node.path))}
          onDoubleClick={() => !isFolder && actions.startRename(node.path)}
          onContextMenu={(e) => openMenu(e, node)}
        >
          <span className={`chevron ${open ? 'open' : ''}`}>{isFolder && <Icon name="chevron" />}</span>
          <Icon name={isFolder ? 'folder' : node.path.endsWith('.html') ? 'page' : marks[node.path] === 'template' ? 'template' : 'file'} />
          {renaming === node.path ? (
            <NameInput initial={node.name} onDone={(name) => actions.rename(node.path, name)} />
          ) : (
            <>
              <span className="name">{node.name}</span>
              {marks[node.path] === 'stale' && <span className="stale-dot" title="Its template has a newer version" />}
              {node.schema && <span className="schema-mark" title="Has a schema">schema</span>}
            </>
          )}
          <span className="row-actions">
            {isFolder && (
              <>
                <IconButton
                  icon="newFile"
                  title="New drawing in this folder"
                  onClick={() => {
                    expand(node.path)
                    actions.newFile(node.path)
                  }}
                />
                <IconButton
                  icon="newFolder"
                  title="New folder in this folder"
                  onClick={() => {
                    expand(node.path)
                    actions.newFolder(node.path)
                  }}
                />
              </>
            )}
            <IconButton icon="rename" title="Rename" onClick={() => actions.startRename(node.path)} />
            <IconButton icon="trash" title="Move to Trash" onClick={() => actions.trash(node)} />
          </span>
        </div>
        {open && node.children?.map((child) => renderNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <span className="collapse">
          <IconButton icon="sidebar" title="Hide sidebar (⌘\)" onClick={onCollapse} />
        </span>
        <span className="title">Drawings</span>
        <IconButton icon="newFile" title="New drawing" onClick={() => actions.newFile('')} />
        <IconButton icon="template" title="New template" onClick={() => actions.newTemplate('')} />
        <IconButton icon="newFolder" title="New folder" onClick={() => actions.newFolder('')} />
        <IconButton icon="reveal" title="Show in Finder" onClick={() => actions.reveal(current ?? '')} />
        <IconButton icon="settings" title="Settings" onClick={actions.openSettings} />
      </header>
      <TypeSearch onResults={setHits} />
      {hits ? (
        <div className="tree search-results">
          {hits.length ? (
            hits.map((hit) => {
              const name = hit.path.slice(hit.path.lastIndexOf('/') + 1).replace(/\.excalidraw$/, '')
              const folder = hit.path.includes('/') ? hit.path.slice(0, hit.path.lastIndexOf('/')) : ''
              const shown = openHit === hit.path
              return (
                <div key={hit.path}>
                  <div
                    className={hit.path === current ? 'row selected' : 'row'}
                    title={hit.path}
                    onClick={() => {
                      setOpenHit(shown ? null : hit.path)
                      actions.openAt(hit.path, hit.matches.map((m) => m.id))
                    }}
                  >
                    <span className={`chevron ${shown ? 'open' : ''}`}>
                      <Icon name="chevron" />
                    </span>
                    <Icon name="file" />
                    <span className="name">{name}</span>
                    {folder && <span className="hit-folder">{folder}</span>}
                    <span className="hit-count">{hit.matches.length}</span>
                  </div>
                  {shown &&
                    hit.matches.map((m) => (
                      <div key={m.id} className="row hit-match" onClick={() => actions.openAt(hit.path, [m.id])}>
                        <span className="hit-type">{m.type}</span>
                        <span className="name mono">{m.name ?? '(no name)'}</span>
                      </div>
                    ))}
                </div>
              )
            })
          ) : (
            <p className="hint">Nothing tagged matches.</p>
          )}
        </div>
      ) : (
      <div
        className={`tree ${dropTarget === '' ? 'drop' : ''}`}
        {...dropInto('')}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Schema for All Drawings…', run: () => actions.editSchema('') }] })
        }}
      >
        {tree.length ? tree.map((node) => renderNode(node, 0)) : <p className="hint">Nothing here yet. Create a drawing or a folder above.</p>}
      </div>
      )}
      {error && <footer className="error">{error}</footer>}
      <ContextMenu menu={menu} onClose={closeMenu} />
    </aside>
  )
}

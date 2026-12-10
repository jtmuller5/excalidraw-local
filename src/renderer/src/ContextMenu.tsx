import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export type MenuItem = { label: string; run(): void; disabled?: boolean } | 'separator'
export type MenuState = { x: number; y: number; items: MenuItem[] } | null

/**
 * A right-click menu. It renders into the body, so a transformed or clipped ancestor
 * cannot move or cut it, and closes on a click elsewhere, Escape, blur or resize.
 */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [menu, onClose])

  // Keep the menu on screen near the right and bottom edges.
  useEffect(() => {
    const el = ref.current
    if (!menu || !el) return
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - width - 4))}px`
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - height - 4))}px`
  }, [menu])

  if (!menu) return null
  return createPortal(
    <div ref={ref} className="context-menu" role="menu" style={{ left: menu.x, top: menu.y }} onContextMenu={(e) => e.preventDefault()}>
      {menu.items.map((item, i) =>
        item === 'separator' ? (
          <div key={i} className="context-menu-separator" />
        ) : (
          <button
            key={item.label}
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.run()
            }}
          >
            {item.label}
          </button>
        )
      )}
    </div>,
    document.body
  )
}

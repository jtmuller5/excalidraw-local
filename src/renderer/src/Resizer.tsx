import { useEffect, useState } from 'react'

type Props = {
  /** The CSS variable on `.app` that holds the width. */
  variable: '--sidebar-width' | '--panel-width'
  /** Which side of the handle the panel is on: dragging away from it makes it wider. */
  side: 'left' | 'right'
  fallback: number
  min: number
  max: number
}

const read = (variable: string, fallback: number): number => {
  try {
    return Number(localStorage.getItem('width' + variable)) || fallback
  } catch {
    return fallback
  }
}

/** A drag handle that resizes the sidebar or the right panel, remembered across launches. */
export function Resizer({ variable, side, fallback, min, max }: Props) {
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    document.querySelector<HTMLElement>('.app')?.style.setProperty(variable, `${read(variable, fallback)}px`)
  }, [variable, fallback])

  const start = (e: React.PointerEvent): void => {
    e.preventDefault()
    const from = e.clientX
    const width = read(variable, fallback)
    const app = document.querySelector<HTMLElement>('.app')
    setDragging(true)
    let next = width
    const move = (m: PointerEvent): void => {
      next = Math.round(Math.min(max, Math.max(min, width + (side === 'left' ? m.clientX - from : from - m.clientX))))
      app?.style.setProperty(variable, `${next}px`)
    }
    const up = (): void => {
      setDragging(false)
      localStorage.setItem('width' + variable, String(next))
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const reset = (): void => {
    localStorage.removeItem('width' + variable)
    document.querySelector<HTMLElement>('.app')?.style.setProperty(variable, `${fallback}px`)
  }

  // Double-click puts the default width back.
  return <div className={dragging ? 'resizer dragging' : 'resizer'} onPointerDown={start} onDoubleClick={reset} />
}

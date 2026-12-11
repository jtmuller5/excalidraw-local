import { useEffect, useState } from 'react'
import type { SearchHit } from '../../shared'
import type { SchemaType } from '../../schema'

type Props = {
  /** Called with the results, or null when the search is empty. */
  onResults(hits: SearchHit[] | null): void
}

const DELAY_MS = 200

/** Search drawings for tagged things, by name, by type, or both. */
export function TypeSearch({ onResults }: Props) {
  const [text, setText] = useState('')
  const [type, setType] = useState('')
  const [types, setTypes] = useState<SchemaType[]>([])

  // Every type any folder's schema defines, once each.
  const loadTypes = (): void =>
    void window.api.listSchemas().then((list) => {
      const seen = new Map<string, SchemaType>()
      for (const { schema } of list) for (const t of schema.types) if (!seen.has(t.id)) seen.set(t.id, t)
      setTypes([...seen.values()])
    })
  useEffect(loadTypes, [])

  useEffect(() => {
    if (!text.trim() && !type) return onResults(null)
    const timer = window.setTimeout(() => {
      window.api.searchDrawings({ text, type: type || undefined }).then(onResults, () => onResults([]))
    }, DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [text, type, onResults])

  return (
    <div className="type-search" onKeyDown={(e) => e.stopPropagation()}>
      <input
        type="search"
        value={text}
        placeholder="Search tagged things"
        onFocus={loadTypes}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (setText(''), setType(''))}
      />
      {types.length > 0 && (
        <select value={type} title="Only this type" onChange={(e) => setType(e.target.value)}>
          <option value="">Any type</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

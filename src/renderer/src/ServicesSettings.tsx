import { useEffect, useState } from 'react'
import type { Services } from '../../shared'
import { loadServices } from './services'

const api = window.api

const FIELDS: { key: keyof Services; label: string; placeholder: string; hint: string }[] = [
  {
    key: 'speaker',
    label: 'Your name',
    placeholder: 'the user',
    hint: 'What the prompts call you ("Alex talks…"). Leave it empty for "the user".'
  },
  {
    key: 'llmUrl',
    label: 'Live drawing model',
    placeholder: 'http://localhost:8000/v1',
    hint: 'Any OpenAI-compatible chat endpoint. A small, fast model works best: Live sends it every sentence.'
  },
  { key: 'llmModel', label: 'Model name', placeholder: 'qwen3.6-35b', hint: 'The model to ask at that endpoint.' },
  {
    key: 'transcriber',
    label: 'Transcriber',
    placeholder: 'ws://localhost:8003/realtime',
    hint: 'A websocket speaking OpenAI realtime transcription events, for Live drawing.'
  },
  {
    key: 'gus',
    label: 'Gus server',
    placeholder: 'http://localhost:8095',
    hint: 'Optional. Adds its models to the chat, and Live falls back to its Haiku when the model above cannot be reached.'
  }
]

/** Where the app's outside services are, and the user's name. Saved as each field is left. */
export function ServicesSettings() {
  const [values, setValues] = useState<Services | null>(null)
  const [saved, setSaved] = useState('')

  useEffect(() => {
    loadServices().then(setValues)
  }, [])

  if (!values) return null
  const save = async (): Promise<void> => {
    setValues(await api.setServices(values))
    await loadServices()
    setSaved(`Saved at ${new Date().toLocaleTimeString()}.`)
  }

  return (
    <div className="services">
      <p className="hint">
        Nothing here is built in. Live drawing needs a transcriber and a model (or a Gus server); the chat works with models
        added under Models.
      </p>
      {FIELDS.map(({ key, label, placeholder, hint }) => (
        <label key={key} className="service-field">
          <span>{label}</span>
          <input
            value={values[key]}
            placeholder={placeholder}
            spellCheck={false}
            onChange={(e) => setValues({ ...values, [key]: e.target.value })}
            onBlur={save}
          />
          <small>{hint}</small>
        </label>
      ))}
      <p className="sync-status">{saved}</p>
    </div>
  )
}

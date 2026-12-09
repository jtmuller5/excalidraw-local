import { useEffect, useState } from 'react'
import type { ModelEntry, ModelSpec } from '../../shared'

const api = window.api
// Tells the chat panel, open behind the settings, that the list changed.
export const MODELS_CHANGED = 'models-changed'

const SPECS: { spec: ModelSpec; title: string }[] = [
  { spec: 'chat', title: 'Chat (OpenAI chat completions)' },
  { spec: 'chatVision', title: 'Chat that reads pictures (OpenAI chat completions)' }
]

type Form = Omit<ModelEntry, 'id'> & { id?: string; key: string; keySaved: boolean }

const blank = (): Form => ({ name: '', spec: 'chat', address: '', model: '', key: '', keySaved: false })

/** Settings page for the models the chat can use: any OpenAI-compatible address, as in Gus. */
export function ModelsSettings() {
  const [models, setModels] = useState<ModelEntry[]>([])
  const [form, setForm] = useState<Form | null>(null)
  const [status, setStatus] = useState('')
  const [gus, setGus] = useState('')
  const [gusModels, setGusModels] = useState<ModelEntry[]>([])
  const [gusStatus, setGusStatus] = useState('')

  const refresh = (): Promise<void> =>
    api.listModels().then((list) => {
      setModels(list.filter((m) => m.spec !== 'gus'))
      setGusModels(list.filter((m) => m.spec === 'gus'))
      window.dispatchEvent(new Event(MODELS_CHANGED))
    })
  useEffect(() => {
    refresh()
    api.gusAddress().then(setGus)
  }, [])

  const connectGus = async (): Promise<void> => {
    setGusStatus('Connecting…')
    const problem = await api.setGusAddress(gus)
    await refresh()
    setGusStatus(problem ? `Could not reach Gus: ${problem}` : gus.trim() ? '' : 'Gus models turned off.')
  }

  const edit = async (model: ModelEntry): Promise<void> => {
    setStatus('')
    setForm({ ...model, key: '', keySaved: await api.modelHasKey(model.id) })
  }

  const entry = (f: Form): ModelEntry => ({ id: f.id ?? '', name: f.name.trim(), spec: f.spec, address: f.address.trim(), model: f.model.trim() })
  // A key left blank on a model that has one keeps it.
  const typedKey = (f: Form): string | null => (f.key ? f.key : f.keySaved ? null : '')

  const save = async (): Promise<void> => {
    if (!form || !form.name.trim() || !form.address.trim()) return setStatus('A model needs a name and an address.')
    try {
      const id = await api.saveModel(entry(form), typedKey(form))
      await refresh()
      setForm({ ...form, id, key: '', keySaved: Boolean(form.key) || form.keySaved })
      setStatus('Saved.')
    } catch (e) {
      setStatus(`Could not save: ${e instanceof Error ? e.message.replace(/^Error invoking remote method '[\w:]+': (Error: )?/, '') : e}`)
    }
  }

  const test = async (): Promise<void> => {
    if (!form) return
    setStatus('Testing…')
    const problem = await api.testModel(entry(form), typedKey(form))
    setStatus(problem ? `Test failed: ${problem}` : 'The model answered.')
  }

  return (
    <div className="kinds">
      <section className="gus-row">
        <label className="field">
          <span>Gus server: its models are offered in the chat as they are in Gus. Leave empty to turn them off.</span>
          <div className="skill-row">
            <input value={gus} placeholder="http://localhost:8095" onChange={(e) => setGus(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && connectGus()} />
            <button className="plain-button" onClick={connectGus}>
              Connect
            </button>
          </div>
        </label>
        <p className="hint">
          {gusStatus ||
            (gusModels.length ? `${gusModels.length} models from Gus: ${gusModels.map((m) => m.name.replace(/ · Gus$/, '')).join(', ')}.` : 'No Gus models.')}
        </p>
        <h3>Your own models</h3>
      </section>
      <div className="kinds-body">
        <nav className="kinds-list">
          {models.map((model) => (
            <button key={model.id} className={model.id === form?.id ? 'kind selected' : 'kind'} onClick={() => edit(model)}>
              <b>{model.name}</b>
              <span>{model.model ? `${model.model} · ` : ''}{model.address}</span>
            </button>
          ))}
          <button className="plain-button" onClick={() => (setForm(blank()), setStatus(''))}>
            + Add model
          </button>
        </nav>

        {form ? (
          <div className="kind-editor model-form">
            <label className="field">
              <span>Name</span>
              <input value={form.name} placeholder="Local Qwen" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="field">
              <span>Kind</span>
              <select value={form.spec} onChange={(e) => setForm({ ...form, spec: e.target.value as ModelSpec })}>
                {SPECS.map((s) => (
                  <option key={s.spec} value={s.spec}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Address</span>
              <input
                value={form.address}
                placeholder="http://localhost:8000/v1"
                onChange={(e) => setForm({ ...form, address: e.target.value })}
              />
              <small className="hint">
                For example http://localhost:11434/v1 (Ollama), http://localhost:1234/v1 (LM Studio) or
                https://api.openai.com/v1. A base address is enough.
              </small>
            </label>
            <label className="field">
              <span>Model id</span>
              <input value={form.model} placeholder="Leave empty to let the server choose" onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </label>
            <label className="field">
              <span>API key</span>
              <input
                type="password"
                value={form.key}
                placeholder={form.keySaved ? 'Saved. Type a new one to replace it.' : 'None'}
                onChange={(e) => setForm({ ...form, key: e.target.value })}
              />
              <small className="hint">Kept in the macOS keychain, never in the settings file.</small>
            </label>
            <div className="kind-actions">
              {form.id && (
                <button
                  className="plain-button danger"
                  onClick={async () => {
                    if (!confirm(`Remove ${form.name}?`)) return
                    await api.removeModel(form.id!)
                    setForm(null)
                    refresh()
                  }}
                >
                  Remove
                </button>
              )}
              <span className="spacer" />
              <button className="plain-button" onClick={test}>
                Test
              </button>
              <button className="presenter-stop" onClick={save}>
                Save
              </button>
            </div>
          </div>
        ) : (
          <p className="hint">{models.length ? 'Choose a model to edit it.' : 'No models yet. Add one to use the chat.'}</p>
        )}
      </div>
      <p className="sync-status">{status}</p>
    </div>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { KindsEditor } from './KindsEditor'
import { ServicesSettings } from './ServicesSettings'
import { ModelsSettings } from './ModelsSettings'
import { DEFAULT_SETTINGS, keyLabel, loadSettings, normalizeKey, saveSettings, TOOLS } from './settings'
import type { Settings, ToolName } from './settings'

const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']
/** The settings that hold a key. */
type KeyField = 'prevSlideKey' | 'nextSlideKey'

const FIELDS: { field: KeyField; label: string }[] = [
  { field: 'prevSlideKey', label: 'Previous slide' },
  { field: 'nextSlideKey', label: 'Next slide' }
]

export type SettingsTab = 'kinds' | 'domains' | 'models' | 'services' | 'keys' | 'drawing'

export function SettingsDialog({ initialTab = 'kinds', onClose }: { initialTab?: SettingsTab; onClose(): void }) {
  const [settings, setSettings] = useState(loadSettings)
  // The field waiting for a key press, if any.
  const [recording, setRecording] = useState<KeyField | ToolName | null>(null)
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const unsaved = useRef(false)

  // Capture phase, and nothing is let through: Excalidraw listens for keys on the whole
  // window and would otherwise switch tools while a shortcut is being chosen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      e.stopPropagation()
      // Typing in the kinds editor must still work, so keys are only eaten while recording.
      if (!recording || MODIFIERS.includes(e.key)) return
      e.preventDefault()
      if (e.key !== 'Escape') {
        const key = e.key === 'Backspace' || e.key === 'Delete' ? '' : normalizeKey(e.key)
        let next: Settings
        if (recording === 'prevSlideKey' || recording === 'nextSlideKey') next = { ...settings, [recording]: key }
        else {
          // One key, one tool: a tool that had this key loses it.
          const toolKeys = { ...settings.toolKeys }
          for (const t of TOOLS) if (key && toolKeys[t.tool] === key) toolKeys[t.tool] = ''
          toolKeys[recording] = key
          next = { ...settings, toolKeys }
        }
        setSettings(next)
        saveSettings(next)
      }
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording, settings, onClose])

  const setUnsaved = useCallback((dirty: boolean) => {
    unsaved.current = dirty
  }, [])

  const close = (): void => {
    if (!unsaved.current || confirm('Close settings and discard your unsaved changes?')) onClose()
  }

  return (
    <div className="dialog-backdrop">
      <div className="dialog">
        <header className="dialog-header">
          <h2>Settings</h2>
          <div className="file-tabs">
            <button className={tab === 'kinds' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('kinds')}>
              Kinds
            </button>
            <button className={tab === 'domains' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('domains')}>
              Domains
            </button>
            <button className={tab === 'models' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('models')}>
              Models
            </button>
            <button className={tab === 'services' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('services')}>
              Services
            </button>
            <button className={tab === 'keys' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('keys')}>
              Keys
            </button>
            <button className={tab === 'drawing' ? 'file-tab selected' : 'file-tab'} onClick={() => setTab('drawing')}>
              Drawing
            </button>
          </div>
          <span className="spacer" />
          <button className="plain-button" onClick={close}>
            Close
          </button>
        </header>
        {/* Kept mounted while hidden, so switching tabs does not lose an unsaved edit. */}
        <div className="tab" hidden={tab !== 'kinds'}>
          <KindsEditor onDirty={setUnsaved} />
        </div>
        <div className="tab" hidden={tab !== 'domains'}>
          {tab === 'domains' && <KindsEditor collection="domains" onDirty={setUnsaved} />}
        </div>
        <div className="tab" hidden={tab !== 'services'}>
          {tab === 'services' && <ServicesSettings />}
        </div>
        <div className="tab" hidden={tab !== 'models'}>
          <ModelsSettings />
        </div>
        <div className="tab keys-tab" hidden={tab !== 'drawing'}>
          <label className="setting check-setting">
            <input
              type="checkbox"
              checked={settings.autoGroup}
              onChange={(e) => {
                const next = { ...settings, autoGroup: e.target.checked }
                setSettings(next)
                saveSettings(next)
              }}
            />
            <span>Group shapes with the shape they are drawn inside</span>
          </label>
          <p className="hint">
            A shape drawn or dropped fully inside another becomes its child: they are grouped, so moving the outer
            shape moves what is in it, and the child stays drawn on top. Drag a child out to free it, or ungroup it
            (⌘⇧G). Double-click a group to select something inside it.
          </p>
          <label className="live-prompt-setting">
            <span>Live drawing preferences</span>
            <textarea
              rows={6}
              value={settings.livePrompt}
              placeholder={'How you like diagrams drawn, in your own words. For example:\nInputs at the top, outputs at the bottom.\nDatabases are blue, outside services are dashed.\nLabel arrows with what flows, not the verb.'}
              onChange={(e) => {
                const next = { ...settings, livePrompt: e.target.value }
                setSettings(next)
                saveSettings(next)
              }}
            />
          </label>
          <p className="hint">Sent to the model with every Live update, and followed unless you say otherwise as you talk.</p>
        </div>
        <div className="tab keys-tab" hidden={tab !== 'keys'}>
          <h3 className="keys-heading">Drawing tools</h3>
          <p className="hint">
            The letter that picks each tool. Excalidraw's own letters stop working once you move a tool, unless you give that
            letter to another one. Click a key, then press the new one, or Delete for none.
          </p>
          {TOOLS.map(({ tool, label, key }) => (
            <label key={tool} className="setting">
              <span>
                {label}
                {settings.toolKeys[tool] !== key && <span className="key-default"> (Excalidraw: {key.toUpperCase()})</span>}
              </span>
              <button
                className={recording === tool ? 'key-field recording' : 'key-field'}
                onClick={() => setRecording(recording === tool ? null : tool)}
              >
                {recording === tool ? 'Press a key…' : keyLabel(settings.toolKeys[tool])}
              </button>
            </label>
          ))}
          <button
            className="plain-button keys-reset"
            onClick={() => {
              const next = { ...settings, toolKeys: { ...DEFAULT_SETTINGS.toolKeys } }
              setSettings(next)
              saveSettings(next)
            }}
          >
            Back to Excalidraw's keys
          </button>
          <h3 className="keys-heading">Slides</h3>
          <p className="hint">
            Extra keys for changing slides in the presentation window. The arrow keys always work. Click a key, then
            press the new one, or Delete for none.
          </p>
          {FIELDS.map(({ field, label }) => (
            <label key={field} className="setting">
              <span>{label}</span>
              <button
                className={recording === field ? 'key-field recording' : 'key-field'}
                onClick={() => setRecording(recording === field ? null : field)}
              >
                {recording === field ? 'Press a key…' : keyLabel(settings[field])}
              </button>
            </label>
          ))}
        </div>
      </div>
    </div>
  )
}

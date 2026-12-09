import { useCallback, useEffect, useState } from 'react'
import type { SkillCollection, SkillInfo } from '../../shared'

const api = window.api
const README = 'README.md'

type Draft = { slug: string; file: string; when: string; projects: string; body: string; dirty: boolean }

// The words that differ between the two pages.
const WORDS = {
  kinds: { one: 'kind', when: 'Use when you want', example: 'Name, e.g. timeline', whenHint: 'Use when you want…', empty: 'No kinds yet.' },
  domains: { one: 'domain', when: 'Covers', example: 'Name, e.g. checkout', whenHint: 'What it covers, e.g. checkout: orders, payments, the warehouse', empty: 'No domains yet. Add one per system you work on, so agents draw it your way.' }
}

const message = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[\w:]+': (Error: )?/, '')

/** Settings page for the kinds, or the domains, of the linked Claude skill. */
export function KindsEditor({ onDirty, collection = 'kinds' }: { onDirty(dirty: boolean): void; collection?: SkillCollection }) {
  const words = WORDS[collection]
  const [skill, setSkill] = useState<SkillInfo | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [adding, setAdding] = useState<{ name: string; when: string; projects: string } | null>(null)
  const [status, setStatus] = useState('')

  const sync = useCallback(async () => {
    setStatus('Syncing…')
    setStatus(await api.syncSkill())
    setSkill(await api.skillInfo())
  }, [])

  const open = useCallback(async (slug: string, file = README) => {
    try {
      setDraft({ slug, file, ...(await api.readKindFile(slug, file, collection)), dirty: false })
    } catch (e) {
      setStatus(message(e))
    }
  }, [collection])

  // Pull the other machines' edits before showing anything, then open the first kind.
  useEffect(() => {
    api.skillInfo().then(setSkill)
    sync().then(async () => {
      const first = (await api.skillInfo())[collection][0]
      if (first) open(first.slug)
    })
  }, [sync, open, collection])

  useEffect(() => {
    onDirty(Boolean(draft?.dirty))
  }, [draft?.dirty, onDirty])

  const leave = (): boolean => !draft?.dirty || confirm('Discard your unsaved changes?')

  const save = async (): Promise<void> => {
    if (!draft) return
    try {
      await api.writeKindFile(draft.slug, draft.file, draft.body, draft.when, collection, draft.projects)
      setDraft({ ...draft, dirty: false })
      await sync()
    } catch (e) {
      setStatus(message(e))
    }
  }

  const create = async (): Promise<void> => {
    if (!adding?.name.trim()) return
    try {
      const slug = await api.createKind(adding.name, adding.when, collection, adding.projects)
      setAdding(null)
      await sync()
      await open(slug)
    } catch (e) {
      setStatus(message(e))
    }
  }

  const remove = async (): Promise<void> => {
    if (!draft || !confirm(`Move the "${draft.slug}" ${words.one} to the Trash? Agents will stop using it.`)) return
    try {
      await api.deleteKind(draft.slug, collection)
      setDraft(null)
      await sync()
    } catch (e) {
      setStatus(message(e))
    }
  }

  if (!skill) return null
  const items = skill[collection]
  const files = items.find((kind) => kind.slug === draft?.slug)?.files ?? [README]

  return (
    <div className="kinds">
      <div className="skill-row">
        <span className="skill-path" title={skill.dir}>
          {skill.dir}
        </span>
        <button className="plain-button" onClick={() => leave() && api.chooseSkillDir().then(setSkill).then(() => setDraft(null))}>
          Change…
        </button>
        <button className="plain-button" onClick={api.revealSkill}>
          Show in Finder
        </button>
        <button className="plain-button" onClick={sync}>
          Sync
        </button>
      </div>
      {!skill.found && <p className="error-text">No SKILL.md in that folder. Choose the folder of a Claude skill.</p>}

      <div className="kinds-body">
        <nav className="kinds-list">
          {items.map((kind) => (
            <button
              key={kind.slug}
              className={kind.slug === draft?.slug ? 'kind selected' : 'kind'}
              onClick={() => leave() && open(kind.slug)}
            >
              <b>{kind.slug}</b>
              <span>{kind.when || (collection === 'domains' ? 'No "covers" line yet' : 'No "use when" line yet')}</span>
              {collection === 'domains' && kind.projects.length > 0 && <span className="kind-projects">{kind.projects.join(', ')}</span>}
            </button>
          ))}
          {adding ? (
            <div className="kind-new">
              <input
                autoFocus
                placeholder={words.example}
                value={adding.name}
                onChange={(e) => setAdding({ ...adding, name: e.target.value })}
              />
              <input
                placeholder={words.whenHint}
                value={adding.when}
                onChange={(e) => setAdding({ ...adding, when: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && create()}
              />
              {collection === 'domains' && (
                <input
                  placeholder="Projects: repo folder names, comma separated"
                  value={adding.projects}
                  onChange={(e) => setAdding({ ...adding, projects: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && create()}
                />
              )}
              <div className="kind-new-actions">
                <button className="plain-button" onClick={() => setAdding(null)}>
                  Cancel
                </button>
                <button className="presenter-stop" onClick={create}>
                  Add
                </button>
              </div>
            </div>
          ) : (
            skill.found && (
              <button className="plain-button" onClick={() => leave() && setAdding({ name: '', when: '', projects: '' })}>
                + New {words.one}
              </button>
            )
          )}
        </nav>

        {draft ? (
          <div className="kind-editor">
            {draft.file === README && (
              <label className="field">
                <span>{words.when}</span>
                <input value={draft.when} onChange={(e) => setDraft({ ...draft, when: e.target.value, dirty: true })} />
              </label>
            )}
            {draft.file === README && collection === 'domains' && (
              <label className="field">
                <span>Projects (repo folder names that select it)</span>
                <input
                  value={draft.projects}
                  placeholder="web-app, payments-service"
                  onChange={(e) => setDraft({ ...draft, projects: e.target.value, dirty: true })}
                />
              </label>
            )}
            <div className="file-tabs">
              {files.map((file) => (
                <button
                  key={file}
                  className={file === draft.file ? 'file-tab selected' : 'file-tab'}
                  onClick={() => leave() && open(draft.slug, file)}
                >
                  {file === README ? 'Instructions' : file}
                </button>
              ))}
            </div>
            <textarea
              spellCheck={false}
              value={draft.body}
              onChange={(e) => setDraft({ ...draft, body: e.target.value, dirty: true })}
            />
            <div className="kind-actions">
              <button className="plain-button danger" onClick={remove}>
                Delete {words.one}
              </button>
              <span className="spacer" />
              <button className="presenter-stop" disabled={!draft.dirty} onClick={save}>
                {draft.dirty ? 'Save' : 'Saved'}
              </button>
            </div>
          </div>
        ) : (
          <p className="hint">{items.length ? `Choose a ${words.one} to edit it.` : words.empty}</p>
        )}
      </div>
      <p className="sync-status">{status}</p>
    </div>
  )
}

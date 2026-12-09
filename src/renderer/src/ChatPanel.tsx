import { useEffect, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import type { ChatMessage, ModelEntry } from '../../shared'
import { Icon } from './Sidebar'
import { MODELS_CHANGED } from './ModelsSettings'
import { EDIT_RULES, parseEdit, withoutEdit } from './edits'
import { named } from './services'
import type { Edit, EditKind } from './edits'

const api = window.api
const MODEL_KEY = 'chatModel'

/** What the chat knows about the open file, gathered fresh for every message. */
export type ChatContext = { kind: EditKind; text: string; image?: () => Promise<string | null> }

/** Applies a change a reply asked for. Resolves to a note for the reply and an undo. */
export type ApplyEdit = (path: string, edit: Edit) => Promise<{ note: string; undo(): Promise<void> }>

type Turn = { role: 'user' | 'assistant'; text: string; error?: string; note?: string; undo?: () => Promise<void> }

const SYSTEM = `You are an assistant inside Excalidraw Local, the Mac app where {who} keeps drawings and illustrated HTML pages, many of them made for {who} by AI agents. {Who} is looking at the file described below and is asking about it. Answer about what it shows, and refer to parts by their labels. Be brief and concrete. Reply in text only: do not run tools or edit files yourself; the app applies any change you write in the form below.`

// Model replies are Markdown. They are sanitised before display: this window can reach the
// app's file API, so nothing a model writes may run as script here.
const render = (text: string): string => DOMPurify.sanitize(marked.parse(text, { async: false }) as string)

type Props = {
  /** Which file the conversation is about. Each file keeps its own conversation. */
  fileKey: string | null
  context(): ChatContext | null
  onEdit: ApplyEdit
  onOpenSettings(): void
}

export function ChatPanel({ fileKey, context, onEdit, onOpenSettings }: Props) {
  // The reply being written, and what it is about, for applying its edit when it ends.
  const reply = useRef<{ text: string; path: string; kind: EditKind } | null>(null)

  const finish = async (): Promise<void> => {
    const current = reply.current
    reply.current = null
    if (!current) return
    const edit = parseEdit(current.text, current.kind)
    if (!edit) return
    const note = (patch: Partial<Turn>): void => setTurns((list) => [...list.slice(0, -1), { ...list[list.length - 1], ...patch }])
    if (edit instanceof Error) return note({ error: edit.message })
    try {
      note(await onEdit(current.path, edit))
    } catch (e) {
      note({ error: `Could not apply the change: ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  const [models, setModels] = useState<ModelEntry[]>([])
  const [modelId, setModelId] = useState(() => localStorage.getItem(MODEL_KEY) ?? '')
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<{ id: string; thinking: boolean } | null>(null)
  const threads = useRef(new Map<string, { id: string; turns: Turn[] }>())
  const end = useRef<HTMLDivElement>(null)

  const refreshModels = (): void => {
    api.listModels().then((list) => {
      setModels(list)
      setModelId((current) => (list.some((m) => m.id === current) ? current : (list[0]?.id ?? '')))
    })
  }
  useEffect(refreshModels, [])
  // Settings may add or remove a model while the panel is open.
  useEffect(() => {
    window.addEventListener(MODELS_CHANGED, refreshModels)
    return () => window.removeEventListener(MODELS_CHANGED, refreshModels)
  }, [])

  // Switch conversations with the file.
  useEffect(() => {
    setTurns(fileKey ? (threads.current.get(fileKey)?.turns ?? []) : [])
  }, [fileKey])
  useEffect(() => {
    if (fileKey) threads.current.set(fileKey, { id: threads.current.get(fileKey)?.id ?? crypto.randomUUID(), turns })
    end.current?.scrollIntoView({ block: 'end' })
  }, [turns, fileKey])

  const newConversation = (): void => {
    if (busy) return
    if (fileKey) threads.current.delete(fileKey)
    setTurns([])
  }

  useEffect(
    () =>
      api.onChat({
        delta: (id, text) => {
          if (id !== busy?.id) return
          setBusy({ id, thinking: false })
          if (reply.current) reply.current.text += text
          setTurns((list) => [...list.slice(0, -1), { ...list[list.length - 1], text: list[list.length - 1].text + text }])
        },
        set: (id, text) => {
          if (id !== busy?.id) return
          if (reply.current) reply.current.text = text
          setTurns((list) => [...list.slice(0, -1), { ...list[list.length - 1], text }])
        },
        thinking: (id) => id === busy?.id && setBusy({ id, thinking: true }),
        done: (id, error) => {
          if (id !== busy?.id) return
          setBusy(null)
          if (error) {
            reply.current = null
            setTurns((list) => [...list.slice(0, -1), { ...list[list.length - 1], error }])
          } else finish()
        }
      }),
    [busy?.id]
  )

  const model = models.find((m) => m.id === modelId)

  const send = async (): Promise<void> => {
    const question = draft.trim()
    const about = context()
    if (!question || !model || busy) return
    setDraft('')
    const history = [...turns, { role: 'user' as const, text: question }]
    setTurns([...history, { role: 'assistant', text: '' }])

    // Models that read pictures also get a screenshot of what the user sees, with their question.
    const image = model.spec === 'chatVision' && about?.image ? await about.image() : null
    const messages: ChatMessage[] = [
      { role: 'system', content: named(`${SYSTEM}\n\n${about ? `${EDIT_RULES[about.kind]}\n\n${about.text}` : 'No file is open.'}`) },
      ...history.slice(0, -1).filter((t) => !t.error).map((t) => ({ role: t.role, content: t.text })),
      {
        role: 'user',
        content: image ? [{ type: 'text', text: question }, { type: 'image_url', image_url: { url: image } }] : question
      }
    ]
    const id = crypto.randomUUID()
    reply.current = about && fileKey ? { text: '', path: fileKey, kind: about.kind } : null
    setBusy({ id, thinking: false })
    const thread = (fileKey && threads.current.get(fileKey)?.id) || crypto.randomUUID()
    api.sendChat(id, thread, model.id, messages)
  }

  return (
    <div className="chat">

      <div className="chat-log">
        {models.length === 0 ? (
          <p className="hint">
            Add a model in <button className="link-button" onClick={onOpenSettings}>Settings → Models</button> to start
            chatting about the open file.
          </p>
        ) : turns.length === 0 ? (
          <p className="hint">{fileKey ? 'Ask about the open file. It is sent with every message.' : 'Open a drawing or page to chat about it.'}</p>
        ) : (
          turns.map((turn, i) =>
            turn.role === 'user' ? (
              <div key={i} className="turn user">
                {turn.text}
              </div>
            ) : (
              <div key={i} className="turn assistant">
                {turn.text ? (
                  <div className="markdown" dangerouslySetInnerHTML={{ __html: render(busy ? turn.text : withoutEdit(turn.text)) }} />
                ) : (
                  !turn.error && <span className="hint">{busy?.thinking ? 'Thinking…' : '…'}</span>
                )}
                {turn.note && (
                  <div className="edit-note">
                    <span>{turn.note}</span>
                    {turn.undo && (
                      <button
                        className="link-button"
                        onClick={async () => {
                          await turn.undo!()
                          setTurns((list) => list.map((t) => (t === turn ? { ...t, note: 'Change undone.', undo: undefined } : t)))
                        }}
                      >
                        Undo
                      </button>
                    )}
                  </div>
                )}
                {turn.error && <p className="error-text">{turn.error}</p>}
              </div>
            )
          )
        )}
        <div ref={end} />
      </div>

      <div className="chat-input">
        <textarea
          rows={3}
          placeholder={model ? `Ask ${model.name} about this file` : 'Add a model first'}
          value={draft}
          disabled={!model || !fileKey}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            // Excalidraw listens on the whole window; keep typing here to the chat.
            e.stopPropagation()
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
        />
        <div className="chat-controls">
          <button className="icon-button" title="New conversation" onClick={newConversation}>
            <Icon name="newFile" />
          </button>
          <select
            title="Model"
            value={modelId}
            onChange={(e) => {
              setModelId(e.target.value)
              localStorage.setItem(MODEL_KEY, e.target.value)
            }}
          >
            {models.length === 0 && <option value="">No models yet</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {busy ? (
            <button className="plain-button" onClick={() => api.stopChat(busy.id)}>
              Stop
            </button>
          ) : (
            <button className="presenter-stop" disabled={!draft.trim() || !model || !fileKey} onClick={send}>
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

import { BrowserWindow } from 'electron'
import type { ChatMessage, ModelEntry } from '../shared'
import { getServices, setServices, speaker } from './services'

// A Gus server runs models as agent sessions (Claude Code on a Claude plan, local models,
// Antigravity, Codex), so they have no OpenAI address to call. Instead
// the chat goes through Gus's own API: create a chat with a model, post a message, and
// read the transcript until the turn ends. Gus writes a reply when the turn finishes, so
// it arrives whole rather than streamed.
const POLL_MS = 1000
const LIST_TIMEOUT_MS = 5000
// A turn that has not finished in this long is given up on, though Gus may still finish it.
const TURN_TIMEOUT_MS = 10 * 60_000
export const GUS_PREFIX = 'gus:'

type GusModel = { id: string; label: string; enabled: boolean }
type GusMessage = { role: string; content: string; error: boolean }

/** The Gus server's address, from Settings → Services. Empty when there is none. */
export async function gusAddress(): Promise<string> {
  return (await getServices()).gus
}

/** Save the address and check it answers. Resolves to null, or what went wrong. */
export async function setGusAddress(address: string): Promise<string | null> {
  const clean = (await setServices({ gus: address })).gus
  if (!clean) return null
  try {
    await listGusModels()
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

async function gus<T>(path: string, init?: RequestInit, timeout = LIST_TIMEOUT_MS): Promise<T> {
  const address = await gusAddress()
  const response = await fetch(address + path, {
    ...init,
    headers: { 'Content-Type': 'application/json' },
    signal: init?.signal ?? AbortSignal.timeout(timeout)
  })
  if (!response.ok) throw new Error(`Gus answered ${response.status} ${response.statusText}`)
  return response.json() as Promise<T>
}

/** The models Gus offers, as chat entries. Throws when Gus cannot be reached. */
export async function listGusModels(): Promise<ModelEntry[]> {
  const address = await gusAddress()
  if (!address) return []
  const { models } = await gus<{ models: GusModel[] }>('/models')
  return models
    .filter((m) => m.enabled)
    .map((m) => ({ id: GUS_PREFIX + m.id, name: `${m.label} · Gus`, spec: 'gus', address, model: m.id }))
}

const text = (content: ChatMessage['content']): string =>
  typeof content === 'string' ? content : content.map((part) => (part.type === 'text' ? part.text : '')).join('')

// One Gus chat per conversation and model. Gus keeps the history itself, so after the
// first message only the new question goes over, with the file's current state.
const chats = new Map<string, string>()
const turns = new Map<string, { chat: string; stopped: boolean }>()

export async function sendToGus(win: BrowserWindow, id: string, thread: string, model: string, messages: ChatMessage[]): Promise<void> {
  const send = (channel: string, value: unknown): void => {
    if (!win.isDestroyed()) win.webContents.send(channel, id, value)
  }
  try {
    const system = text(messages[0].content)
    const question = text(messages[messages.length - 1].content)
    const who = await speaker()
    const Who = who.charAt(0).toUpperCase() + who.slice(1)
    const key = `${thread} ${model}`
    let chat = chats.get(key)
    let prompt: string
    if (!chat) {
      const title = /titled "([^"]*)"/.exec(system)?.[1] ?? 'a file'
      chat = (await gus<{ id: string }>('/chats', { method: 'POST', body: JSON.stringify({ title: `Excalidraw Local: ${title}`, model }) })).id
      chats.set(key, chat)
      // A conversation that started on another model brings its earlier turns along.
      const earlier = messages
        .slice(1, -1)
        .map((m) => `${m.role === 'user' ? who : 'You'}: ${text(m.content)}`)
        .join('\n\n')
      prompt = `${system}\n\n${earlier ? `Earlier in this conversation:\n\n${earlier}\n\n` : ''}${Who} asks: ${question}`
    } else {
      prompt = `The file may have changed since the last message. As it is now:\n\n${system.slice(system.indexOf('The open file'))}\n\n${Who} asks: ${question}`
    }

    const before = (await gus<{ messages: GusMessage[] }>(`/chats/${chat}`)).messages.length
    await gus(`/chats/${chat}/messages`, { method: 'POST', body: JSON.stringify({ text: prompt }) })
    const turn = { chat, stopped: false }
    turns.set(id, turn)
    send('chat:thinking', true)

    const started = Date.now()
    for (;;) {
      await new Promise((r) => setTimeout(r, POLL_MS))
      if (turn.stopped) return send('chat:done', null)
      const state = await gus<{ busy: boolean; messages: GusMessage[] }>(`/chats/${chat}`)
      const replies = state.messages.slice(before).filter((m) => m.role === 'assistant' && m.content && !m.error)
      const failed = state.messages.slice(before).find((m) => m.error)
      if (replies.length) send('chat:set', replies.map((m) => m.content).join('\n\n'))
      if (failed) return send('chat:done', failed.content || 'Gus reported an error')
      if (!state.busy && replies.length) return send('chat:done', null)
      if (Date.now() - started > TURN_TIMEOUT_MS) return send('chat:done', 'No answer from Gus after ten minutes')
    }
  } catch (e) {
    send('chat:done', e instanceof Error ? e.message : String(e))
  } finally {
    turns.delete(id)
  }
}

export async function stopGus(id: string): Promise<boolean> {
  const turn = turns.get(id)
  if (!turn) return false
  turn.stopped = true
  await gus(`/chats/${turn.chat}/stop`, { method: 'POST' }).catch(() => undefined)
  return true
}

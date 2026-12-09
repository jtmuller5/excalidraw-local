import { app, BrowserWindow, ipcMain, safeStorage } from 'electron'
import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { ChatMessage, ModelEntry, ModelSpec } from '../shared'
import { GUS_PREFIX, gusAddress, listGusModels, sendToGus, setGusAddress, stopGus } from './gus'

// Models are added by hand in Settings, the way Gus does it: any address that speaks
// OpenAI's chat completions. The list is a plain file; each API key is encrypted with
// Electron's safeStorage (the macOS keychain) and is only ever decrypted in this process,
// so the window never holds a key.
const MODELS_FILE = (): string => join(app.getPath('userData'), 'models.json')
const KEYS_FILE = (): string => join(app.getPath('userData'), 'model-keys.json')
const CHAT_PATH = '/v1/chat/completions'
const TEST_TIMEOUT_MS = 30_000

/** Accept a base address or the full one: `http://host:8000`, `…/v1` and `…/v1/chat/completions`. */
export function endpoint(address: string): string {
  let url = address.trim().replace(/\/+$/, '')
  if (!url || url.endsWith(CHAT_PATH)) return url
  if (url.endsWith('/v1')) url = url.slice(0, -3)
  return url + CHAT_PATH
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

const loadModels = (): Promise<ModelEntry[]> => readJson(MODELS_FILE(), [])
const saveModels = (models: ModelEntry[]): Promise<void> => fs.writeFile(MODELS_FILE(), JSON.stringify(models, null, 2))

async function keyFor(id: string): Promise<string> {
  const keys = await readJson<Record<string, string>>(KEYS_FILE(), {})
  if (!keys[id]) return ''
  return safeStorage.decryptString(Buffer.from(keys[id], 'base64'))
}

async function setKey(id: string, key: string): Promise<void> {
  const keys = await readJson<Record<string, string>>(KEYS_FILE(), {})
  if (key && !safeStorage.isEncryptionAvailable()) throw new Error('This computer has no secure storage for API keys')
  if (key) keys[id] = safeStorage.encryptString(key).toString('base64')
  else delete keys[id]
  await fs.writeFile(KEYS_FILE(), JSON.stringify(keys), { mode: 0o600 })
}

function request(model: ModelEntry, key: string, messages: ChatMessage[], stream: boolean, signal: AbortSignal): Promise<Response> {
  return fetch(endpoint(model.address), {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ ...(model.model ? { model: model.model } : {}), messages, stream })
  })
}

async function failure(response: Response): Promise<Error> {
  const body = (await response.text().catch(() => '')).slice(0, 300)
  return new Error(`${response.status} ${response.statusText}${body ? `: ${body}` : ''}`)
}

// Replies in progress, by request id, so the window can stop one.
const running = new Map<string, AbortController>()

/** Stream a reply to the window as `chat:delta` events, ending with `chat:done`. */
async function stream(win: BrowserWindow, id: string, modelId: string, messages: ChatMessage[]): Promise<void> {
  const send = (channel: string, value: unknown): void => {
    if (!win.isDestroyed()) win.webContents.send(channel, id, value)
  }
  const abort = new AbortController()
  running.set(id, abort)
  try {
    const model = (await loadModels()).find((entry) => entry.id === modelId)
    if (!model) throw new Error('That model is no longer in Settings')
    const response = await request(model, await keyFor(model.id), messages, true, abort.signal)
    if (!response.ok || !response.body) throw await failure(response)

    // Server-sent events: lines of `data: {json}`, ending with `data: [DONE]`.
    const decoder = new TextDecoder()
    let buffer = ''
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const data = line.replace(/^data:\s*/, '').trim()
        if (!line.startsWith('data:') || !data || data === '[DONE]') continue
        const delta = JSON.parse(data).choices?.[0]?.delta ?? {}
        if (delta.content) send('chat:delta', delta.content)
        else if (delta.reasoning_content || delta.reasoning) send('chat:thinking', true)
      }
    }
    send('chat:done', null)
  } catch (e) {
    send('chat:done', abort.signal.aborted ? null : e instanceof Error ? e.message : String(e))
  } finally {
    running.delete(id)
  }
}

export function registerModelIpc(): void {
  // Hand-added models first, then whatever Gus offers. Gus being down only hides its own.
  ipcMain.handle('models:list', async () => [...(await loadModels()), ...(await listGusModels().catch(() => []))])
  ipcMain.handle('gus:address', gusAddress)
  ipcMain.handle('gus:setAddress', (_e, address: string) => setGusAddress(address))

  ipcMain.handle('models:save', async (_e, entry: Omit<ModelEntry, 'id'> & { id?: string }, key: string | null) => {
    const models = await loadModels()
    const model: ModelEntry = { ...entry, id: entry.id || randomUUID(), spec: entry.spec as ModelSpec }
    const index = models.findIndex((m) => m.id === model.id)
    if (index === -1) models.push(model)
    else models[index] = model
    // The key first: if it cannot be stored, the model is not saved half-configured.
    // null keeps the saved key; '' removes it.
    if (key !== null) await setKey(model.id, key)
    await saveModels(models)
    return model.id
  })

  ipcMain.handle('models:remove', async (_e, id: string) => {
    await saveModels((await loadModels()).filter((m) => m.id !== id))
    await setKey(id, '')
  })

  ipcMain.handle('models:hasKey', async (_e, id: string) => Boolean(await keyFor(id).catch(() => '')))

  /** Send one short message. Resolves to null when the model answered, else the problem. */
  ipcMain.handle('models:test', async (_e, entry: ModelEntry, typedKey: string | null) => {
    try {
      const key = typedKey ?? (entry.id ? await keyFor(entry.id) : '')
      const response = await request(entry, key, [{ role: 'user', content: 'Reply with the single word OK.' }], false, AbortSignal.timeout(TEST_TIMEOUT_MS))
      if (!response.ok) throw await failure(response)
      const reply = (await response.json()).choices?.[0]?.message?.content
      return typeof reply === 'string' ? null : 'The server answered, but not with a chat reply.'
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
  })

  ipcMain.on('chat:send', (e, id: string, thread: string, modelId: string, messages: ChatMessage[]) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (modelId.startsWith(GUS_PREFIX)) sendToGus(win, id, thread, modelId.slice(GUS_PREFIX.length), messages)
    else stream(win, id, modelId, messages)
  })
  ipcMain.on('chat:stop', async (_e, id: string) => {
    if (!(await stopGus(id))) running.get(id)?.abort()
  })

  /** A picture of part of the window, for models that read pictures. */
  ipcMain.handle('chat:capture', async (e, rect: Electron.Rectangle) => {
    const image = await e.sender.capturePage({
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    })
    return image.toDataURL()
  })
}

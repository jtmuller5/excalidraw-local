import { app, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { ChatMessage } from '../shared'
import { getServices } from './services'

// The model Live drawing asks first: any OpenAI-compatible chat endpoint, set in
// Settings → Services. A small fast model is best: an update is a short list of changes,
// and every second shows (a 35B model answered in about half a second, against 4 to 10
// seconds for Haiku through Gus, measured 2026-12-02). Asked for JSON with thinking off.
const CHAT_PATH = '/v1/chat/completions'
const TIMEOUT_MS = 15_000

// Every live turn, one JSON line each: what was said, what the model answered, what changed.
// live.jsonl in the app's logs folder (~/Library/Logs/Excalidraw Local on a Mac).
const LOG = (): string => join(app.getPath('logs'), 'live.jsonl')

export function registerLiveIpc(): void {
  ipcMain.on('live:log', (_e, entry: unknown) => {
    fs.appendFile(LOG(), JSON.stringify(entry) + '\n').catch(() => undefined)
  })

  ipcMain.handle('live:complete', async (_e, messages: ChatMessage[]) => {
    const { llmUrl, llmModel } = await getServices()
    if (!llmUrl) throw new Error('No Live drawing model is set in Settings → Services')
    const address = llmUrl.endsWith(CHAT_PATH) ? llmUrl : llmUrl.replace(/\/v1$/, '') + CHAT_PATH
    const response = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App': 'excalidraw-local' },
      body: JSON.stringify({
        model: llmModel || 'default',
        messages,
        temperature: 0,
        max_tokens: 800,
        response_format: { type: 'json_object' },
        chat_template_kwargs: { enable_thinking: false }
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!response.ok) throw new Error(`The Live drawing model at ${address} answered ${response.status}`)
    const json = (await response.json()) as { choices?: { message?: { content?: string } }[] }
    return json.choices?.[0]?.message?.content ?? ''
  })
}

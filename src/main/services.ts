import { app, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { Services } from '../shared'

// Where the app's outside services are, and who is using it. Nothing is built in: each
// install sets these in Settings → Services, and they live in the app's data folder
// (services.json), so they can also be written there before the app first opens.
const FILE = (): string => join(app.getPath('userData'), 'services.json')
// Where the Gus address was kept before services.json existed.
const OLD_GUS_FILE = (): string => join(app.getPath('userData'), 'gus.json')

export const EMPTY_SERVICES: Services = { speaker: '', gus: '', llmUrl: '', llmModel: '', transcriber: '' }

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch {
    return {}
  }
}

export async function getServices(): Promise<Services> {
  const saved = await readJson(FILE())
  const services = { ...EMPTY_SERVICES }
  for (const key of Object.keys(EMPTY_SERVICES) as (keyof Services)[]) {
    if (typeof saved[key] === 'string') services[key] = (saved[key] as string).trim()
  }
  if (!services.gus) {
    const old = (await readJson(OLD_GUS_FILE())).address
    if (typeof old === 'string') services.gus = old.trim()
  }
  return services
}

export async function setServices(patch: Partial<Services>): Promise<Services> {
  const next = { ...(await getServices()), ...patch }
  for (const key of Object.keys(next) as (keyof Services)[]) next[key] = String(next[key] ?? '').trim().replace(/\/+$/, '')
  await fs.writeFile(FILE(), JSON.stringify(next, null, 2))
  return next
}

/** The name prompts use for the person talking or asking: their own, or "the user". */
export async function speaker(): Promise<string> {
  return (await getServices()).speaker || 'the user'
}

export function registerServicesIpc(): void {
  ipcMain.handle('services:get', getServices)
  ipcMain.handle('services:set', (_e, patch: Partial<Services>) => setServices(patch))
}

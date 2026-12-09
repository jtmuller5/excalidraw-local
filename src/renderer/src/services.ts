import type { Services } from '../../shared'

// The app's outside services and the user's name, from Settings → Services (services.json,
// read by the main process). Loaded when the app starts and again after Settings saves.
let current: Services = { speaker: '', gus: '', llmUrl: '', llmModel: '', transcriber: '' }

export async function loadServices(): Promise<Services> {
  current = await window.api.services()
  return current
}

export const services = (): Services => current

/** The name prompts use for the user: theirs if set, otherwise "the user". `Who` starts a sentence. */
export function person(): { who: string; Who: string } {
  const who = current.speaker || 'the user'
  return { who, Who: who.charAt(0).toUpperCase() + who.slice(1) }
}

/** Fill `{who}` and `{Who}` in a prompt with the user's name. */
export function named(text: string): string {
  const { who, Who } = person()
  return text.replaceAll('{Who}', Who).replaceAll('{who}', who)
}

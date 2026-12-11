import { execFile } from 'child_process'
import { ipcMain } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { skillDir } from './skill'

// Regenerating a code diagram from the code it was drawn from. The diagram skill's
// code-diagram kind may ship a `regenerate.py` that rewrites a drawing in place; when it does,
// Properties offers to run it. It runs through a login shell, because an app started from
// Finder does not have the user's PATH.

const SCRIPT = ['kinds', 'code-diagram', 'regenerate.py']
const TIMEOUT_MS = 180_000

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

async function script(): Promise<string | null> {
  const path = join(await skillDir(), ...SCRIPT)
  return existsSync(path) ? path : null
}

export function registerRegenerateIpc(abs: (rel: string) => string): void {
  ipcMain.handle('canRegenerate', async () => (await script()) !== null)
  ipcMain.handle('regenerate', async (_e, path: string) => {
    const file = abs(path)
    const found = await script()
    if (!found) throw new Error('The diagram skill has no regenerate script')
    const shell = process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'
    await new Promise<void>((resolve, reject) =>
      execFile(shell, ['-lc', `python3 ${quote(found)} ${quote(file)}`], { timeout: TIMEOUT_MS }, (error, _out, stderr) => {
        if (!error) return resolve()
        const last = stderr.trim().split('\n').pop()
        reject(new Error(last || error.message))
      })
    )
  })
}

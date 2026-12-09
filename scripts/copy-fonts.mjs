// Excalidraw fetches its fonts from a CDN unless they are served next to the app.
// Copy them into the renderer's public dir so the app works offline.
import { cpSync, existsSync } from 'node:fs'

const from = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
if (existsSync(from)) cpSync(from, 'src/renderer/public/fonts', { recursive: true })

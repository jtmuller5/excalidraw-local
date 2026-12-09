/// <reference types="vite/client" />
import type { Api } from '../../shared'

declare global {
  interface Window {
    api: Api
    EXCALIDRAW_ASSET_PATH: string | string[] | undefined
  }
}

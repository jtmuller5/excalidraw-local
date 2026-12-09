// Must run before Excalidraw loads: points it at the fonts bundled with the app
// instead of its CDN, so the app works offline.
window.EXCALIDRAW_ASSET_PATH = new URL('.', window.location.href).href

export {}

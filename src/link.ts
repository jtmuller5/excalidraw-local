// Links that open a drawing in the app: `excalidraw-local://open?path=<path in the drawings folder>`.
// An agent can hand one over, and a click (or `open "<link>"`) shows that drawing.
export const LINK_SCHEME = 'excalidraw-local'

/** A link to a drawing, given its path relative to the drawings folder. */
export const drawingLink = (path: string): string => `${LINK_SCHEME}://open?path=${encodeURIComponent(path)}`

/**
 * The absolute file a link points at, or null when it is not one of ours or leaves `root`.
 * A leading slash is read as relative to the root, so a link never reaches outside it.
 */
export function linkTarget(link: string, root: string): string | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  const path = url.searchParams.get('path')
  if (url.protocol !== `${LINK_SCHEME}:` || url.hostname !== 'open' || !path) return null
  // Resolved by hand, not with node:path, so the renderer can import this file too.
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.pop()) return null
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.length ? `${root.replace(/\/+$/, '')}/${parts.join('/')}` : null
}

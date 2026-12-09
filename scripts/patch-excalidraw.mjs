// Tighten how close an arrow end must come to a shape before Excalidraw binds it.
//
// Excalidraw 0.18 binds within max(16, min(25% of the shape's smaller side, 32)) canvas
// pixels, plus a zoom term that grows when zoomed out. On big containers that is a 32px
// band that steals the arrow from the shapes inside them. Here it is 8 screen pixels,
// growing to at most 12 canvas pixels on big shapes. Holding Cmd while dragging still turns
// binding off entirely.
//
// The function has no option, so its body is rewritten in the installed package. Runs
// before every dev and build; it is a no-op once applied, and fails loudly if an
// Excalidraw upgrade changes the code it expects, rather than silently doing nothing.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DIST = 'node_modules/@excalidraw/excalidraw/dist'
const MARK = '/* excalidraw-local: tight binding gap */'
const patches = [
  {
    // Development build (readable).
    from: /return Math\.max\(\s*16,\s*\/\/ bigger bindable boundary for bigger elements\s*Math\.min\(0\.25 \* smallerDimension, 32\),\s*\/\/ keep in sync with the zoomed highlight\s*BINDING_HIGHLIGHT_THICKNESS \/ zoomValue \+ BINDING_HIGHLIGHT_OFFSET\s*\);/,
    to: `return ${MARK} Math.max(8 / zoomValue, Math.min(0.1 * smallerDimension, 12));`
  },
  {
    // Production build (minified): the same expression with short names.
    from: /return Math\.max\(16,Math\.min\(\.25\*(\w+),32\),\w+\/(\w+)\+\w+\)/,
    to: (_m, size, zoom) => `return ${MARK} Math.max(8/${zoom},Math.min(.1*${size},12))`
  }
]

let applied = 0
for (const build of ['dev', 'prod']) {
  for (const name of readdirSync(join(DIST, build)).filter((f) => f.endsWith('.js'))) {
    const file = join(DIST, build, name)
    const text = readFileSync(file, 'utf8')
    if (text.includes(MARK)) {
      applied++
      continue
    }
    for (const { from, to } of patches) {
      if (!from.test(text)) continue
      writeFileSync(file, text.replace(from, to))
      applied++
    }
  }
}
if (applied < 2) {
  console.error(`patch-excalidraw: expected to patch the dev and prod builds, patched ${applied}. Excalidraw changed; update scripts/patch-excalidraw.mjs.`)
  process.exit(1)
}

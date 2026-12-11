import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { Input, Selection } from './inputs'

// What the chat model is told about the open file. A drawing's JSON is mostly ids, seeds
// and versions, so it is described instead: each shape by its label, each arrow by what it
// connects. A page is sent as its HTML.

const MAX_ELEMENTS = 400
const MAX_PAGE_CHARS = 60_000
// A free-standing text this close above an arrow's middle is taken as that arrow's caption,
// which is how sequence diagrams are usually drawn.
const CAPTION_DISTANCE = 40

type El = ExcalidrawElement & {
  text?: string
  name?: string | null
  containerId?: string | null
  points?: readonly (readonly [number, number])[]
  startBinding?: { elementId: string } | null
  endBinding?: { elementId: string } | null
}

const round = (n: number): number => Math.round(n)

/** The app's own properties of an element: its layer, zoom threshold and data (what it is or carries, and where that is defined). */
function tags(el: ExcalidrawElement): string {
  const data = el.customData?.data as { type?: string; fields?: string; source?: string } | undefined
  return [
    typeof el.customData?.schemaType === 'string' ? ` [type ${el.customData.schemaType}${typeof el.customData.schemaName === 'string' ? ` ${el.customData.schemaName}` : ''}]` : '',
    typeof el.customData?.layer === 'string' ? ` [layer ${el.customData.layer}]` : '',
    typeof el.customData?.minZoom === 'number' ? ` [shown from ${Math.round(el.customData.minZoom * 100)}% zoom]` : '',
    data?.type ? (el.type === 'arrow' ? ` carries ${data.type}` : ` is ${data.type}`) : '',
    data?.fields ? ` {${data.fields.replace(/\s*\n\s*/g, '; ')}}` : '',
    data?.source ? ` (defined in ${data.source})` : ''
  ].join('')
}
const quote = (text: string): string => `"${text.replace(/\s+/g, ' ').trim()}"`

export function describeDrawing(
  title: string,
  elements: readonly ExcalidrawElement[],
  selectedIds: Record<string, boolean>,
  inputs: Input[],
  selection: Selection,
  /** Elements the inputs hide right now, so questions about other options can be answered. */
  hidden: readonly ExcalidrawElement[] = []
): string {
  const shownText = describeElements(elements, elements, selectedIds)
  const groups = new Map<string, ExcalidrawElement[]>()
  for (const el of hidden) {
    const when = [
      ...Object.entries((el.customData?.showWhen ?? {}) as Record<string, string | string[]>).map(
        ([name, value]) => `${name} = ${[value].flat().map(quote).join(' or ')}`
      ),
      typeof el.customData?.layer === 'string' ? `the ${quote(el.customData.layer)} layer is on` : '',
      typeof el.customData?.minZoom === 'number' ? `zoomed to ${Math.round(el.customData.minZoom * 100)}% or closer` : ''
    ]
      .filter(Boolean)
      .join(' and ')
    groups.set(when, [...(groups.get(when) ?? []), el])
  }
  const others = [...groups]
    .map(([when, list]) => `\nShown only when ${when} (not on screen now):\n${describeElements(list, [...elements, ...hidden], {})}`)
    .join('\n')
  const chosen = inputs.length
    ? `\nThe drawing has inputs that swap parts of it, and {who} is viewing: ${inputs
        .map((input) => `${input.name} = ${quote(selection[input.name] ?? '')} (options: ${input.options.map(quote).join(', ')})`)
        .join('; ')}.\n`
    : ''
  return `The open file is an Excalidraw drawing titled ${quote(title)}. Coordinates are in canvas pixels, x to the right and y downwards.${chosen}\nOn screen:\n${shownText}${others ? `\n${others}` : ''}`
}

/** One line per element of `elements`, using `context` to name what arrows connect to. */
function describeElements(elements: readonly ExcalidrawElement[], context: readonly ExcalidrawElement[], selectedIds: Record<string, boolean>): string {
  const all = (elements as readonly El[]).filter((el) => !el.isDeleted)
  const everything = (context as readonly El[]).filter((el) => !el.isDeleted)
  const byId = new Map(everything.map((el) => [el.id, el]))
  const labels = new Map<string, string>()
  for (const el of everything) if (el.type === 'text' && el.containerId && el.text) labels.set(el.containerId, el.text)
  const name = (el: El | undefined): string =>
    !el ? 'nothing' : labels.has(el.id) ? quote(labels.get(el.id)!) : el.type === 'frame' && el.name ? quote(el.name) : `a ${el.type}`

  const captions = all.filter((el) => el.type === 'text' && !el.containerId)
  const captionFor = (x: number, y: number): El | undefined =>
    captions.find((t) => Math.abs(t.x + t.width / 2 - x) < t.width / 2 + 20 && y - (t.y + t.height) >= -5 && y - (t.y + t.height) < CAPTION_DISTANCE)

  const used = new Set<string>()
  const lines: string[] = []
  for (const el of all.slice(0, MAX_ELEMENTS)) {
    const at = `at (${round(el.x)}, ${round(el.y)})`
    const mark = (selectedIds[el.id] ? ' [selected]' : '') + tags(el)
    if (el.type === 'text') continue
    if (el.type === 'arrow' || el.type === 'line') {
      const points = el.points ?? []
      const [sx, sy] = points[0] ?? [0, 0]
      const [ex, ey] = points[points.length - 1] ?? [0, 0]
      const from = el.startBinding ? name(byId.get(el.startBinding.elementId)) : `(${round(el.x + sx)}, ${round(el.y + sy)})`
      const to = el.endBinding ? name(byId.get(el.endBinding.elementId)) : `(${round(el.x + ex)}, ${round(el.y + ey)})`
      const caption = labels.get(el.id) ?? captionFor(el.x + (sx + ex) / 2, el.y + (sy + ey) / 2)?.text
      const own = captionFor(el.x + (sx + ex) / 2, el.y + (sy + ey) / 2)
      if (own && !labels.has(el.id)) used.add(own.id)
      const dashed = el.strokeStyle !== 'solid' ? ` ${el.strokeStyle}` : ''
      lines.push(`- ${el.type} #${el.id}${dashed} from ${from} to ${to}${caption ? ` labelled ${quote(caption)}` : ''}${mark}`)
      continue
    }
    const fill = el.backgroundColor && el.backgroundColor !== 'transparent' ? `, fill ${el.backgroundColor}` : ''
    const label = el.type === 'frame' ? (el.name ? ` named ${quote(el.name)}` : '') : labels.has(el.id) ? ` ${quote(labels.get(el.id)!)}` : ''
    lines.push(`- ${el.type} #${el.id}${label} ${at}, ${round(el.width)}×${round(el.height)}${fill}${mark}`)
  }
  for (const el of captions) {
    if (used.has(el.id) || !el.text) continue
    lines.push(`- text #${el.id} ${quote(el.text)} at (${round(el.x)}, ${round(el.y)})${selectedIds[el.id] ? ' [selected]' : ''}`)
  }
  if (all.length > MAX_ELEMENTS) lines.push(`- …and ${all.length - MAX_ELEMENTS} more elements not listed`)
  return lines.join('\n')
}

export function describePage(title: string, html: string): string {
  const clipped = html.length > MAX_PAGE_CHARS ? html.slice(0, MAX_PAGE_CHARS) + '\n<!-- …the rest of the page was cut off -->' : html
  return `The open file is an HTML page titled ${quote(title)}, shown in the app as a web page. Its source:\n\n${clipped}`
}

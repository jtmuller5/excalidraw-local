import { test } from 'node:test'
import assert from 'node:assert/strict'
import { focusEnds, isTraced, trace, TRACE_IN, TRACE_OUT, undim, FADED } from '../src/renderer/src/trace.ts'

let n = 0
const base = (id: string, type: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width: w, height: h, opacity: 100, strokeColor: '#000', isDeleted: false, version: 1, versionNonce: n++, groupIds: [], frameId: null, customData: undefined, ...extra }) as any
const box = (id: string, x: number, y: number, w = 100, h = 60, extra = {}) => base(id, 'rectangle', x, y, w, h, extra)
const arrow = (id: string, from: string, to: string) => base(id, 'arrow', 0, 0, 1, 1, { startBinding: { elementId: from }, endBinding: { elementId: to } })
const label = (id: string, of: string, x: number, y: number) => base(id, 'text', x, y, 40, 20, { containerId: of })
const text = (id: string, x: number, y: number) => base(id, 'text', x, y, 40, 20)

const faded = (els: any[]) => els.filter((e) => e.opacity === FADED).map((e) => e.id).sort()
const get = (els: any[], id: string) => els.find((e) => e.id === id)

// a -> b -> c, d -> b, b -> e
const chain = () => [
  box('a', 0, 0), box('b', 200, 0), box('c', 400, 0), box('d', 200, 200), box('e', 400, 200),
  arrow('ab', 'a', 'b'), arrow('bc', 'b', 'c'), arrow('db', 'd', 'b'), arrow('be', 'b', 'e'),
  label('la', 'a', 10, 10),
]

test('up follows callers to the start, and fades the rest', () => {
  const { elements, count } = trace(chain(), ['b'], 'up')
  assert.equal(count, 3)
  assert.deepEqual(faded(elements), ['bc', 'be', 'c', 'e'])
  assert.equal(get(elements, 'ab').strokeColor, TRACE_IN)
  assert.equal(get(elements, 'la').opacity, 100, 'a kept shape keeps its label')
})

test('down follows where it goes', () => {
  const { elements } = trace(chain(), ['b'], 'down')
  assert.deepEqual(faded(elements), ['a', 'ab', 'd', 'db', 'la'])
  assert.equal(get(elements, 'bc').strokeColor, TRACE_OUT)
})

test('both does not pull in the other callers of what it calls', () => {
  const els = [...chain(), box('f', 600, 0), arrow('fc', 'f', 'c')]
  const { elements } = trace(els, ['a'], 'both')
  assert.ok(faded(elements).includes('f'))
  assert.ok(faded(elements).includes('d'))
  assert.ok(!faded(elements).includes('c'))
})

test('a label traces from its shape, and loops end', () => {
  const els = [...chain(), arrow('ca', 'c', 'a')]
  const { count } = trace(els, ['la'], 'down')
  assert.equal(count, 4)
})

test('choosing a box includes its rows; a reached box keeps only reached rows, plus its containers', () => {
  const els = [
    box('band', -50, -50, 900, 400),
    box('cls', 0, 0, 200, 200), box('m1', 10, 50, 180, 30), box('m2', 10, 100, 180, 30),
    box('svc', 400, 0, 200, 200), box('s1', 410, 50, 180, 30), box('s2', 410, 100, 180, 30),
    text('title', 420, 5), text('pageTitle', 0, -200),
    arrow('x', 'm1', 's1'),
  ]
  const { elements } = trace(els, ['cls'], 'down')
  assert.deepEqual(faded(elements), ['s2'])
})

test('free text over a faded box fades with it', () => {
  const els = [box('a', 0, 0), box('b', 200, 0), box('z', 0, 200), text('zname', 10, 210), arrow('ab', 'a', 'b')]
  assert.ok(faded(trace(els, ['a'], 'down').elements).includes('zname'))
})

test('undim restores colours and opacity exactly, and leaves no trace data', () => {
  const els = chain()
  els[0] = { ...els[0], opacity: 60, customData: { layer: 'x' } }
  const { elements } = trace(els, ['c'], 'up')
  assert.ok(isTraced(elements))
  const back = undim(elements)
  assert.ok(!isTraced(back))
  for (const el of back) {
    const orig = get(els, el.id)
    assert.equal(el.opacity, orig.opacity)
    assert.equal(el.strokeColor, orig.strokeColor)
    assert.deepEqual(el.customData, orig.customData)
  }
})

test('retracing does not stack: the stash keeps the original style', () => {
  const once = trace(chain(), ['b'], 'down').elements
  const twice = trace(once, ['b'], 'up').elements
  assert.ok(undim(twice).every((e: any) => e.opacity === 100 && e.strokeColor === '#000'))
})

test('focus keeps starters or leaves', () => {
  assert.equal(focusEnds(chain(), 'starters').count, 2)
  assert.deepEqual(faded(focusEnds(chain(), 'starters').elements).filter((id) => id.length === 1), ['b', 'c', 'e'])
  assert.deepEqual(faded(focusEnds(chain(), 'leaves').elements).filter((id) => id.length === 1), ['a', 'b', 'd'])
})

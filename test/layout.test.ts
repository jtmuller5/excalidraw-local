import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layered } from '../src/renderer/src/layout.ts'

let n = 0
const base = (id: string, type: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width: w, height: h, opacity: 100, strokeColor: '#000', isDeleted: false, version: 1, versionNonce: n++, groupIds: [], frameId: null, customData: undefined, ...extra }) as any
const box = (id: string, x: number, y: number, w = 100, h = 60, extra = {}) => base(id, 'rectangle', x, y, w, h, extra)
const arrow = (id: string, from: string, to: string) => base(id, 'arrow', 0, 0, 1, 1, { startBinding: { elementId: from }, endBinding: { elementId: to } })
const get = (els: any[], id: string) => els.find((e) => e.id === id)

test('top down puts each callee a step below its deepest caller', () => {
  // a -> b -> c, a -> c, scattered
  const els = [box('c', 0, 0), box('a', 500, 500), box('b', 900, 100), arrow('ab', 'a', 'b'), arrow('bc', 'b', 'c'), arrow('ac', 'a', 'c')]
  const out = layered(els, 'down')
  const y = (id: string) => get(out, id).y
  assert.ok(y('a') < y('b') && y('b') < y('c'))
})

test('left to right uses columns', () => {
  const els = [box('a', 300, 0), box('b', 0, 300), arrow('ab', 'a', 'b')]
  const out = layered(els, 'right')
  assert.ok(get(out, 'a').x + 100 < get(out, 'b').x)
  assert.equal(get(out, 'a').y + 30, get(out, 'b').y + 30)
})

test('a box moves with what is inside it and its label; loops do not hang', () => {
  const els = [
    box('a', 0, 0, 200, 200), box('row', 20, 60, 160, 30), base('lbl', 'text', 30, 65, 40, 20, { containerId: 'row' }),
    box('b', 0, 600), arrow('x', 'b', 'row'), arrow('back', 'row', 'b'),
  ]
  const out = layered(els, 'down')
  const dx = get(out, 'row').x - 20
  const dy = get(out, 'row').y - 60
  assert.equal(get(out, 'a').x, 0 + dx)
  assert.equal(get(out, 'a').y, 0 + dy)
  assert.equal(get(out, 'lbl').y, 65 + dy)
})

test('siblings in one step do not overlap, and unjoined shapes go last', () => {
  const els = [box('a', 0, 0), box('b', 0, 0), box('c', 0, 0), box('lone', 0, 0), arrow('ab', 'a', 'b'), arrow('ac', 'a', 'c')]
  const out = layered(els, 'down')
  const b = get(out, 'b'), c = get(out, 'c')
  assert.equal(b.y, c.y)
  assert.ok(Math.abs(b.x - c.x) >= 100)
  assert.ok(get(out, 'lone').y > b.y)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nest } from '../src/renderer/src/nesting.ts'

let n = 0
const box = (id: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'rectangle', x, y, width: w, height: h, groupIds: [], isDeleted: false, version: 1, versionNonce: n++, frameId: null, customData: undefined, ...extra }) as any
const versions = (els: any[]) => new Map(els.map((e) => [e.id, e.version]))
const get = (els: any[], id: string) => els.find((e) => e.id === id)

test('a shape drawn inside another becomes its child and is grouped with it', () => {
  const machine = box('m', 0, 0, 400, 300)
  const before = versions([machine])
  const proc = box('p', 20, 40, 100, 60)
  const out = nest([machine, proc], before)!
  assert.equal(get(out, 'p').customData.parentId, 'm')
  assert.deepEqual(get(out, 'p').groupIds, ['auto:m'])
  assert.deepEqual(get(out, 'm').groupIds, ['auto:m'])
})

test('groups nest, and children move above their parents', () => {
  const ep = box('e', 30, 50, 40, 20)
  const proc = box('p', 20, 40, 100, 60)
  const machine = box('m', 0, 0, 400, 300)
  // Drawn smallest first, so the machine is on top until nesting fixes the order.
  const out = nest([ep, proc, machine], new Map())!
  assert.deepEqual(out.map((e) => e.id), ['m', 'p', 'e'])
  assert.deepEqual(get(out, 'e').groupIds, ['auto:p', 'auto:m'])
  assert.deepEqual(get(out, 'p').groupIds, ['auto:p', 'auto:m'])
  assert.deepEqual(get(out, 'm').groupIds, ['auto:m'])
})

test('moving a child out of its parent frees it; manual groups are kept', () => {
  const machine = box('m', 0, 0, 400, 300, { groupIds: ['auto:m'] })
  const proc = box('p', 20, 40, 100, 60, { customData: { parentId: 'm' }, groupIds: ['auto:m', 'mine'] })
  const before = versions([machine, proc])
  const moved = { ...proc, x: 600, version: 2 }
  const out = nest([machine, moved], before)!
  assert.equal(get(out, 'p').customData.parentId, undefined)
  assert.deepEqual(get(out, 'p').groupIds, ['mine'])
  assert.deepEqual(get(out, 'm').groupIds, [])
})

test('ungrouping a child by hand detaches it, and nothing changes when nothing moved', () => {
  const machine = box('m', 0, 0, 400, 300, { groupIds: ['auto:m'] })
  const proc = box('p', 20, 40, 100, 60, { customData: { parentId: 'm' }, groupIds: ['auto:m'] })
  const before = versions([machine, proc])
  assert.equal(nest([machine, proc], before), null)
  const ungrouped = { ...proc, groupIds: [], version: 2 }
  const out = nest([{ ...machine, groupIds: [], version: 2 }, ungrouped], before)!
  assert.equal(get(out, 'p').customData.parentId, undefined)
  assert.equal(get(out, 'p').customData.unnested, 'm')
})

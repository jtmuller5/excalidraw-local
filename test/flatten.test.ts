import { test } from 'node:test'
import assert from 'node:assert/strict'
import { flattenTrace } from '../src/renderer/src/flatten.ts'
import { trace, TRACE_OUT } from '../src/renderer/src/trace.ts'
import { parseSchema } from '../src/schema.ts'

let n = 0
const base = (id: string, type: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width: w, height: h, opacity: 100, strokeColor: '#000', isDeleted: false, version: 1, versionNonce: n++, groupIds: [], frameId: null, boundElements: null, customData: undefined, ...extra }) as any
const cls = (id: string, name: string, x: number, y: number, type: string) => base(id, 'rectangle', x, y, 200, 200, { customData: { schemaType: type, schemaName: name, data: { source: `/src/${name}.java:1` } } })
const row = (id: string, parent: string, name: string, x: number, y: number) => base(id, 'rectangle', x, y, 180, 30, { customData: { parentId: parent, schemaName: name } })
const arrow = (id: string, from: string, to: string) => base(id, 'arrow', 0, 0, 1, 1, { startBinding: { elementId: from }, endBinding: { elementId: to } })
const schema = parseSchema({ types: [{ name: 'Service' }, { name: 'DAO' }] })

// Svc.a -> Dao.x, Svc.a -> Svc.b -> Dao.y, Dao.y -> Svc.a (a loop), and Other.z untouched.
const drawing = () => [
  cls('svc', 'Svc', 0, 0, 'service'), row('a', 'svc', 'a()', 10, 40), row('b', 'svc', 'b()', 10, 80),
  cls('dao', 'Dao', 400, 0, 'dao'), row('x', 'dao', 'x()', 410, 40), row('y', 'dao', 'y()', 410, 80),
  cls('oth', 'Other', 800, 0, 'dao'), row('z', 'oth', 'z()', 810, 40),
  arrow('ax', 'a', 'x'), arrow('ab', 'a', 'b'), arrow('by', 'b', 'y'), arrow('ya', 'y', 'a'), arrow('zx', 'z', 'x'),
]

const flat = () => flattenTrace(trace(drawing(), ['a'], 'down').elements, schema, 'Trace of a()')
const boxes = (els: any[], name: string) => els.filter((e) => e.type === 'rectangle' && e.customData?.schemaName === name && !e.customData?.parentId)
const rowsOf = (els: any[], box: any) => els.filter((e) => e.customData?.parentId === box.id && e.type === 'rectangle').map((r) => r.customData.schemaName)

test('one step per call, and a class at every step one of its methods is on', () => {
  const els = flat()
  const svc = boxes(els, 'Svc')
  assert.equal(svc.length, 2, 'Svc holds a() at step 1 and b() at step 2')
  assert.deepEqual(svc.map((b) => rowsOf(els, b)).sort(), [['a()'], ['b()']])
  const dao = boxes(els, 'Dao')
  assert.deepEqual(dao.map((b) => rowsOf(els, b)).sort(), [['x()'], ['y()']])
  const ys = (name: string) => els.find((e) => e.customData?.schemaName === name && e.customData?.parentId).y
  assert.ok(ys('a()') < ys('x()') && ys('a()') < ys('b()') && ys('b()') < ys('y()'))
})

test('what the trace left out is not copied, and code links come along', () => {
  const els = flat()
  assert.equal(boxes(els, 'Other').length, 0)
  assert.equal(boxes(els, 'Svc')[0].customData.data.source, '/src/Svc.java:1')
})

test('arrows join the copies, keep the trace colours, and loops end', () => {
  const els = flat()
  const arrows = els.filter((e) => e.type === 'arrow')
  assert.equal(arrows.length, 4)
  assert.ok(arrows.every((a) => a.strokeColor === TRACE_OUT))
  const ids = new Set(els.map((e) => e.id))
  assert.ok(arrows.every((a) => ids.has(a.startBinding.elementId) && ids.has(a.endBinding.elementId)))
})

test('each step has a band per type', () => {
  const els = flat()
  const bands = els.filter((e) => e.customData?.layoutShape === 'band')
  assert.ok(bands.length >= 3)
})

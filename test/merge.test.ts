import { test } from 'node:test'
import assert from 'node:assert/strict'
import { highlight, mergeDrawings, renamed, sourcesOf, undim } from '../src/renderer/src/merge.ts'
import { bands, layoutOf } from '../src/renderer/src/layout.ts'
import { FADED, isTraced } from '../src/renderer/src/trace.ts'
import { parseSchema, schemaFolders, tint } from '../src/schema.ts'

let n = 0
const base = (id: string, type: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width: w, height: h, opacity: 100, strokeColor: '#000', isDeleted: false, version: 1, versionNonce: n++, groupIds: [], frameId: null, boundElements: null, customData: undefined, ...extra }) as any
const cls = (id: string, name: string, x: number, y: number, type = 'service', h = 120) => base(id, 'rectangle', x, y, 200, h, { customData: { schemaType: type, schemaName: name } })
const row = (id: string, parent: string, name: string, x: number, y: number) => base(id, 'rectangle', x, y, 180, 30, { customData: { parentId: parent, schemaName: name } })
const arrow = (id: string, from: string, to: string) => base(id, 'arrow', 0, 0, 1, 1, { startBinding: { elementId: from }, endBinding: { elementId: to } })
const schema = parseSchema({ types: [{ name: 'Service', color: '#1971c2' }, { name: 'DAO' }, { name: 'Outside', side: true }] })
const live = (els: any[]) => els.filter((e) => !e.isDeleted)

test('renamed prefixes ids and every reference', () => {
  const out = renamed([cls('a', 'A', 0, 0), base('t', 'text', 0, 0, 10, 10, { containerId: 'a' }), arrow('x', 'a', 'a')], 'p-')
  assert.deepEqual(out.map((e: any) => e.id), ['p-a', 'p-t', 'p-x'])
  assert.equal((out[1] as any).containerId, 'p-a')
  assert.equal((out[2] as any).startBinding.elementId, 'p-a')
})

test('a thing in two drawings is drawn once, with the rows the second adds appended', () => {
  const one = [cls('s', 'OfferService', 0, 0), row('r1', 's', 'get()', 10, 40), row('r2', 's', 'list()', 10, 78)]
  const two = [cls('s', 'OfferService', 500, 500), row('q1', 's', 'get()', 510, 540), row('q2', 's', 'save()', 510, 578)]
  const out = live(mergeDrawings([{ name: 'one', elements: one }, { name: 'two', elements: two }], schema))
  const boxes = out.filter((e) => e.customData?.schemaName === 'OfferService')
  assert.equal(boxes.length, 1)
  const rows = out.filter((e) => e.customData?.parentId === boxes[0].id)
  assert.deepEqual(rows.map((r) => r.customData.schemaName).sort(), ['get()', 'list()', 'save()'])
  const save = rows.find((r) => r.customData.schemaName === 'save()')
  assert.ok(save.y + save.height <= boxes[0].y + boxes[0].height, 'the box grew to hold the new row')
  assert.deepEqual(boxes[0].customData.mergeSources, ['one', 'two'])
  assert.deepEqual(rows.find((r) => r.customData.schemaName === 'get()').customData.mergeSources, ['one', 'two'])
})

test('arrows follow the shape they now join, and an arrow found twice is drawn once for both', () => {
  const one = [cls('s', 'Svc', 0, 0), cls('d', 'Dao', 0, 300, 'dao'), arrow('x', 's', 'd')]
  const two = [cls('s2', 'Svc', 0, 0), cls('d2', 'Dao', 0, 300, 'dao'), arrow('y', 's2', 'd2')]
  const out = live(mergeDrawings([{ name: 'one', elements: one }, { name: 'two', elements: two }], schema))
  const arrows = out.filter((e) => e.type === 'arrow')
  assert.equal(arrows.length, 1)
  assert.deepEqual(arrows[0].customData.mergeSources, ['one', 'two'])
  const ids = new Set(out.map((e) => e.id))
  assert.ok(ids.has(arrows[0].startBinding.elementId) && ids.has(arrows[0].endBinding.elementId))
})

test('ids never collide across drawings', () => {
  const out = live(mergeDrawings([{ name: 'a', elements: [cls('x', 'One', 0, 0)] }, { name: 'b', elements: [cls('x', 'Two', 0, 0)] }], schema))
  const ids = out.map((e) => e.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(out.filter((e) => e.type === 'rectangle' && !e.customData?.layoutShape).length, 2)
})

test('highlight fades what a source did not add; undim restores it', () => {
  const out = mergeDrawings([{ name: 'a', elements: [cls('x', 'One', 0, 0)] }, { name: 'b', elements: [cls('y', 'Two', 0, 0)] }], schema)
  assert.deepEqual(sourcesOf(out), ['a', 'b'])
  const lit = highlight(out, 'a')
  const two = lit.find((e: any) => e.customData?.schemaName === 'Two')!
  assert.equal(two.opacity, FADED)
  assert.equal(lit.find((e: any) => e.customData?.schemaName === 'One')!.opacity, 100)
  assert.ok(!isTraced(undim(lit)))
})

test('bands stack in schema order, side types go to the right, layout reads back', () => {
  const els = [cls('d', 'Dao', 0, 0, 'dao'), cls('s', 'Svc', 0, 400), cls('o', 'Ext', 0, 800, 'outside'), arrow('x', 's', 'd'), arrow('y', 's', 'o')]
  const out = live(bands(els, schema))
  const get = (id: string) => out.find((e) => e.id === id)
  assert.ok(get('s').y < get('d').y, 'services above DAOs')
  assert.ok(get('o').x > get('s').x + 200 && get('o').x > get('d').x + 200, 'outside to the right')
  assert.equal(layoutOf(out), 'bands')
  const band = out.find((e) => e.customData?.band === 'service')
  assert.equal(band.backgroundColor, tint('#1971c2'))
  // A second layout replaces the bands rather than adding more.
  const again = live(bands(out, schema))
  assert.equal(again.filter((e) => e.customData?.layoutShape === 'band').length, 3)
})

test('package groups come from the folder a shape is defined in', () => {
  const src = (p: string) => ({ data: { source: p } })
  const els = [
    base('a', 'rectangle', 0, 0, 100, 60, { customData: { schemaType: 'service', ...src('/x/offer/A.java:1') } }),
    base('b', 'rectangle', 0, 0, 100, 60, { customData: { schemaType: 'service', ...src('/x/offer/B.java:1') } }),
    base('c', 'rectangle', 0, 0, 100, 60, { customData: { schemaType: 'service', ...src('/x/card/C.java:1') } }),
  ]
  const out = live(bands(els, schema))
  const groups = out.filter((e) => e.customData?.layoutShape === 'group')
  assert.equal(groups.length, 2)
  const inGroup = (el: any, g: any) => el.x >= g.x && el.x + el.width <= g.x + g.width
  const offer = groups.find((g) => out.some((t) => t.id === g.id + '-label' && t.text === 'offer'))
  assert.ok(inGroup(out.find((e) => e.id === 'a'), offer) && inGroup(out.find((e) => e.id === 'b'), offer))
})

test('schemas parse, look up nearest first, and tint', () => {
  assert.deepEqual(parseSchema('{"types":[{"name":"Data Access"},{"name":"Data Access"},{"id":"x"}]}').types, [{ id: 'data-access', name: 'Data Access' }])
  assert.deepEqual(parseSchema('not json').types, [])
  assert.deepEqual(schemaFolders('a/b/c.excalidraw', false), ['a/b', 'a', ''])
  assert.deepEqual(schemaFolders('a/b', true), ['a/b', 'a', ''])
  assert.equal(tint('#000000', 0.5), '#808080')
})

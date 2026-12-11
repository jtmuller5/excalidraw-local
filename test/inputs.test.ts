import { test } from 'node:test'
import assert from 'node:assert/strict'
import { split } from '../src/renderer/src/inputs.ts'

const el = (id: string, type: string, extra: Record<string, unknown> = {}) => ({ id, type, customData: undefined, ...extra }) as any

test('an arrow into a hidden layer is held back with it, label and all', () => {
  const els = [
    el('a', 'rectangle'),
    el('c', 'rectangle', { customData: { layer: 'impl' } }),
    el('ac', 'arrow', { startBinding: { elementId: 'a' }, endBinding: { elementId: 'c' } }),
    el('acl', 'text', { containerId: 'ac' }),
    el('free', 'arrow', { startBinding: { elementId: 'a' }, endBinding: null }),
  ]
  const { shown, hidden } = split(els, { selection: {}, hiddenLayers: ['impl'], zoom: null })
  assert.deepEqual(shown.map((e) => e.id), ['a', 'free'])
  assert.deepEqual(hidden.map((e) => e.id), ['c', 'ac', 'acl'])
})

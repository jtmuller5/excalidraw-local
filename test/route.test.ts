import { test } from 'node:test'
import assert from 'node:assert/strict'
import { route } from '../src/renderer/src/route.ts'
import type { Point, Rect } from '../src/renderer/src/route.ts'

const hits = (path: Point[], r: Rect) =>
  path.some((p, i) => i > 0 && Math.max(p[0], path[i - 1][0]) > r.x && Math.min(p[0], path[i - 1][0]) < r.x + r.width && Math.max(p[1], path[i - 1][1]) > r.y && Math.min(p[1], path[i - 1][1]) < r.y + r.height)

test('a route goes around a box in the way, at right angles', () => {
  const wall: Rect = { x: 100, y: -100, width: 50, height: 200 }
  const path = route([0, 0], 'right', [300, 0], 'left', [wall])!
  assert.ok(path)
  assert.ok(!hits(path, wall))
  for (let i = 1; i < path.length; i++) assert.ok(path[i][0] === path[i - 1][0] || path[i][1] === path[i - 1][1])
})

test('two rows stacked are joined on the right, out and back in', () => {
  const between: Rect = { x: 0, y: 40, width: 200, height: 30 }
  const path = route([206, 20], 'right', [206, 100], 'right', [between])!
  assert.ok(path && !hits(path, between))
  assert.ok(Math.max(...path.map((p) => p[0])) > 206)
})

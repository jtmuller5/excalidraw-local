// Right-angled routes around boxes. A route runs along a sparse grid made from the edges of
// the boxes near the two ends (plus a margin), so it keeps to the gaps between them. A*
// finds the cheapest: length, plus a penalty for each bend, so routes stay simple.

export type Point = [number, number]
export type Rect = { x: number; y: number; width: number; height: number }
export type Side = 'left' | 'right' | 'top' | 'bottom'

// How far a route keeps from boxes, and how far it runs straight out before turning: tighter
// settings are tried when boxes sit close together.
const SPACINGS: [number, number][] = [
  [14, 18],
  [8, 8],
  [3, 3]
]
const BEND = 60
const NEAR = 400

const out = (p: Point, side: Side, by: number): Point =>
  side === 'left' ? [p[0] - by, p[1]] : side === 'right' ? [p[0] + by, p[1]] : side === 'top' ? [p[0], p[1] - by] : [p[0], p[1] + by]

const inside = (p: Point, r: Rect): boolean => p[0] > r.x && p[0] < r.x + r.width && p[1] > r.y && p[1] < r.y + r.height
const crosses = (a: Point, b: Point, r: Rect): boolean =>
  Math.max(a[0], b[0]) > r.x && Math.min(a[0], b[0]) < r.x + r.width && Math.max(a[1], b[1]) > r.y && Math.min(a[1], b[1]) < r.y + r.height

/** How far to go out from `p` by `side` to be clear of the box `hold` that `p` sits in. */
function clear(p: Point, side: Side, margin: number, stub: number, hold?: Rect): number {
  if (!hold) return stub
  const gap = side === 'left' ? p[0] - hold.x : side === 'right' ? hold.x + hold.width - p[0] : side === 'top' ? p[1] - hold.y : hold.y + hold.height - p[1]
  return Math.max(0, gap) + margin + stub
}

/**
 * A route from `s` (leaving by `sideS`) to `t` (arriving by `sideT`) that misses every
 * obstacle, or null. `holdS` and `holdT` are boxes an end sits inside (a method row's class):
 * the route leaves them straight out before it turns, and goes round them otherwise.
 */
export function route(s: Point, sideS: Side, t: Point, sideT: Side, obstacles: Rect[], holdS?: Rect, holdT?: Rect): Point[] | null {
  if (holdS && holdS !== holdT) obstacles = [...obstacles, holdS]
  if (holdT) obstacles = [...obstacles, holdT]
  for (const [margin, stub] of SPACINGS) {
    const found = search(s, sideS, t, sideT, obstacles, margin, out(s, sideS, clear(s, sideS, margin, stub, holdS)), out(t, sideT, clear(t, sideT, margin, stub, holdT)))
    if (found) return found
  }
  return null
}

function search(s: Point, sideS: Side, t: Point, sideT: Side, obstacles: Rect[], MARGIN: number, a: Point, b: Point): Point[] | null {
  const box = {
    x: Math.min(a[0], b[0]) - NEAR,
    y: Math.min(a[1], b[1]) - NEAR,
    width: Math.abs(a[0] - b[0]) + NEAR * 2,
    height: Math.abs(a[1] - b[1]) + NEAR * 2
  }
  const near = obstacles
    .filter((r) => crosses([r.x, r.y], [r.x + r.width, r.y + r.height], box))
    .map((r) => ({ x: r.x - MARGIN, y: r.y - MARGIN, width: r.width + MARGIN * 2, height: r.height + MARGIN * 2 }))
  if (near.some((r) => inside(a, r) || inside(b, r))) return null
  const xs = [...new Set([a[0], b[0], ...near.flatMap((r) => [r.x, r.x + r.width])].map(Math.round))].sort((p, q) => p - q)
  const ys = [...new Set([a[1], b[1], ...near.flatMap((r) => [r.y, r.y + r.height])].map(Math.round))].sort((p, q) => p - q)
  const key = (i: number, j: number): number => i * ys.length + j
  const free = (p: Point): boolean => !near.some((r) => inside(p, r))
  const start = [xs.indexOf(Math.round(a[0])), ys.indexOf(Math.round(a[1]))]
  const goal = [xs.indexOf(Math.round(b[0])), ys.indexOf(Math.round(b[1]))]
  const h = (i: number, j: number): number => Math.abs(xs[i] - xs[goal[0]]) + Math.abs(ys[j] - ys[goal[1]])

  // State: grid point and the direction it was reached in (0 horizontal, 1 vertical).
  type Node = { i: number; j: number; d: number; g: number; f: number; from: Node | null }
  const heap: Node[] = []
  const push = (n: Node): void => {
    heap.push(n)
    for (let k = heap.length - 1; k > 0; ) {
      const p = (k - 1) >> 1
      if (heap[p].f <= heap[k].f) break
      ;[heap[p], heap[k]] = [heap[k], heap[p]]
      k = p
    }
  }
  const pop = (): Node => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      for (let k = 0; ; ) {
        const l = k * 2 + 1
        const r = l + 1
        let m = k
        if (l < heap.length && heap[l].f < heap[m].f) m = l
        if (r < heap.length && heap[r].f < heap[m].f) m = r
        if (m === k) break
        ;[heap[m], heap[k]] = [heap[k], heap[m]]
        k = m
      }
    }
    return top
  }
  const firstDir = sideS === 'left' || sideS === 'right' ? 0 : 1
  const lastDir = sideT === 'left' || sideT === 'right' ? 0 : 1
  const best = new Map<number, number>()
  push({ i: start[0], j: start[1], d: firstDir, g: 0, f: h(start[0], start[1]), from: null })
  let found: Node | null = null
  let steps = 0
  while (heap.length && steps++ < 60000) {
    const n = pop()
    if (n.i === goal[0] && n.j === goal[1]) {
      found = n
      break
    }
    const seen = key(n.i, n.j) * 2 + n.d
    if ((best.get(seen) ?? Infinity) < n.g) continue
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const i = n.i + di
      const j = n.j + dj
      if (i < 0 || j < 0 || i >= xs.length || j >= ys.length) continue
      const p: Point = [xs[i], ys[j]]
      const q: Point = [xs[n.i], ys[n.j]]
      if (!free(p) || near.some((r) => crosses(q, p, r))) continue
      const d = di ? 0 : 1
      const atGoal = i === goal[0] && j === goal[1]
      const g = n.g + Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + (d !== n.d ? BEND : 0) + (atGoal && d !== lastDir ? BEND : 0)
      const k = key(i, j) * 2 + d
      if ((best.get(k) ?? Infinity) <= g) continue
      best.set(k, g)
      push({ i, j, d, g, f: g + h(i, j), from: n })
    }
  }
  if (!found) return null
  const path: Point[] = []
  for (let n: Node | null = found; n; n = n.from) path.unshift([xs[n.i], ys[n.j]])
  return [s, ...path, t]
}

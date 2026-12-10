import { test } from 'node:test'
import assert from 'node:assert/strict'
import { drawingLink, linkTarget } from '../src/link.ts'

const root = '/Users/me/Excalidraw'

test('a link round-trips a path with spaces and parentheses', () => {
  const path = 'Work/Flows (v2)/Sign up.excalidraw'
  assert.equal(linkTarget(drawingLink(path), root), `${root}/${path}`)
})

test('a path that climbs out of the folder is refused', () => {
  assert.equal(linkTarget(drawingLink('../secret.excalidraw'), root), null)
  assert.equal(linkTarget(drawingLink('a/../../x.excalidraw'), root), null)
})

test('the wrong host, scheme or a missing path is refused', () => {
  assert.equal(linkTarget('excalidraw-local://show?path=a.excalidraw', root), null)
  assert.equal(linkTarget('https://open?path=a.excalidraw', root), null)
  assert.equal(linkTarget('excalidraw-local://open', root), null)
  assert.equal(linkTarget('not a link', root), null)
})

test('an absolute path is read inside the folder', () => {
  assert.equal(linkTarget(drawingLink('/etc/passwd'), root), `${root}/etc/passwd`)
})

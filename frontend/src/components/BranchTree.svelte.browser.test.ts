// The tree of a long conversation in a real browser: it opens on the current point,
// which needs real heights and a dialog that is really shown.
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { mount, tick, unmount } from 'svelte'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import BranchTree from './BranchTree.svelte'
import type { TabState } from '../lib/tab.svelte'

const POINTS = 80

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

/** Opens the tree of a conversation taller than the window, the current point being the one at leaf. */
async function open(leaf: number) {
  await page.viewport(1000, 700)
  const rows = Array.from({ length: POINTS }, (_, i) => ({ id: `e${i}`, depth: 0, kind: 'user', text: `Point ${i}`, label: '', active: true, leaf: i === leaf, start: false }))
  const tab = { tree: { rows: () => rows }, branchBlock: null, moving: null, entriesError: '' } as unknown as TabState
  app = mount(BranchTree, { target: document.body, props: { tab, onClose: () => {} } })
  await tick()
  await new Promise((r) => requestAnimationFrame(r))
}

/** Whether el is whole inside the box, and so in sight. */
function inside(el: Element, box: Element) {
  const e = el.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  return e.height > 0 && e.top >= b.top && e.bottom <= b.bottom
}

test.each([
  ['the last', POINTS - 1],
  ['one in the middle', POINTS / 2],
  ['the first', 0],
])('opens with the current point in sight: %s', async (_, leaf) => {
  await open(leaf)
  const list = document.querySelector('.rows')!
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight * 2)
  expect(inside(document.querySelector('.row.leaf')!, list)).toBe(true)
  // Only the list scrolls: the dialog's title stays where it was.
  expect(inside(document.querySelector('h2')!, document.querySelector('dialog')!)).toBe(true)
})

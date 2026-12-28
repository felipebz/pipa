// The tree of a long conversation in a real browser: it opens on the current point,
// which needs real heights and a dialog that is really shown, and the keys go through it.
import { afterEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, tick, unmount } from 'svelte'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import BranchTree from './BranchTree.svelte'
import { SessionTree, type Entry } from '../lib/branches'
import type { TabState } from '../lib/tab.svelte'
import { settle } from '../test-settle'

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

const prompt = (id: string, parentId?: string): Entry => ({ id, parentId, type: 'message', role: 'user', time: id, text: `Point ${id}` })
/** A straight conversation of n prompts. */
const line = (n: number) => Array.from({ length: n }, (_, i) => prompt(`e${100 + i}`, i ? `e${99 + i}` : undefined))

/** Opens the tree of these entries, which can change as it shows. */
async function openOn(entries: Entry[], leaf: string, block: string | null = null) {
  await page.viewport(1000, 700)
  const shown = show(entries, leaf, block)
  await settle()
  return shown
}

function show(entries: Entry[], leaf: string, block: string | null = null) {
  const s = $state({ at: { entries, leaf }, block })
  const moveTo = vi.fn<(id: string, summarize: boolean) => Promise<boolean>>(async () => false)
  const tab = {
    get tree() {
      return new SessionTree(s.at.entries, s.at.leaf)
    },
    get branchBlock() {
      return s.block
    },
    moving: null,
    entriesError: '',
    moveTo,
  } as unknown as TabState
  app = mount(BranchTree, { target: document.body, props: { tab, onClose: () => {} } })
  return { s, moveTo }
}

const list = () => document.querySelector('.rows')!
const panel = () => document.querySelector('.panel')
const all = () => [...document.querySelectorAll<HTMLButtonElement>('.row')]
/** The text of the row that has the focus; else null. */
const on = () => document.activeElement?.closest('.row')?.querySelector('.text')?.textContent ?? null
const press = async (keys: string) => {
  await userEvent.keyboard(keys)
  await settle()
}

test('a long conversation opens at its end, with the focus there and nothing moved', async () => {
  const { moveTo } = await openOn(line(80), 'e179')
  expect(on()).toBe('Point e179')
  expect(inside(document.activeElement!, list())).toBe(true)
  expect(moveTo).not.toHaveBeenCalled()
})

test('with branches the focus is on the current point, not on the last row', async () => {
  // The branch being used is drawn last, and it goes on below the current point of the other.
  const side = Array.from({ length: 40 }, (_, i) => prompt(`s${100 + i}`, i ? `s${99 + i}` : 'e110'))
  await openOn([...line(60), ...side], 'e130')
  expect(on()).toBe('Point e130')
  expect(on()).not.toBe(all().at(-1)!.querySelector('.text')!.textContent)
  expect(inside(document.activeElement!, list())).toBe(true)
})

test('without a current point it opens on the last row', async () => {
  await openOn(line(80), '')
  expect(document.querySelector('.row.leaf')).toBe(null)
  expect(on()).toBe('Point e179')
  expect(inside(document.activeElement!, list())).toBe(true)
})

test('the arrows go between the rows and stop at the ends, the focused one always in sight', async () => {
  const { moveTo } = await openOn(line(80), 'e140')
  const seen = async (keys: string, text: string) => {
    await press(keys)
    expect(on()).toBe(text)
    expect(inside(document.activeElement!, list())).toBe(true)
  }
  await seen('{ArrowDown}', 'Point e141')
  await seen('{ArrowUp}{ArrowUp}', 'Point e139')
  for (let i = 0; i < 25; i++) await userEvent.keyboard('{ArrowUp}')
  await seen('{ArrowUp}', 'Point e113')
  await seen('{Home}', 'Point e100')
  await seen('{ArrowUp}', 'Point e100')
  await seen('{End}', 'Point e179')
  await seen('{ArrowDown}', 'Point e179')
  expect(moveTo).not.toHaveBeenCalled()
  await press('{ArrowUp}{Enter}')
  expect(moveTo.mock.calls).toEqual([['e178', false]])
})

test('Tab leaves the list and comes back to the row it left', async () => {
  await openOn(line(80), 'e140')
  await press('{ArrowDown}{Tab}')
  expect(document.activeElement).toBe(document.querySelector('.sum input'))
  await press('{Shift>}{Tab}{/Shift}')
  expect(on()).toBe('Point e141')
  await press('{Shift>}{Tab}{/Shift}')
  expect(document.activeElement).toBe(document.querySelector('.x'))
})

test('the Enter that opened it, still held, chooses nothing', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  let opened: ReturnType<typeof show> | undefined
  opener.onclick = () => (opened = show(line(80), 'e140'))
  opener.focus()
  let held = 0
  const count = (e: KeyboardEvent) => e.repeat && on() && held++
  window.addEventListener('keydown', count, true)
  await userEvent.keyboard('{Enter>100/}')
  window.removeEventListener('keydown', count, true)
  await settle()
  expect(held).toBeGreaterThan(0)
  expect(on()).toBe('Point e140')
  expect(opened!.moveTo).not.toHaveBeenCalled()
  await press('{Enter}')
  expect(opened!.moveTo).toHaveBeenCalledOnce()
})

test('with no rows, or with them disabled, the focus is on the window', async () => {
  const { s } = await openOn(line(80), 'e140', 'busy')
  expect(document.activeElement).toBe(panel())
  expect(inside(document.querySelector('.row.leaf')!, list())).toBe(true)
  // Once they can be used it stays there: the user goes to them with Tab.
  s.block = null
  await settle()
  expect(document.activeElement).toBe(panel())
  unmount(app!)
  await openOn([], '')
  expect(document.activeElement).toBe(panel())
})

test('entries that change leave the focus and the scroll where the user has them', async () => {
  const { s } = await openOn(line(80), 'e179')
  await press('{Home}{ArrowDown}')
  list().scrollTop = 300
  await settle()
  s.at = { entries: line(90), leaf: 'e189' }
  await settle()
  expect(all()).toHaveLength(90)
  expect(on()).toBe('Point e101')
  expect(list().scrollTop).toBe(300)
  document.querySelector<HTMLElement>('.sum input')!.focus()
  s.at = { entries: line(95), leaf: 'e194' }
  await settle()
  expect(document.activeElement).toBe(document.querySelector('.sum input'))
  expect(list().scrollTop).toBe(300)
})

test('a row that is disabled under the focus gives it to the window, and has it back after', async () => {
  const { s } = await openOn(line(80), 'e140')
  await press('{ArrowDown}')
  s.block = 'moving'
  await settle()
  expect(document.activeElement).toBe(panel())
  s.block = null
  await settle()
  expect(on()).toBe('Point e141')
  // One that goes away leaves it to the current point.
  s.at = { entries: line(10), leaf: 'e109' }
  await settle()
  expect(on()).toBe('Point e109')
})

test('the focus shows on the current row too, apart from its own background, opened by the mouse as well', async () => {
  const opener = document.createElement('button')
  opener.textContent = 'Tree'
  opener.onclick = () => show(line(5), 'e102')
  document.body.append(opener)
  await userEvent.click(opener)
  await settle()
  expect(on()).toBe('Point e102')
  const ring = (el: Element) => getComputedStyle(el).outlineStyle
  const [current, other] = [all()[2], all()[1]]
  expect([ring(current), ring(other)]).toEqual(['solid', 'none'])
  await press('{ArrowUp}')
  expect([ring(current), ring(other)]).toEqual(['none', 'solid'])
  expect(getComputedStyle(current).backgroundColor).not.toBe(getComputedStyle(other).backgroundColor)
})

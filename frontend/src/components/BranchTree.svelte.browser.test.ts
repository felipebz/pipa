// The tree of a long conversation in a real browser: it opens on the current point,
// which needs real heights and a dialog that is really shown, and the keys go through it.
import { afterEach, describe, expect, test, vi } from 'vitest'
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

const onGoTo = vi.fn<(key: string) => void>()
let app: Record<string, unknown> | null = null
afterEach(() => {
  onGoTo.mockClear()
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

/** Opens the tree of a conversation taller than the window, the current point being the one at leaf. */
async function open(leaf: number) {
  await page.viewport(1000, 700)
  const rows = Array.from({ length: POINTS }, (_, i) => ({ id: `e${i}`, depth: 0, kind: 'user', text: `Point ${i}`, label: '', active: true, leaf: i === leaf, start: false }))
  const tab = { tree: { rows: () => rows }, messageKeys: () => new Map(), nearOlder: new Set(), branchBlock: null, moving: null, entriesError: '' } as unknown as TabState
  app = mount(BranchTree, { target: document.body, props: { tab, onClose: () => {}, onGoTo } })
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

function show(entries: Entry[], leaf: string, block: string | null = null, inChat = true) {
  const s = $state({ at: { entries, leaf }, block })
  const moveTo = vi.fn<(id: string, summarize: boolean) => Promise<boolean>>(async () => false)
  const tab = {
    get tree() {
      return new SessionTree(s.at.entries, s.at.leaf)
    },
    get branchBlock() {
      return s.block
    },
    /** Every point is in the chat, under its own id. */
    nearOlder: new Set(),
    messageKeys: () => new Map(inChat ? s.at.entries.map((e) => [e.id, `k-${e.id}`]) : []),
    entryText: async (id: string) => [Array.from({ length: 60 }, (_, i) => `Line ${i} of ${id}`).join('\n\n')],
    moving: null,
    entriesError: '',
    moveTo,
  } as unknown as TabState
  app = mount(BranchTree, { target: document.body, props: { tab, onClose: () => {}, onGoTo } })
  return { s, moveTo }
}

const list = () => document.querySelector('.rows')!
const panel = () => document.querySelector('.panel')
const all = () => [...document.querySelectorAll<HTMLElement>('.row')]
const row = () => document.activeElement!.closest('.row')!
/** The text of the row that has the focus; else null. */
const on = () => document.activeElement?.closest('.row')?.querySelector('.text')?.textContent ?? null
const press = async (keys: string) => {
  await userEvent.keyboard(keys)
  await settle()
}

test('a long conversation opens at its end, with the focus there and nothing moved', async () => {
  const { moveTo } = await openOn(line(80), 'e179')
  expect(on()).toBe('Point e179')
  expect(inside(row(), list())).toBe(true)
  expect(moveTo).not.toHaveBeenCalled()
})

test('with branches the focus is on the current point, not on the last row', async () => {
  // The branch being used is drawn last, and it goes on below the current point of the other.
  const side = Array.from({ length: 40 }, (_, i) => prompt(`s${100 + i}`, i ? `s${99 + i}` : 'e110'))
  await openOn([...line(60), ...side], 'e130')
  expect(on()).toBe('Point e130')
  expect(on()).not.toBe(all().at(-1)!.querySelector('.text')!.textContent)
  expect(inside(row(), list())).toBe(true)
})

test('without a current point it opens on the last row', async () => {
  await openOn(line(80), '')
  expect(document.querySelector('.row.leaf')).toBeNull()
  expect(on()).toBe('Point e179')
  expect(inside(row(), list())).toBe(true)
})

test('the arrows go between the rows and stop at the ends, the focused one always in sight', async () => {
  const { moveTo } = await openOn(line(80), 'e140')
  const seen = async (keys: string, text: string) => {
    await press(keys)
    expect(on()).toBe(text)
    expect(inside(row(), list())).toBe(true)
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
  await press('{Home}{ArrowDown}{Enter}')
  expect(onGoTo.mock.calls).toEqual([['k-e101']])
  expect(moveTo).not.toHaveBeenCalled()
})

test("Tab goes from the row to its button, then out of the list, and comes back the same way; the arrows go on from the button's row", async () => {
  const { moveTo } = await openOn(line(80), 'e140')
  const button = () => (document.activeElement!.matches('.act') ? on() : null)
  await press('{ArrowDown}{Tab}')
  expect(button()).toBe('Point e141')
  expect(getComputedStyle(document.activeElement!).opacity).toBe('1')
  await press('{ArrowDown}')
  expect([button(), on()]).toEqual([null, 'Point e142'])
  await press('{Tab}{ArrowUp}{Tab}{Enter}')
  expect(moveTo.mock.calls).toEqual([['e141', false]])
  expect(onGoTo).not.toHaveBeenCalled()
  await press('{Tab}')
  expect(document.activeElement).toBe(document.querySelector('.sum input'))
  await press('{Shift>}{Tab}{/Shift}')
  expect(button()).toBe('Point e141')
  await press('{Shift>}{Tab}{/Shift}')
  expect([button(), on()]).toEqual([null, 'Point e141'])
  await press('{Shift>}{Tab}{/Shift}')
  expect(document.activeElement).toBe(document.querySelector('.x'))
})

test('the Enter that opened it, still held, chooses nothing', async () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.onclick = () => show(line(80), 'e140')
  opener.focus()
  let held = 0
  const count = (e: KeyboardEvent) => e.repeat && on() && held++
  window.addEventListener('keydown', count, true)
  await userEvent.keyboard('{Enter>100/}')
  window.removeEventListener('keydown', count, true)
  await settle()
  expect(held).toBeGreaterThan(0)
  expect(on()).toBe('Point e140')
  expect(onGoTo).not.toHaveBeenCalled()
  await press('{Enter}')
  expect(onGoTo.mock.calls).toEqual([['k-e140']])
})

test('with no rows the focus is on the window', async () => {
  await openOn([], '')
  expect(document.activeElement).toBe(panel())
})

test('while the agent replies the rows still have the focus and the arrows; what moves the conversation says why it waits', async () => {
  const { moveTo } = await openOn([...line(20), prompt('side', 'e105')], 'e119', 'busy')
  expect(on()).toBe('Point e119')
  const side = all().find((r) => r.textContent!.includes('side'))!
  const pick = side.querySelector<HTMLElement>('.pick')!
  expect([pick.ariaDisabled, pick.title]).toEqual(['true', 'Point side\n\nbusy'])
  pick.click()
  const act = row().querySelector<HTMLElement>('.act')!
  expect([act.ariaDisabled, act.title]).toEqual(['true', 'busy'])
  act.click()
  await press('{Home}{ArrowDown}{Enter}')
  expect(onGoTo.mock.calls).toEqual([['k-e101']])
  expect(moveTo).not.toHaveBeenCalled()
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

test('a row that goes away leaves the focus to the current point', async () => {
  const { s } = await openOn(line(80), 'e140')
  await press('{ArrowDown}')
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

test("a row's text goes to its end, and gives room to the button only under the pointer or with the focus", async () => {
  const long = line(6).map((e) => ({ ...e, text: `${e.text} ${'and so on '.repeat(30)}` }))
  await openOn(long, 'e105')
  const end = (r: HTMLElement) => Math.round(r.getBoundingClientRect().right - r.querySelector('.text')!.getBoundingClientRect().right)
  const [first, second] = all()
  const height = first.offsetHeight
  expect([end(first), end(second)]).toEqual([12, 12])
  await userEvent.hover(first)
  await settle()
  const act = first.querySelector('.act')!.getBoundingClientRect()
  expect(first.querySelector('.text')!.getBoundingClientRect().right).toBeLessThanOrEqual(act.left)
  expect(getComputedStyle(first.querySelector('.act')!).opacity).toBe('1')
  expect([end(second), first.offsetHeight]).toEqual([12, height])
  await press('{Home}{ArrowDown}')
  expect(end(second)).toBeGreaterThan(12)
})

describe('a conversation of thousands of points', () => {
  const MANY = 6000
  const id = (i: number) => `e${10000 + i}`
  /** A straight conversation with a way left every 50 points, whose row has room above, and labels here and there. */
  const many = (from = 0) =>
    Array.from({ length: MANY - from }, (_, k): Entry[] => {
      const i = from + k
      const e = prompt(id(i), k ? id(i - 1) : undefined)
      if (i % 50 === 0) return [e, prompt(`${id(i)}x`, id(i))]
      return i % 70 === 0 ? [e, { id: `${id(i)}l`, parentId: id(i), type: 'label', time: id(i), targetId: id(i), label: 'mark' }] : [e]
    }).flat()
  const ROWS = MANY + MANY / 50
  const wait = () => settle(2)
  async function big(leaf = id(MANY - 1), entries = many()) {
    await page.viewport(1000, 700)
    const shown = show(entries, leaf, null, false)
    await wait()
    return shown
  }
  /** The view is full of rows, one right under the other, in the order of their places. */
  function whole() {
    const box = list().getBoundingClientRect()
    const seen = [...document.querySelectorAll<HTMLElement>('.item')].map((el) => ({ at: Number(el.ariaPosInSet), r: el.getBoundingClientRect() })).filter(({ r }) => r.bottom > box.top + 7 && r.top < box.bottom - 7)
    expect(seen[0].r.top).toBeLessThanOrEqual(box.top + 8)
    expect(seen.at(-1)!.r.bottom).toBeGreaterThanOrEqual(box.bottom - 8)
    seen.slice(1).forEach((s, i) => {
      expect(s.at).toBe(seen[i].at + 1)
      expect(Math.abs(s.r.top - seen[i].r.bottom)).toBeLessThan(0.1)
    })
    expect(document.querySelectorAll('.item').length).toBeLessThan(200)
  }

  test('only the rows in view are on the page, each with its place among all; the keys reach the others', async () => {
    await big()
    const place = () => [Number(row().parentElement!.ariaPosInSet), Number(row().parentElement!.ariaSetSize)]
    expect([on(), place()]).toEqual([`Point ${id(MANY - 1)}`, [ROWS, ROWS]])
    whole()
    for (const [keys, text, at] of [
      ['{Home}', id(0), 1],
      ['{ArrowDown}', `${id(0)}x`, 2],
      ['{End}', id(MANY - 1), ROWS],
      ['{ArrowUp}', id(MANY - 2), ROWS - 1],
    ] as const) {
      await press(keys)
      expect([on(), place()[0]]).toEqual([`Point ${text}`, at])
      expect(inside(row(), list())).toBe(true)
      whole()
    }
    // Held, past what was drawn.
    for (let i = 0; i < 90; i++) await userEvent.keyboard('{ArrowUp}')
    await wait()
    expect(place()[0]).toBe(ROWS - 91)
    expect(inside(row(), list())).toBe(true)
    whole()
  })

  test('the row with the focus keeps it as the list scrolls, and the keys go on from it', async () => {
    await big(id(3010))
    const start = document.activeElement
    expect(inside(row(), list())).toBe(true)
    for (const top of [0, 50000, list().scrollHeight, 1234]) {
      list().scrollTop = top
      await wait()
      whole()
      expect(document.activeElement).toBe(start)
    }
    await press('{Tab}')
    expect([on(), document.activeElement!.matches('.act')]).toEqual([`Point ${id(3010)}`, true])
    list().scrollTop = 0
    await wait()
    await press('{ArrowDown}')
    expect(on()).toBe(`Point ${id(3011)}`)
    expect(inside(row(), list())).toBe(true)
    whole()
  })

  test('every row is as tall as it is taken to be: the height of the list is the same wherever it is', async () => {
    await big(id(3000))
    const height = list().scrollHeight
    for (let top = 0; top < height; top += height / 7) {
      list().scrollTop = top
      await wait()
      expect(Math.abs(list().scrollHeight - height)).toBeLessThanOrEqual(1)
    }
  })

  test('a long text open scrolls as the rows do, without a jump, and stays open out of view', async () => {
    await big(id(3000))
    const before = list().scrollHeight
    await press('{Enter}')
    const text = document.querySelector<HTMLElement>('.whole')!
    const tall = text.getBoundingClientRect().height
    expect(tall).toBeGreaterThan(1000)
    expect(Math.abs(list().scrollHeight - before - tall)).toBeLessThanOrEqual(1)
    for (const by of [400, -400]) {
      for (let i = 0; i < 12; i++) {
        const box = list().getBoundingClientRect()
        const seen = [...document.querySelectorAll('.item')].filter((e) => e.getBoundingClientRect().bottom > box.top && e.getBoundingClientRect().top < box.bottom).map((e) => [e, e.getBoundingClientRect().top] as const)
        list().scrollTop += by
        await wait()
        whole()
        for (const [el, top] of seen) if (el.isConnected) expect(Math.abs(el.getBoundingClientRect().top - (top - by))).toBeLessThan(1)
      }
    }
    list().scrollTop = 0
    await wait()
    whole()
    expect(text.isConnected).toBe(true)
  })

  test('a short one, all on the page, that grows above leaves the view where it is', async () => {
    const { s } = await big(id(5999), many(5860))
    expect(document.querySelectorAll('.item')).toHaveLength(Number(row().parentElement!.ariaSetSize))
    list().scrollTop = 1000
    await wait()
    const first = [...document.querySelectorAll('.item')].find((e) => e.getBoundingClientRect().top > list().getBoundingClientRect().top)!
    const top = first.getBoundingClientRect().top
    s.at = { entries: many(), leaf: id(5999) }
    await wait()
    expect(first.isConnected).toBe(true)
    expect(Math.abs(first.getBoundingClientRect().top - top)).toBeLessThan(1)
    whole()
  })

  test('rows that come above leave the view, the focus and an open text where they are', async () => {
    const { s } = await big(id(5000), many(4000))
    await press('{Enter}')
    list().scrollTop += 300
    await wait()
    const focus = document.activeElement
    const at = () => document.querySelector('.whole')!.getBoundingClientRect().top
    const was = at()
    s.at = { entries: many(), leaf: id(5000) }
    await wait()
    expect(Math.abs(at() - was)).toBeLessThan(1)
    expect(document.activeElement).toBe(focus)
    expect(row().parentElement!.ariaSetSize).toBe(String(ROWS))
    whole()
    // Far from the row with the focus too.
    list().scrollTop = 20000
    await wait()
    const first = [...document.querySelectorAll('.item')].find((e) => e.getBoundingClientRect().top > list().getBoundingClientRect().top)!
    const top = first.getBoundingClientRect().top
    s.at = { entries: [prompt('a'), prompt('b', 'a'), { ...many()[0], parentId: 'b' }, ...many().slice(1)], leaf: id(5000) }
    await wait()
    expect(first.isConnected).toBe(true)
    expect(Math.abs(first.getBoundingClientRect().top - top)).toBeLessThan(1)
    whole()
  })
})

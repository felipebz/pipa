// The composer's Esc and undo in a real browser, with real key presses:
// happy-dom has no undo history, so it cannot tell whether the Ctrl+Z after an
// Esc brings the draft back. Each case runs twice: with the webview undoing by
// itself (WebView2, on Windows), and with the page undoing (lib/undo.ts), as
// it does in WebKitGTK. The browser here is Chromium, the engine of the first.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '../style.css'

const hits = vi.hoisted(() => ({ list: [] as { path: string; dir: boolean; root?: string }[] }))
vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: (_, k) => async () => (k === 'MentionCandidates' ? hits.list : null) }),
  errorText: String,
}))

import Composer from './Composer.svelte'
import { TabState } from '../lib/tab.svelte'
import { pageUndo } from '../lib/undo'

/** whether the page undoes, as where the webview leaves it to the page */
let own = false
pageUndo(window, () => own)

const CHIP = { start: 0, end: 10, selector: 'fake/model' }
const DRAFT = '^fake/model check other paths'
const UNDO = '{Control>}z{/Control}'
const REDO = '{Control>}{Shift>}z{/Shift}{/Control}'

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(() => {
  tab = new TabState('tab-1', '/work', {}, '')
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}
async function show() {
  app = mount(Composer, { target: document.body, props: { tab } })
  await settle()
  const ta = document.querySelector('textarea')!
  ta.focus()
  return ta
}
async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle()
}
/** the chip drawn under the text, undefined when none is */
const mark = () => document.querySelector('.mirror mark')?.textContent

describe.each([
  ['the webview undoes', false],
  ['the page undoes', true],
])('%s', (_name, page) => {
  beforeEach(() => {
    own = page
  })

  test('Esc clears the draft and the Ctrl+Z after it brings it back, the chips with it', async () => {
    // The draft a tab comes back to: text the composer did not see typed.
    tab.draft.saved = { text: DRAFT, chips: [CHIP] }
    const ta = await show()
    await press('{Escape}')
    expect(ta.value).toBe('')
    expect(tab.draft.saved).toEqual({ text: '', chips: [] })
    await press(UNDO)
    expect(ta.value).toBe(DRAFT)
    expect(tab.draft.saved).toEqual({ text: DRAFT, chips: [CHIP] })
    expect(mark()).toBe(DRAFT.slice(CHIP.start, CHIP.end))
    // Redo clears it again, and undo still has it.
    await press(REDO)
    expect(ta.value).toBe('')
    await press(UNDO)
    expect([ta.value, tab.draft.saved.chips, mark()]).toEqual([DRAFT, [CHIP], DRAFT.slice(CHIP.start, CHIP.end)])
  })

  test('typing is undone and redone as before, and keeps the chips drawn; after an Esc and more typing, undo still goes back through the draft', async () => {
    tab.draft.saved = { text: DRAFT, chips: [CHIP] }
    const ta = await show()
    ta.setSelectionRange(DRAFT.length, DRAFT.length)
    await press('!')
    expect([ta.value, mark()]).toEqual([`${DRAFT}!`, DRAFT.slice(CHIP.start, CHIP.end)])
    await press(UNDO)
    expect([ta.value, tab.draft.saved.chips]).toEqual([DRAFT, [CHIP]])
    await press(REDO)
    expect(ta.value).toBe(`${DRAFT}!`)

    await press('{Escape}')
    await press('x')
    expect(ta.value).toBe('x')
    // How many steps back the draft is depends on how the browser grouped the typing; it is one of them.
    const back: string[] = []
    for (let i = 0; i < 3 && ta.value !== `${DRAFT}!`; i++) {
      await press(UNDO)
      back.push(ta.value)
    }
    expect(back.at(-1)).toBe(`${DRAFT}!`)
    expect([tab.draft.saved.chips, mark()]).toEqual([[CHIP], DRAFT.slice(CHIP.start, CHIP.end)])
  })

  test('walking the history, Esc gives the draft back; only the next one clears it, and Ctrl+Z has it still', async () => {
    tab.draft.sent = [{ text: 'an earlier prompt', chips: [] }]
    tab.draft.saved = { text: DRAFT, chips: [CHIP] }
    const ta = await show()
    ta.setSelectionRange(0, 0)
    await press('{ArrowUp}')
    expect(ta.value).toBe('an earlier prompt')
    await press('{Escape}')
    expect([ta.value, tab.draft.saved.chips]).toEqual([DRAFT, [CHIP]])
    await press('{Escape}')
    expect(ta.value).toBe('')
    await press(UNDO)
    expect([ta.value, tab.draft.saved.chips]).toEqual([DRAFT, [CHIP]])
  })
})

test('a sent message of several lines brought back by the history shows whole, as does the next one of a line', async () => {
  tab.draft.sent = [
    { text: 'one\ntwo\nthree\nfour', chips: [] },
    { text: 'a line', chips: [] },
  ]
  const ta = await show()
  await press('{ArrowUp}')
  expect(ta.value).toBe('one\ntwo\nthree\nfour')
  expect(ta.scrollHeight).toBeLessThanOrEqual(ta.clientHeight)
  const four = ta.clientHeight
  ta.setSelectionRange(0, 0)
  await press('{ArrowUp}')
  expect(ta.value).toBe('a line')
  expect(ta.clientHeight).toBeLessThan(four / 2)
})

test('a file suggested for an @ shows its name whole: what does not fit is cut from its folder; the hint has the whole path', async () => {
  await page.viewport(900, 600)
  const long = 'frontend/src/components/conversation/approvals/preview/details'
  hits.list = [
    { path: `${long}/ApprovalPreviewDetails.svelte`, dir: false },
    { path: `${long}/ApprovalPreviewDetails.svelte`, dir: false, root: '/home/me/another/place/with/a/long/path/library' },
    { path: `${long}/nested`, dir: true },
    { path: 'src/a.ts', dir: false },
    { path: 'README.md', dir: false },
    { path: `src/${'VeryLongName'.repeat(10)}.ts`, dir: false },
    { path: `src/${'VeryLongName'.repeat(10)}.ts`, dir: false, root: '/srv/lib' },
  ]
  const ta = await show()
  await press('see @a')
  await expect.poll(() => document.querySelectorAll('[role="option"]').length).toBe(7)
  await settle()
  const rows = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map((r) => {
    const [dir, base] = [r.querySelector<HTMLElement>('.path > :not(.base)'), r.querySelector<HTMLElement>('.path > .base')!]
    const box = r.getBoundingClientRect()
    expect(base.getBoundingClientRect().right).toBeLessThanOrEqual(box.right)
    if (dir) expect(Math.abs(dir.getBoundingClientRect().right - base.getBoundingClientRect().left)).toBeLessThan(1)
    const from = r.querySelector<HTMLElement>('.from')
    if (from) expect(from.getBoundingClientRect().width).toBeGreaterThan(50)
    if (from) expect(from.getBoundingClientRect().right).toBeLessThanOrEqual(box.right - 7)
    const cut = (e: HTMLElement | null) => !!e && e.scrollWidth > e.clientWidth
    return [base.textContent, cut(base), cut(dir), r.querySelector<HTMLElement>('.path')!.title]
  })
  expect(rows).toEqual([
    ['/ApprovalPreviewDetails.svelte', false, true, hits.list[0].path],
    ['/ApprovalPreviewDetails.svelte', false, true, `${hits.list[1].root}/${hits.list[1].path}`],
    ['/nested/', false, true, hits.list[2].path],
    ['/a.ts', false, false, 'src/a.ts'],
    ['README.md', false, false, 'README.md'],
    // Longer than the row itself: there is no other way.
    [`/${'VeryLongName'.repeat(10)}.ts`, true, true, hits.list[5].path],
    [`/${'VeryLongName'.repeat(10)}.ts`, true, true, `/srv/lib/${hits.list[6].path}`],
  ])
  await press('{Enter}')
  expect(ta.value).toBe(`see @${hits.list[0].path} `)
})

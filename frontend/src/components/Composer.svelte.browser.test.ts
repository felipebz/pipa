// The composer's Esc and undo in a real browser, with real key presses:
// happy-dom has no undo history, so it cannot tell whether the Ctrl+Z after an
// Esc brings the draft back. Each case runs twice: with the webview undoing by
// itself (WebView2, on Windows), and with the page undoing (lib/undo.ts), as
// it does in WebKitGTK. The browser here is Chromium, the engine of the first.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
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

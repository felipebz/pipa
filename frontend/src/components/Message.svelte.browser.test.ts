// A reply's footer in a real browser: it shows under the mouse or the keyboard
// focus, while a stopped reply says it was interrupted all along. Opacity and
// where things sit need the component's styles, which happy-dom does not apply.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushSync, mount, unmount } from 'svelte'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import Message from './Message.svelte'
import { t } from '../lib/i18n.svelte'
import { newTranscript, type Msg } from '../lib/transcript'
import type { TabState } from '../lib/tab.svelte'

const TEXT = { type: 'text', text: 'the answer' }
const THINKING = { type: 'thinking', thinking: 'weighing it' }
const CALL = { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.txt' } }

let app: Record<string, unknown> | null = null
/** where the mouse and the focus start: outside the reply */
let before: HTMLButtonElement
beforeEach(() => {
  before = document.body.appendChild(Object.assign(document.createElement('button'), { textContent: 'before the reply' }))
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function show(content: unknown[], stopReason: string) {
  const prompt: Msg = { key: 'u1', role: 'user', streaming: false, content: 'question' }
  const reply: Msg = { key: 'a1', role: 'assistant', streaming: false, stopReason, content }
  const transcript = newTranscript()
  transcript.messages = [prompt, reply]
  const tab = { tree: { entryOf: () => 'e1', siblings: () => null }, branchBlock: null } as unknown as TabState
  await userEvent.hover(before)
  app = mount(Message, { target: document.body, props: { msg: reply, transcript, tab } })
  flushSync()
}

const reply = () => document.querySelector<HTMLElement>('.assistant')!
const interrupted = () => [...reply().querySelectorAll<HTMLElement>('span')].find((s) => s.textContent?.trim() === t('message.aborted'))
const actions = () => [...reply().querySelectorAll<HTMLButtonElement>('button.chip')]
/** How opaque an element looks: its opacity times those of all it sits in. */
function seen(el: Element): number {
  let opacity = 1
  for (let e: Element | null = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity)
  return opacity
}

describe.each([
  ['with text', [TEXT], ['message.copy', 'branch.retry', 'branch.fork']],
  ['with only thinking', [THINKING], ['branch.retry', 'branch.fork']],
  ['with only a tool call', [CALL], ['branch.retry', 'branch.fork']],
  ['with nothing', [], ['branch.retry', 'branch.fork']],
] as const)('a stopped reply %s', (_name, content, keys) => {
  test('says it was interrupted without the mouse or the focus on it, at the start of its row', async () => {
    await show([...content], 'aborted')
    const mark = interrupted()!
    expect(mark).toBeDefined()
    const box = mark.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(0)
    expect(box.height).toBeGreaterThan(0)
    expect(seen(mark)).toBe(1)
    expect(box.left).toBe(reply().getBoundingClientRect().left)
    expect(actions().map((b) => b.textContent)).toEqual(keys.map((k) => t(k)))
    expect(actions().map(seen)).toEqual(keys.map(() => 0))
  })
})

test('the mouse over a reply shows its actions, and away hides them', async () => {
  await show([TEXT], 'aborted')
  await userEvent.hover(reply())
  await expect.poll(() => actions().map(seen)).toEqual([1, 1, 1])
  await userEvent.hover(before)
  await expect.poll(() => actions().map(seen)).toEqual([0, 0, 0])
})

test.each([
  ['a reply that ended', [TEXT], 'stop'],
  ['a stopped reply without text', [THINKING], 'aborted'],
])('Tab into the actions of %s shows them, the mouse away', async (_name, content, stopReason) => {
  await show(content, stopReason)
  before.focus()
  // A thinking's summary comes before the footer.
  for (let i = 0; i < 3 && !actions().includes(document.activeElement as HTMLButtonElement); i++) await userEvent.keyboard('{Tab}')
  expect(actions()).toContain(document.activeElement)
  await expect.poll(() => seen(document.activeElement!)).toBe(1)
})

test('a reply that ended normally does not say it was interrupted', async () => {
  await show([TEXT], 'stop')
  expect(actions().map((b) => b.textContent)).toEqual([t('message.copy'), t('branch.retry'), t('branch.fork')])
  expect(interrupted()).toBeUndefined()
})

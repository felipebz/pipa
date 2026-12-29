// A reply's footer in a real browser: it shows under the mouse or the keyboard
// focus, while a stopped reply says it was interrupted all along. Opacity and
// where things sit need the component's styles, which happy-dom does not apply.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushSync, mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import Message from './Message.svelte'
import { setLocale, t, type Locale } from '../lib/i18n.svelte'
import { newTranscript, type Msg } from '../lib/transcript'
import type { TabState } from '../lib/tab.svelte'

const TEXT = { type: 'text', text: 'the answer' }
const THINKING = { type: 'thinking', thinking: 'weighing it' }
const CALL = { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.txt' } }

// What fits depends on the font: the app's own, not the system's, which is another on each machine.
beforeAll(async () => {
  for (const font of ['400 12px "IBM Plex Sans"', '600 12px "IBM Plex Sans"', '12px "JetBrains Mono Variable"']) expect(await document.fonts.load(font)).not.toHaveLength(0)
})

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

async function show(content: unknown[], stopReason: string, more: Partial<Msg> = {}) {
  const prompt: Msg = { key: 'u1', role: 'user', streaming: false, content: 'question' }
  const reply: Msg = { key: 'a1', role: 'assistant', streaming: false, stopReason, content, ...more }
  const transcript = newTranscript()
  transcript.messages = [prompt, reply]
  const tab = { tree: { entryOf: () => 'e1', siblings: () => null, label: () => undefined }, branchBlock: null } as unknown as TabState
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
  ['with text', [TEXT], ['button.copy', 'branch.retry', 'branch.fork']],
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
  expect(actions().map((b) => b.textContent)).toEqual([t('button.copy'), t('pins.pin'), t('branch.retry'), t('branch.fork')])
  expect(interrupted()).toBeUndefined()
})

test.each([100, 125])('at %i percent, all that is written in the row of a reply is on one baseline', async (scale) => {
  document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
  document.body.style.width = '1100px' // room for all of it
  try {
    await show([TEXT], 'aborted', { model: 'claude-opus-5-6', usage: { output: 152 }, duration: 2_400, timestamp: Date.now() } as Partial<Msg>)
    const texts = [interrupted()!, ...actions(), ...reply().querySelectorAll<HTMLElement>('.facts .model, .facts .rest > *')]
    expect(texts).toHaveLength(7)
    // An empty box in line sits on the baseline. In a span with the text: a flex button would lay it out apart.
    const marks = texts.map((e) => {
      const line = document.createElement('span')
      const mark = line.appendChild(document.createElement('i'))
      mark.style.cssText = 'display: inline-block; width: 0; height: 0'
      line.append(...e.childNodes)
      e.append(line)
      return mark
    })
    const baselines = marks.map((mark) => mark.getBoundingClientRect().bottom)
    expect(Math.max(...baselines) - Math.min(...baselines), String(baselines)).toBeLessThan(0.1)
  } finally {
    document.documentElement.style.removeProperty('--ui-scale')
    document.body.style.width = ''
  }
})

describe.each(['en', 'pt-BR'] as Locale[])('the row of a reply in %s', (locale) => {
  const facts = { model: 'claude-opus-5-6-with-a-long-name', usage: { output: 820 }, duration: 13_200, ttft: 800, timestamp: Date.now() }
  const cut = (el: HTMLElement) => el.scrollWidth > el.clientWidth
  /** on the row's own line, not wrapped out of sight */
  const shown = (el: HTMLElement) => el.getBoundingClientRect().top < el.parentElement!.getBoundingClientRect().bottom - 2
  beforeEach(() => setLocale(locale))
  afterEach(() => {
    document.body.style.width = ''
    setLocale('en')
  })

  test.each([
    [900, 'stop', true],
    [900, 'aborted', false],
    [640, 'stop', true],
    [640, 'aborted', false],
    [520, 'stop', true],
    [520, 'aborted', false],
    [440, 'stop', true],
    [440, 'aborted', false],
    [400, 'stop', true],
    [400, 'aborted', false],
  ])('in %i px (%s) stays on one line, its buttons whole and its speed on show', async (width, stopReason, rated) => {
    document.body.style.width = `${width}px`
    await show([TEXT], stopReason, facts)
    expect(reply().querySelector('.meta')!.getBoundingClientRect().height).toBeLessThan(30)
    const right = reply().getBoundingClientRect().right
    for (const b of actions()) {
      expect(b.getBoundingClientRect().right).toBeLessThanOrEqual(right + 0.5)
      expect(cut(b)).toBe(false)
    }
    expect(actions().map((b) => b.innerText)).toContain(t(width > 600 ? 'branch.retry' : 'branch.retryShort'))
    const rate = reply().querySelector<HTMLElement>('.rate')
    expect(!!rate && shown(rate) && !cut(rate)).toBe(rated)
  })

  test('the model gives way before the speed does', async () => {
    document.body.style.width = '640px'
    await show([TEXT], 'stop', facts)
    expect(cut(reply().querySelector<HTMLElement>('.model')!)).toBe(true)
    const rate = reply().querySelector<HTMLElement>('.rate')!
    expect(rate.textContent).toBe('· 62 tok/s')
    expect(cut(rate)).toBe(false)
    expect(shown(rate)).toBe(true)
  })

  test('short of room for them all, the facts leave whole, the time first', async () => {
    for (let width = 640; width >= 260; width -= 20) {
      document.body.style.width = `${width}px`
      await show([TEXT], 'stop', facts)
      const items = [...reply().querySelectorAll<HTMLElement>('.rest > *')].map(shown)
      expect(items).toEqual([...items].sort((a, b) => Number(b) - Number(a)))
      unmount(app!)
      app = null
    }
  })
})

describe.each(['en', 'pt-BR'] as Locale[])('the row under a prompt in %s', (locale) => {
  beforeEach(() => setLocale(locale))
  afterEach(() => {
    document.body.style.width = ''
    setLocale('en')
  })

  test.each([900, 640, 520, 400])('in %i px has its time and whole buttons on one line, under the mouse alone', async (width) => {
    document.body.style.width = `${width}px`
    const msg: Msg = { key: 'u1', role: 'user', streaming: false, content: 'question', timestamp: new Date(2025, 11, 28, 20, 45).getTime() }
    const tab = { tree: { entryOf: () => 'e1', siblings: () => ({ ids: ['a', 'b'], index: 1 }), label: () => undefined }, branchBlock: null } as unknown as TabState
    await userEvent.hover(before)
    app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab } })
    flushSync()
    const row = document.querySelector<HTMLElement>('.uactions')!
    const time = row.querySelector('time')!
    expect(seen(time)).toBe(0)
    await userEvent.hover(document.querySelector('.prompt')!)
    await expect.poll(() => seen(time)).toBe(1)
    const box = row.getBoundingClientRect()
    expect(box.height).toBeLessThan(30)
    for (const el of [time, ...row.querySelectorAll('button')]) {
      const r = el.getBoundingClientRect()
      expect(r.left).toBeGreaterThanOrEqual(box.left - 0.5)
      expect(r.right).toBeLessThanOrEqual(box.right + 0.5)
      expect(r.height).toBeLessThan(30)
      if (el !== time || width > 400) expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)
    }
    expect(time.getBoundingClientRect().width).toBeGreaterThan(40)
  })
})

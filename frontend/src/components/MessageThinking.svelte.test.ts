// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
// omp's hideThinkingBlock: on in the "quiet" profile only.
vi.mock('../lib/bridge', () => ({
  call: vi.fn(),
  svc: { ExistingFiles: async () => [], HideThinking: async (profile: string) => profile === 'quiet', SetHideThinking: async () => {} },
  errorText: String,
}))

import Message from './Message.svelte'
import { newTranscript, type Msg } from '../lib/transcript'
import { thinkingProfile } from '../lib/thinking.svelte'
import { rangesIn } from '../lib/search'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const transcript = newTranscript()

/** A reply on its way that is thinking, in profile; think() adds to the thinking as deltas do. */
function reply(key: string, profile = '') {
  const msg = $state<Msg>({ key, role: 'assistant', streaming: true, content: [{ type: 'thinking', thinking: 'Reading the parser.' }] })
  app = mount(Message, { target: document.body, props: { msg, transcript }, context: new Map([[thinkingProfile, () => profile]]) })
  flushSync()
  return {
    think(more: string) {
      msg.content[0].thinking += more
      flushSync()
    },
    answer(text: string) {
      msg.content.push({ type: 'text', text })
      flushSync()
    },
    end() {
      msg.streaming = false
      flushSync()
    },
  }
}
const details = () => document.querySelector<HTMLDetailsElement>('details.thinking')
const summary = () => details()!.querySelector('summary')!
const click = () => {
  summary().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  flushSync()
}
const settle = () => new Promise((r) => setTimeout(r, 0)).then(() => flushSync())

describe('a thinking block', () => {
  test('starts folded; while it streams its summary follows the last line, and says it ended', () => {
    const r = reply('t1')
    expect(details()!.open).toBe(false)
    expect(summary().textContent).toContain('message.thinkingLive')
    expect(summary().querySelector('.line')?.textContent).toBe('Reading the parser.')
    r.think('\n\nThe lexer is next.\n')
    expect(summary().querySelector('.line')?.textContent).toBe('The lexer is next.')
    r.answer('Done.')
    expect(summary().textContent).toContain('message.thinking')
    expect(summary().textContent).not.toContain('message.thinkingLive')
    expect(summary().querySelector('.line')).toBeNull()
  })

  test('folded by hand while it streams, it stays folded through the next deltas', () => {
    const r = reply('t2')
    click()
    expect(details()!.open).toBe(true)
    click()
    expect(details()!.open).toBe(false)
    r.think(' More.')
    r.think(' And more.')
    expect(details()!.open).toBe(false)
  })

  test('opened by hand, it stays open through the deltas, the end, and when the reply comes back', () => {
    const r = reply('t3')
    click()
    r.think(' More.')
    r.end()
    expect(details()!.open).toBe(true)
    expect(details()!.querySelector('.think-body')?.textContent).toBe('Reading the parser. More.')
    // The reply leaves the view and comes back (MessageList unmounts it far away).
    unmount(app!)
    app = mount(Message, { target: document.body, props: { msg: { key: 't3', role: 'assistant', streaming: false, content: [{ type: 'thinking', thinking: 'x' }] }, transcript } })
    flushSync()
    expect(details()!.open).toBe(true)
  })
})

describe("with omp's hideThinkingBlock on", () => {
  test('no thinking shows: a line says it thinks while it does, nothing once it ended, and search skips it', async () => {
    const r = reply('t4', 'quiet')
    await settle()
    expect(details()).toBeNull()
    expect(document.body.textContent).not.toContain('Reading the parser.')
    const live = document.querySelector('.hidden-think')
    expect(live?.textContent).toBe('message.thinkingLive')
    expect(rangesIn(document.body, 'thinkingLive')).toEqual([])
    r.answer('Done.')
    expect(document.querySelector('.hidden-think')).toBeNull()
  })

  test('a profile without it shows the thinking', async () => {
    reply('t5', 'work')
    await settle()
    expect(details()).not.toBeNull()
  })
})

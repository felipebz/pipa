// The room messages take, which needs real heights: calls in a row stand together, and the
// space kept for a message off screen is the one it takes, or the scroll would jump.
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: { HideThinking: async () => false }, errorText: String }))

import MessageList from './MessageList.svelte'
import { LazyList } from '../lib/lazy.svelte'
import { newTranscript, type Msg } from '../lib/transcript'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  document.documentElement.removeAttribute('style')
})

const call = (id: string, name = 'read') => ({ type: 'toolCall', id, name, arguments: { path: `${id}.go` } })
const text = (s: string) => ({ type: 'text', text: s })

/** The messages of a conversation, each reply with the blocks given, a prompt as its text; every call ended. */
async function show(...replies: (any[] | string)[]): Promise<HTMLElement[]> {
  const transcript = newTranscript()
  const messages = replies.map((content, i): Msg => ({ key: `m${i}`, role: typeof content === 'string' ? 'user' : 'assistant', streaming: false, stopReason: 'toolUse', content }) as Msg)
  for (const b of replies.flat() as any[]) {
    if (b.type === 'toolCall') transcript.tools[b.id] = { id: b.id, name: b.name, args: b.arguments, status: 'done', result: { content: [text('ok')] } } as any
  }
  app = mount(MessageList, { target: document.body, props: { messages, transcript, lazy: new LazyList(), root: document.body } })
  await tick()
  flushSync()
  // What is on screen lays out from the next frame on; until then it takes the room kept for it.
  for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r))
  return [...document.querySelectorAll<HTMLElement>('.msg')]
}
const room = (el: HTMLElement) => parseFloat(getComputedStyle(el).containIntrinsicHeight.replace('auto ', ''))
const heads = () => [...document.querySelectorAll('.tool > .head')].map((e) => e.getBoundingClientRect())

test.each([1, 1.5])('calls in a row stand 2 pixels apart, whichever message each is in, at %s times the size', async (scale) => {
  document.documentElement.style.setProperty('--ui-scale', String(scale))
  const msgs = await show([text('First.'), call('a')], [call('b')], [call('c'), call('d')], [call('e'), text('Then.')])
  const at = heads()
  expect(at.map((r) => r.height)).toEqual(at.map(() => 30 * scale))
  expect(at.slice(1).map((r, i) => Math.round(r.top - at[i].bottom))).toEqual([2, 2, 2, 2])
  for (const m of msgs.slice(1, 3)) expect(Math.abs(room(m) - m.getBoundingClientRect().height)).toBeLessThanOrEqual(1 + 2 * 2 * (scale - 1))
})

test('text and a call keep a gap between them, in one message or in two', async () => {
  await show([text('First.'), call('a'), text('Then.')], [call('b')], [text('Last.')])
  const [a, b] = heads()
  const [first, then, last] = [...document.querySelectorAll('.md')].map((e) => e.getBoundingClientRect())
  for (const gap of [a.top - first.bottom, then.top - a.bottom, b.top - then.bottom, last.top - b.bottom]) expect(gap).toBeGreaterThanOrEqual(10)
})

test('a prompt sent while the agent works keeps a gap from the card above it', async () => {
  await show([call('a')], 'And the tests?', [call('b')])
  const [a, b] = heads()
  const prompt = document.querySelector('.prompt')!.getBoundingClientRect()
  expect(prompt.top - a.bottom).toBeGreaterThanOrEqual(12)
  expect(b.top - prompt.bottom).toBeGreaterThanOrEqual(12)
})

test('a card open with nothing to show yet draws no panel, and one with a result does', async () => {
  const transcript = newTranscript()
  const messages = ['x', 'y'].map((id): Msg => ({ key: id, role: 'assistant', streaming: false, stopReason: 'toolUse', content: [{ type: 'toolCall', id, name: 'edit', arguments: {} }] }) as Msg)
  transcript.tools.y = { id: 'y', name: 'edit', args: {}, status: 'done', result: { content: [], details: { diff: '+1|a' } } } as any
  app = mount(MessageList, { target: document.body, props: { messages, transcript, lazy: new LazyList(), root: document.body } })
  await tick()
  flushSync()
  expect([...document.querySelectorAll('.tool .body')].map((e) => getComputedStyle(e).display)).toEqual(['none', 'block'])
})

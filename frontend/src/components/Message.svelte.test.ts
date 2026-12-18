// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: {}, errorText: String }))

import Message from './Message.svelte'
import { newTranscript, type Msg } from '../lib/transcript'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function typing(content: unknown[], streaming = true) {
  const msg: Msg = { key: 'a1', role: 'assistant', streaming, content }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  return document.querySelector('.typing') !== null
}

test('a reply still thinking without text, after the tools it called, shows it is working', () => {
  const tool = { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.go' } }
  expect(typing([{ type: 'thinking', thinking: '', thinkingSignature: 'enc' }])).toBe(true)
  unmount(app!)
  expect(typing([{ type: 'text', text: 'Reading.' }, tool, { type: 'thinking', thinking: '' }])).toBe(true)
  unmount(app!)
  expect(typing([{ type: 'text', text: '' }])).toBe(true)
  unmount(app!)
  expect(typing([])).toBe(true)
})

test('no indicator once the last block shows something, or the reply ended', () => {
  expect(typing([{ type: 'thinking', thinking: 'The user wants' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Done' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'toolCall', id: 'c1', name: 'read', partialJson: '{"pa' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'thinking', thinking: '' }], false)).toBe(false)
})

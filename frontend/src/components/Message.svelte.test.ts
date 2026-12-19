// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import Message from './Message.svelte'
import { newTranscript, type Msg } from '../lib/transcript'
import { SessionTree } from '../lib/branches'
import type { TabState } from '../lib/tab.svelte'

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

// A request passed from /btw: a bubble of its own on the user's side, which
// starts a turn as a prompt does (retry, fork, branches) but is not edited.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8Dwn4GBgeE/AwMAG/sE/MH+itMAAAAASUVORK5CYII='
function request(content: unknown, tab?: Partial<TabState>) {
  const msg: Msg = { key: 'c1', role: 'custom', customType: 'btw-inject', attribution: 'user', display: true, timestamp: 3000, streaming: false, content }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab: tab as TabState } })
  flushSync()
}
const tree = new SessionTree(
  [
    { id: 'u1', type: 'message', time: '1', role: 'user', msgTime: 1000, attribution: 'user' },
    { id: 'a1', parentId: 'u1', type: 'message', time: '2', role: 'assistant', msgTime: 2000 },
    { id: 'c1', parentId: 'a1', type: 'custom_message', time: '3', role: 'custom', msgTime: 3000, attribution: 'user', customType: 'btw-inject' },
    { id: 'u2', parentId: 'a1', type: 'message', time: '4', role: 'user', msgTime: 4000, attribution: 'user' },
  ],
  'c1',
)

test('a request from /btw shows its label and Markdown, never as a notice', () => {
  request('Check `src/app.go` and **then** the tests.')
  expect(document.querySelector('.sys')).toBeNull()
  expect(document.querySelector('.prompt.btw .from')?.textContent).toContain('btw.fromAside')
  expect(document.querySelector('.prompt.btw strong')?.textContent).toBe('then')
  expect(document.querySelector('.prompt.btw .shots')).toBeNull()
})

test('its images show below the text, as a prompt’s do', () => {
  request([
    { type: 'text', text: 'Look at this' },
    { type: 'image', data: PNG, mimeType: 'image/png' },
  ])
  expect(document.querySelector('.prompt.btw .md')?.textContent?.trim()).toBe('Look at this')
  const img = document.querySelector<HTMLImageElement>('.prompt.btw .shots.below img')
  expect(img?.src).toBe(`data:image/png;base64,${PNG}`)
})

test('in a tab: the label opens the /btw panel, and it retries, forks and switches branches without an edit', () => {
  const tab = { tree, branchBlock: null, sideRequest: null, retry: vi.fn(), switchBranch: vi.fn() } as unknown as TabState
  request('Pause and check the tests', tab)
  ;(document.querySelector('.prompt.btw button.from') as HTMLElement).click()
  expect(tab.sideRequest).toBe('btw')
  const actions = [...document.querySelectorAll('.uactions .hover button')].map((b) => b.textContent)
  expect(actions).toEqual(['branch.retry', 'branch.fork'])
  ;(document.querySelectorAll('.uactions .hover button')[0] as HTMLElement).click()
  expect(tab.retry).toHaveBeenCalledOnce()
  // The retried prompt is the other branch at the same reply.
  expect(document.querySelector('.sibs')?.textContent).toContain('1/2')
  ;(document.querySelector('.sibs button[aria-label="branch.next"]') as HTMLElement).click()
  expect(tab.switchBranch).toHaveBeenCalledWith('u2')
})

test('copy says "copied" only once the clipboard has the text, and says it failed when not', async () => {
  let finish: (ok: boolean) => void = () => {}
  const writeText = vi.fn(() => new Promise<void>((resolve, reject) => (finish = (ok) => (ok ? resolve() : reject(new Error('denied'))))))
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const msg: Msg = { key: 'a1', role: 'assistant', streaming: false, stopReason: 'stop', content: [{ type: 'text', text: 'the answer' }] }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  const button = () => document.querySelector<HTMLButtonElement>('.meta .chip')!

  button().click()
  flushSync()
  expect(writeText).toHaveBeenCalledWith('the answer')
  expect(button().textContent).toBe('message.copy')
  finish(true)
  await Promise.resolve()
  await Promise.resolve()
  flushSync()
  expect(button().textContent).toBe('message.copied')

  button().click()
  finish(false)
  await Promise.resolve()
  await Promise.resolve()
  flushSync()
  expect(button().textContent).toBe('message.copyFailed')
  expect(button().title).toBe('denied')
})

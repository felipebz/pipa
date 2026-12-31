// A long conversation in a real browser, its view scrolled up: what the user sends to
// start a turn takes the view to the end; a message that only joins the queue leaves it.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'
import 'highlight.js/styles/github-dark.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = {
    frames: (_tab: string, _frames: unknown[]) => {},
    slept: (_tab: string) => {},
    woke: (_tab: string, _state: unknown, _changed: boolean, _newSession: boolean, _planLost: string) => {},
  }
  /** the commands sent to omp */
  const calls: { command: string; params?: { message?: string; streamingBehavior?: string } }[] = []
  return { overrides, svc, emit, calls }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string, params?: { message?: string; streamingBehavior?: string }) => {
      go.calls.push({ command, params })
      return command === 'get_state' ? { sessionFile: '/s/a.jsonl' } : null
    },
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
    onSlept: (fn: typeof go.emit.slept) => ((go.emit.slept = fn), () => {}),
    onWoke: (fn: typeof go.emit.woke) => ((go.emit.woke = fn), () => {}),
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: off,
    onActivateTab: off,
    onLaunched: off,
    onSessionsChanged: off,
    onSearch: off,
    onFocusChanged: off,
    onSSHQuestion: off,
    onHostSessions: off,
    onGateway: off,
    onSchedules: () => () => {},
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { settle } from './test-settle'

const HISTORY = Array.from({ length: 30 }, (_, i) => [
  { role: 'user', content: `Step ${i + 1}: look at the cluster`, timestamp: i * 2 + 1 },
  { role: 'assistant', content: [{ type: 'text', text: `Step ${i + 1} checked. `.repeat(30) }], stopReason: 'stop', timestamp: i * 2 + 2 },
]).flat()
const ENTRIES = HISTORY.map((m, i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : undefined, type: 'message', time: '2026-01-01T00:00:00Z', role: m.role, msgTime: m.timestamp }))

let app: Record<string, unknown> | null = null
beforeEach(async () => {
  go.calls.length = 0
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'Cluster' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl' } })
  go.overrides.Messages = async () => HISTORY
  go.overrides.Entries = async () => ({ entries: ENTRIES, leafId: ENTRIES.at(-1)!.id })
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  await page.viewport(965, 625)
  app = mount(App, { target: document.body })
  await settle()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const scroller = () => document.querySelector<HTMLElement>('.scroller')!
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const jump = () => document.querySelector('.jump')
const fromEnd = () => scroller().scrollHeight - scroller().scrollTop - scroller().clientHeight
const prompts = () => go.calls.filter((c) => c.command === 'prompt' && !c.params?.message?.startsWith('/'))

/** The wheel turned up over the conversation, until it rests away from its end. */
async function scrollUp() {
  expect(fromEnd()).toBeLessThan(1)
  await userEvent.wheel(scroller(), { delta: { y: -900 } })
  await expect.poll(fromEnd).toBeGreaterThan(500)
  let at = -1
  while (at !== scroller().scrollTop) {
    at = scroller().scrollTop
    await settle()
  }
  expect(jump()).not.toBeNull()
}

/** The view rests at the end, with no button to go there. */
async function atEnd() {
  await expect.poll(fromEnd).toBeLessThan(1)
  await expect.poll(jump).toBeNull()
}

async function type(text: string) {
  composer().focus()
  await userEvent.keyboard(`${text}{Enter}`)
  await expect.poll(() => prompts().length).toBe(1)
  await settle()
}

test('a message sent with the conversation scrolled up shows at its end, and the answer is followed', async () => {
  await scrollUp()
  await type('next step')
  await atEnd()
  const message = { role: 'user', content: 'next step', timestamp: 1000 }
  go.emit.frames('tab-1', [
    { type: 'agent_start' },
    { type: 'message_start', message },
    { type: 'message_end', message },
    { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'On it. '.repeat(200) }], stopReason: 'stop', timestamp: 1001 } },
  ])
  await settle()
  await atEnd()
})

test('a tab that slept and woke twice, whose omp counts its messages from the start each time: every turn shows, in order', async () => {
  const shown = () => [...document.querySelectorAll<HTMLElement>('.scroller .msg')].map((m) => m.textContent!.match(/(?:ask|half|answer) \d/)?.[0]).filter(Boolean)
  const done = (n: number) => Array.from({ length: n }, (_, i) => [`ask ${i + 1}`, `answer ${i + 1}`]).flat()
  for (const n of [1, 2, 3]) {
    if (n > 1) {
      go.emit.slept('tab-1')
      await settle()
      go.emit.woke('tab-1', { sessionFile: '/s/a.jsonl' }, false, false, '')
      await settle()
      expect(shown()).toEqual(done(n - 1))
    }
    const user = { role: 'user', content: `ask ${n}`, timestamp: 1000 + n * 10 }
    const reply = { role: 'assistant', content: [] as unknown[], timestamp: 1001 + n * 10 }
    go.emit.frames('tab-1', [
      { type: 'agent_start' },
      { type: 'message_start', messageId: 'msg-1', message: user },
      { type: 'message_end', messageId: 'msg-1', message: user },
      { type: 'message_start', messageId: 'msg-2', message: reply },
      { type: 'message_update', messageId: 'msg-2', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: `half ${n}` } },
    ])
    await expect.poll(shown).toEqual([...done(n - 1), `ask ${n}`, `half ${n}`])
    go.emit.frames('tab-1', [
      { type: 'message_end', messageId: 'msg-2', message: { ...reply, content: [{ type: 'text', text: `answer ${n}` }], stopReason: 'stop' } },
      { type: 'agent_end', messages: [] },
      { type: 'session_settled' },
    ])
    await expect.poll(shown).toEqual(done(n))
  }
  await atEnd()
})

test('Resending the prompt of a reply takes the view to the end of the conversation', async () => {
  await scrollUp()
  const view = scroller().getBoundingClientRect()
  const retry = [...document.querySelectorAll<HTMLButtonElement>('.meta button')].find((b) => {
    const r = b.getBoundingClientRect()
    return b.textContent === 'Resend as a new variant' && r.top >= view.top && r.bottom <= view.bottom - 60
  })!
  // omp rewinds past the prompt of that reply.
  const reply = Number(retry.closest<HTMLElement>('.msg')!.textContent!.match(/Step (\d+) checked/)![1])
  go.overrides.Messages = async () => HISTORY.slice(0, (reply - 1) * 2)
  go.overrides.Entries = async () => ({ entries: ENTRIES, leafId: `e${(reply - 1) * 2 - 1}` })
  await userEvent.click(retry)
  await expect.poll(() => prompts().length).toBe(1)
  await settle()
  await atEnd()
})

test('a message queued while the agent is busy leaves the view where it was', async () => {
  go.emit.frames('tab-1', [{ type: 'agent_start' }])
  await settle()
  await scrollUp()
  const before = scroller().scrollTop
  await type('and the logs')
  go.emit.frames('tab-1', [{ type: 'queue_update', steering: ['and the logs'], followUp: [] }])
  await settle()
  expect(prompts()[0].params?.streamingBehavior).toBe('steer')
  expect(scroller().scrollTop).toBe(before)
  expect(jump()).not.toBeNull()
})

test.each([
  [965, 625],
  [720, 480],
])('at %ix%i, the first message edited from a scrolled view: the edit line shows whole, and nothing offers to go to the end of an empty conversation', async (w, h) => {
  await page.viewport(w, h)
  await settle()
  await scrollUp()
  scroller().scrollTop = 0
  await settle()
  go.overrides.Messages = async () => []
  const first = document.querySelector<HTMLElement>('.msg')!
  ;[...first.querySelectorAll<HTMLButtonElement>('.uactions button')].find((b) => b.textContent === 'Edit')!.click()
  await settle()
  await expect.poll(() => composer().value).toBe('Step 1: look at the cluster')
  await expect.poll(jump).toBeNull()
  const line = document.querySelector<HTMLElement>('.editing')!
  const back = line.querySelector('button')!
  expect(line.textContent).toContain('Editing an earlier message')
  for (const el of [line, back, composer()]) {
    const r = el.getBoundingClientRect()
    expect(r.height).toBeGreaterThan(10)
    expect(r.bottom).toBeLessThanOrEqual(h)
    expect(r.right).toBeLessThanOrEqual(w)
  }
  expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
  expect(getComputedStyle(line).borderLeftWidth).toBe('0px')
})

test('a conversation that fits has no end to go to: the wheel turned up does not offer it', async () => {
  go.overrides.Messages = async () => HISTORY.slice(0, 1)
  document.querySelector<HTMLElement>('.msg')!.querySelector<HTMLButtonElement>('.uactions button')!.click()
  await settle()
  await expect.poll(() => scroller().scrollHeight <= scroller().clientHeight).toBe(true)
  await userEvent.wheel(scroller(), { delta: { y: -300 } })
  await settle()
  expect(jump()).toBeNull()
})

/** The reply being written, n lines long. */
const growing = (n: number) => {
  const message = { role: 'assistant', content: [{ type: 'text', text: Array.from({ length: n }, (_, i) => `Line ${i + 1} of the answer.`).join('\n\n') }], timestamp: 2000 }
  return n === 1 ? [{ type: 'agent_start' }, { type: 'message_start', message }] : [{ type: 'message_update', message, assistantMessageEvent: { type: 'text_delta' } }]
}

test.each<[string, () => Promise<unknown>]>([
  ['the wheel, one notch of a few pixels', () => userEvent.wheel(scroller(), { delta: { y: -20 } })],
  [
    'a touchpad, a pixel or so at a time',
    async () => {
      for (const y of [-2, -4, -5, -4, -2, -1]) await userEvent.wheel(scroller(), { delta: { y } })
    },
  ],
  ['the up arrow', () => (scroller().focus(), userEvent.keyboard('{ArrowUp}'))],
])('%s lets go of a reply being written, close to its end; scrolling down to it follows it again', async (_name, up) => {
  go.emit.frames('tab-1', growing(1))
  await settle()
  for (let n = 2; n < 6; n++) (go.emit.frames('tab-1', growing(n)), await settle())
  await atEnd()
  const at = scroller().scrollTop
  await up()
  await expect.poll(() => scroller().scrollTop).toBeLessThan(at)
  await expect.poll(jump).not.toBeNull()
  // Let go: the scroll done, it stays where it was left as the reply goes on.
  let rest = -1
  while (rest !== scroller().scrollTop) {
    rest = scroller().scrollTop
    await settle()
  }
  expect(at - rest).toBeLessThan(48)
  for (let n = 6; n < 12; n++) (go.emit.frames('tab-1', growing(n)), await settle())
  expect(Math.abs(scroller().scrollTop - rest)).toBeLessThan(1)
  expect(jump()).not.toBeNull()
  await userEvent.wheel(scroller(), { delta: { y: 3000 } })
  await atEnd()
  go.emit.frames('tab-1', growing(20))
  await settle()
  await atEnd()
})

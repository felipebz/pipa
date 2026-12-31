// Pinned messages in a real browser: a plan at the start of a long conversation, pinned,
// read in its panel while the work goes on, and gone back to in the conversation.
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
  const emit = { frames: (_tab: string, _frames: unknown[]) => {} }
  /** the commands sent to omp */
  const calls: { command: string; params?: Record<string, any> }[] = []
  return { overrides, svc, emit, calls, omp: null as unknown as FakeSession }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string, params?: Record<string, any>) => {
      go.calls.push({ command, params })
      return command === 'get_state' ? { sessionFile: '/s/a.jsonl', sessionId: 's', isSettled: true } : go.omp.call(command, params)
    },
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
    onSlept: () => () => {},
    onWoke: () => () => {},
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
import { FakeSession } from './lib/__fixtures__/fakeSession'
import { settle, until } from './test-settle'

const PLAN = '# Rollout plan\n\nSee `internal/retry.go`.\n\n' + Array.from({ length: 60 }, (_, i) => `${i + 1}. Step ${i + 1} of the plan, with what it takes`).join('\n')
let plan = ''
let app: Record<string, unknown> | null = null

async function open(steps = 40) {
  go.omp.say('user', 'plan it')
  plan = go.omp.say('assistant', PLAN)
  for (let i = 0; i < steps; i++) {
    go.omp.say('user', `Phase ${i + 1}: go on`)
    go.omp.say('assistant', `## Phase ${i + 1}\n\n` + `Phase ${i + 1} checked. `.repeat(40) + '\n\n```go\nfunc a() {}\n```')
  }
  await start()
}
async function start() {
  if (app) unmount(app)
  app = mount(App, { target: document.body })
  await settle()
}
beforeEach(async () => {
  go.omp = new FakeSession()
  go.calls.length = 0
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'Rollout' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: '/s/a.jsonl', sessionId: 's' } })
  go.overrides.Messages = async () => go.omp.messages()
  go.overrides.Entries = (async (_: string, since: string) => go.omp.since(since)) as never
  go.overrides.EntryText = (async (_: string, id: string) => [go.omp.get(id)!.full]) as never
  go.overrides.ExistingFiles = (async (_: string, bases: string[], paths: string[]) => Object.fromEntries(paths.map((p) => [p, { base: bases[0], path: p }]))) as never
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  await page.viewport(1500, 800)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const button = (root: ParentNode | null, text: string) => [...(root?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === text)!
const panel = () => document.querySelector<HTMLElement>('.side-slot aside')
const chip = () => [...document.querySelectorAll<HTMLButtonElement>('.head > .chip')].find((b) => b.textContent?.startsWith('Pinned'))
const scroller = () => document.querySelector<HTMLElement>('.scroller')!
const msgOf = (text: string) => [...document.querySelectorAll<HTMLElement>('.scroller .msg')].find((m) => m.textContent?.includes(text))!
/** How far an element's top is below the conversation's. */
const below = (el: HTMLElement) => el.getBoundingClientRect().top - scroller().getBoundingClientRect().top
const label = (id: string, name: string) => go.omp.call('set_label', { entryId: id, label: name })

test('a reply pinned gets its button in the header; the panel opens on it, whole, with its links; unpinned, both go', async () => {
  await open(1)
  expect(chip()).toBeUndefined()
  button(msgOf('Rollout plan'), 'Pin').click()
  await until(() => expect(chip()?.textContent).toBe('Pinned1'))
  expect(button(msgOf('Rollout plan'), 'Unpin')).toBeDefined()
  chip()!.click()
  await until(() => expect(panel()?.querySelector('h1')?.textContent).toBe('Rollout plan'))
  expect(panel()!.querySelectorAll('li')).toHaveLength(60)
  expect(panel()!.querySelector('.list')).toBeNull()
  await until(() => expect(panel()!.querySelector('code.file-ref')).not.toBeNull())
  button(panel(), 'Unpin').click()
  await until(() => expect(chip()).toBeUndefined())
  expect(panel()).toBeNull()
  expect(button(msgOf('Rollout plan'), 'Pin')).toBeDefined()
})

test('Go to message lands on the top of a reply far away, rendered, and lets go of the end', async () => {
  await open()
  label(plan, 'Rollout plan')
  await start()
  expect(scroller().scrollHeight - scroller().scrollTop - scroller().clientHeight).toBeLessThan(2)
  expect(msgOf('Rollout plan').querySelector('.far')).not.toBeNull()
  chip()!.click()
  await until(() => expect(panel()?.querySelector('h1')).toBeTruthy())
  button(panel(), 'Go to message').click()
  await until(() => expect(Math.abs(below(msgOf('Rollout plan')) - 12)).toBeLessThan(2))
  expect(msgOf('Rollout plan').querySelector('h1')).not.toBeNull()
  // A reply that comes meanwhile does not take the view with it.
  const at = scroller().scrollTop
  go.emit.frames('tab-1', [{ type: 'agent_start' }, { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'More. '.repeat(400) }], stopReason: 'stop', timestamp: 9e12 } }])
  await settle()
  expect(scroller().scrollTop).toBe(at)
  expect(document.querySelector('.jump')).not.toBeNull()
})

test('a search open keeps its match, and goes back to it; the one gone to stays rendered', async () => {
  await open()
  label(plan, 'Rollout plan')
  await start()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, cancelable: true }))
  await until(() => expect(document.querySelector('.search input')).not.toBeNull())
  await userEvent.fill(document.querySelector('.search input')!, 'Phase 20 checked')
  const boxed = () => document.querySelector<HTMLElement>('.search-box.current')
  await until(() => expect(boxed()).not.toBeNull())
  const count = document.querySelector('.search .count')!.textContent
  chip()!.click()
  await until(() => expect(panel()?.querySelector('h1')).toBeTruthy())
  button(panel(), 'Go to message').click()
  // Below the search bar, which covers the top of the view.
  await until(() => expect(Math.abs(below(msgOf('Rollout plan')) - 52)).toBeLessThan(2))
  expect(document.querySelector('.search .count')!.textContent).toBe(count)
  await new Promise((r) => setTimeout(r, 400))
  expect(Math.abs(below(msgOf('Rollout plan')) - 52)).toBeLessThan(2)
  // Its match, now far, is still rendered too: the search holds it.
  expect(msgOf('Phase 20 checked').querySelector('.far')).toBeNull()
  expect(msgOf('Phase 25 checked').querySelector('.far')).not.toBeNull()
  document.querySelector<HTMLButtonElement>('.search button[title^="Next"]')!.click()
  await until(() => {
    const b = boxed()!.getBoundingClientRect()
    expect(b.top).toBeGreaterThan(scroller().getBoundingClientRect().top)
    expect(b.bottom).toBeLessThan(scroller().getBoundingClientRect().bottom)
  })
})

test('compacted or on another branch, the text is still there and the button says why it is off', async () => {
  go.omp.say('user', 'plan it')
  plan = go.omp.say('assistant', PLAN)
  const old = go.omp.say('assistant', 'Another way.')
  go.omp.leaf = plan
  go.omp.say('user', 'phase 1')
  go.omp.compact()
  go.omp.say('user', 'phase 2')
  label(plan, 'Rollout plan')
  label(old, 'Another way')
  await start()
  chip()!.click()
  // The last one pinned shows first.
  await until(() => expect(panel()?.querySelector('.text')?.textContent).toContain('Another way.'))
  expect([...panel()!.querySelectorAll('.item .name')].map((n) => n.textContent)).toEqual(['Rollout plan', 'Another way'])
  const goTo = () => button(panel(), 'Go to message')
  expect([goTo().disabled, goTo().title]).toEqual([true, 'The message is on another variant of the conversation.'])
  panel()!.querySelector<HTMLButtonElement>('.item')!.click()
  await until(() => expect(panel()!.querySelectorAll('li')).toHaveLength(60))
  expect([goTo().disabled, goTo().title]).toEqual([true, 'The message left the conversation when it was compacted.'])
})

test('the one chosen and how far it was read come back with the panel', async () => {
  await open(3)
  const first = go.omp.entries[3].id
  label(plan, 'Rollout plan')
  label(first, 'Phase 1')
  await start()
  chip()!.click()
  await until(() => expect(panel()?.querySelector('.text')?.textContent).toContain('Phase 1'))
  panel()!.querySelector<HTMLButtonElement>('.item')!.click()
  await until(() => expect(panel()!.querySelectorAll('li')).toHaveLength(60))
  const text = () => panel()!.querySelector<HTMLElement>('.text')!
  text().scrollTop = 300
  await settle()
  chip()!.click()
  await until(() => expect(panel()).toBeNull())
  chip()!.click()
  await until(() => expect(text().scrollTop).toBe(300))
  expect(text().textContent).toContain('Rollout plan')
})

test.each([
  [720, 480, 'en'],
  [720, 480, 'pt-BR'],
  [965, 625, 'pt-BR'],
])('at %ix%i in %s the button is in the header or in "⋯", and the panel gives way to the message it goes to', async (w, h, locale) => {
  go.overrides.Info = async () => ({ locale })
  await page.viewport(w, h)
  await open(10)
  label(plan, 'Rollout plan')
  await start()
  const name = locale === 'en' ? 'Pinned' : 'Fixadas'
  const head = document.querySelector<HTMLElement>('.head')!
  let b = [...head.querySelectorAll<HTMLButtonElement>(':scope > .chip')].find((c) => c.textContent?.startsWith(name))
  if (!b) {
    head.querySelector<HTMLButtonElement>('.pop > .chip')!.click()
    await settle()
    b = [...head.querySelectorAll<HTMLButtonElement>('.hmenu .item')].find((c) => c.textContent?.startsWith(name))
  }
  expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth)
  b!.click()
  await until(() => expect(panel()?.querySelector('h1')).toBeTruthy())
  for (const el of panel()!.querySelectorAll('.acts button')) expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(w)
  const over = !!document.querySelector('.side-slot.over')
  button(panel(), locale === 'en' ? 'Go to message' : 'Ir para a mensagem').click()
  await until(() => expect(Math.abs(below(msgOf('Rollout plan')) - 12)).toBeLessThan(2))
  expect(panel() === null).toBe(over)
})

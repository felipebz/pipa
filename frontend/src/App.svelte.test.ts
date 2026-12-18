// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The Go service: each test says what RestoreTabs and StartupFolders give;
// OpenTab starts a tab; anything else answers nothing.
const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, {
    get: (o, k: string) => (o[k] ??= async () => null),
  })
  /** each started tab's get_state */
  const states: Record<string, unknown> = {}
  return { overrides, svc, states }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string) => (command === 'get_state' ? go.states[tab] : null),
    respond: async () => {},
    onFrames: off,
    onClosed: off,
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: off,
    onActivateTab: off,
    onSessionsChanged: off,
    onSearch: off,
    onFocusChanged: off,
    onFilesDropped: off,
    errorText: String,
  }
})
vi.mock('./lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
  LOCALES: [{ id: 'en', name: 'English' }],
  setLocale: () => {},
  useSystemLocale: () => {},
}))

import App from './App.svelte'

let app: Record<string, unknown> | null = null
let started: string[][] = []

beforeEach(() => {
  started = []
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({})
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true } })
  go.overrides.OpenTab = async (cwd: string, session: string, profile: string, approval: string) => {
    started.push([cwd, session, profile, approval])
    const id = `tab-${started.length}`
    go.states[id] = { sessionFile: session || `/s/new-${started.length}.jsonl` }
    return { id, cwd, profile, state: go.states[id] }
  }
  go.overrides.Messages = async () => [{ role: 'user', content: 'hello', timestamp: 1 }]
})

afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 10; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

const sidebarTabs = () => [...document.querySelectorAll('.side .item')].slice(0, 99).map((e) => e.querySelector('.head-row .ellipsis')?.textContent?.trim())

const SAVED = {
  tabs: [
    { cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha' },
    { cwd: '/b', profile: 'work' },
    { cwd: '/c', profile: '', session: '/s/c.jsonl', title: 'Gamma', approval: 'write', panel: 'changes' },
  ],
  active: 2,
  dropped: [{ cwd: '/d', profile: 'gone', title: 'Delta', reason: 'profile' }],
}

test('the saved tabs come back in order; only the one on show starts its omp', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()

  expect(started).toEqual([['/c', '/s/c.jsonl', '', 'write']])
  // The started one shows its conversation's own title; the others, the saved one.
  expect(sidebarTabs().slice(0, 3)).toEqual(['Alpha', 'tab.newConversation', 'hello'])
  // Its panel is back, and the tabs left out are said.
  expect(document.querySelector('.head .chip.on')?.textContent).toContain('changes.title')
  expect(document.querySelector('.toast.warning')?.textContent).toContain('restore.dropped')
  expect(document.querySelector('.toast.warning')?.textContent).toContain('Delta')

  // Another tab starts the first time it shows, with what it had.
  ;(document.querySelectorAll('.side .item')[1] as HTMLElement).click()
  await settle()
  expect(started).toEqual([
    ['/c', '/s/c.jsonl', '', 'write'],
    ['/b', '', 'work', ''],
  ])
  ;(document.querySelectorAll('.side .item')[2] as HTMLElement).click()
  await settle()
  expect(started).toHaveLength(2)
})

test('folders on the command line open after the saved tabs, which wait', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => ['/cli']
  go.overrides.FolderProfile = async () => ''
  app = mount(App, { target: document.body })
  await settle()

  expect(started).toEqual([['/cli', '', '', '']])
  expect(sidebarTabs()).toHaveLength(4)
  expect(document.querySelectorAll('.side .item')[3].classList.contains('active')).toBe(true)
})

test('the tabs are saved after a change, not before the saved ones are back', async () => {
  const saves: unknown[] = []
  go.overrides.SaveTabs = async (t: unknown) => void saves.push(t)
  let restore!: (r: unknown) => void
  go.overrides.RestoreTabs = () => new Promise((r) => (restore = r))
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  await new Promise((r) => setTimeout(r, 700))
  expect(saves).toEqual([])

  restore(SAVED)
  await settle()
  ;(document.querySelectorAll('.side .item')[0] as HTMLElement).click()
  await settle()
  await new Promise((r) => setTimeout(r, 700))
  expect(saves.length).toBeGreaterThan(0)
  const last = saves.at(-1) as { tabs: { cwd: string; session: string }[]; active: number }
  expect(last.tabs.map((t) => t.cwd)).toEqual(['/a', '/b', '/c'])
  expect(last.active).toBe(0)
  expect(last.tabs[0].session).toBe('/s/a.jsonl')
})

test('the settings open from the gear and Ctrl+, and close with Esc or a click outside', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const dialog = () => document.querySelector('[role="dialog"][aria-labelledby="settings-title"]')
  expect(dialog()).toBeNull()

  ;(document.querySelector('.side .gear') as HTMLElement).click()
  await settle()
  expect(dialog()).not.toBeNull()
  dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await settle()
  expect(dialog()).toBeNull()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
  await settle()
  expect(dialog()).not.toBeNull()
  // Other shortcuts wait while it shows.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true }))
  await settle()
  expect(started).toEqual([])
  ;(document.querySelector('.scrim') as HTMLElement).click()
  await settle()
  expect(dialog()).toBeNull()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true }))
  await settle()
  expect(dialog()).not.toBeNull()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
  await settle()
  expect(dialog()).toBeNull()
})

test('the bell turns the notifications on and off', async () => {
  const changes: unknown[] = []
  go.overrides.SetPreferences = async (c: { notify: object }) => {
    changes.push(c)
    return { reopenTabs: true, notify: c.notify }
  }
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const bell = () => document.querySelector('.head [aria-label="notify.toggle"]') as HTMLElement
  expect(bell().getAttribute('aria-pressed')).toBe('true')
  bell().click()
  await settle()
  expect(changes).toEqual([{ notify: { enabled: false, done: true, waiting: true, error: true } }])
  expect(bell().getAttribute('aria-pressed')).toBe('false')
})

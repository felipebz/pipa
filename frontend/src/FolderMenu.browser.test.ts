// The menu of the sidebar's folder icon, over an open tab, in a real browser:
// what each item opens, the keys, and that it fits whatever the window.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { sessions: (_l: unknown) => {} }
  return { overrides, svc, emit }
})
vi.mock('./lib/bridge', () => {
  const emit = go.emit
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async () => null,
    respond: async () => {},
    onFrames: off,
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
    onHostSessions: (fn: (l: unknown) => void) => {
      emit.sessions = fn
      return () => {}
    },
    onGateway: off,
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { setLocale } from './lib/i18n.svelte'

const LONG = '/home/me/work/customers/a-very-long-customer-name/projects/2026/migration/services/queue-worker'
const RECENT = [
  { host: '', dir: '/home/me/dev/app', profile: '' },
  { host: 'box', dir: '/srv/api', profile: '' },
  { host: '', dir: LONG, profile: 'work' },
  { host: 'build-machine', dir: LONG, profile: '' },
  { host: '', dir: '/tmp/five', profile: '' },
  { host: '', dir: '/tmp/six', profile: '' },
]
const session = (cwd: string) => ({ file: `${cwd}/s.jsonl`, cwd, title: `Talk in ${cwd}`, preview: '', modified: new Date().toISOString(), model: '', size: 1, branches: 1, profile: '' })

let app: Record<string, unknown> | null = null
let picked = 0
let there: unknown[][] = []
let giveUp: (e: string) => void
beforeEach(async () => {
  localStorage.clear()
  setLocale('en')
  picked = 0
  there = []
  const o = go.overrides
  for (const k of Object.keys(o)) delete o[k]
  o.Info = async () => ({ locale: 'en', ompVersion: '1.2.3', home: '/home/me' })
  o.StartupFolders = async () => []
  o.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  o.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  o.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/a.jsonl', title: 'The open tab' }], active: 0, dropped: [] })
  o.OpenTab = async (cwd: string, s: string) => ({ id: 'tab-1', cwd, profile: '', state: { sessionFile: s } })
  o.Messages = async () => [{ role: 'user', content: 'what the tab shows', timestamp: 1 }]
  o.Sessions = async () => [session('/home/me/dev/app'), session('/picked')]
  o.RecentProjects = async () => RECENT
  o.PickFolder = async () => (picked++, '/picked')
  o.FolderProfile = async () => ''
  o.HostAccounts = async () => ({ here: true, last: { box: 'here' } })
  o.OpenHostFolder = (...args: unknown[]) => {
    there.push(args)
    return new Promise((_, fail) => (giveUp = fail))
  }
  o.CancelOpen = async () => giveUp('host(cancelled): ')
  await page.viewport(1100, 700)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}
async function start() {
  app = mount(App, { target: document.body })
  await settle()
  expect(document.body.textContent).toContain('what the tab shows')
}
const icon = () => document.querySelector<HTMLButtonElement>('.side .top button[aria-haspopup="menu"]')!
const menu = () => document.querySelector<HTMLElement>('.side .menu')
const items = () => [...menu()!.querySelectorAll<HTMLElement>('[role=menuitem]')]
async function openMenu() {
  await userEvent.click(icon())
  await settle()
  expect(menu()).not.toBeNull()
}
/** The tab shows, with nothing over it. */
function onTheTab() {
  expect(menu()).toBeNull()
  expect(document.querySelector('.folder, .opening, dialog[open]')).toBeNull()
  expect(document.body.textContent).toContain('what the tab shows')
}

test('it offers a folder here, one on another machine, and the last five, as the start screen orders them', async () => {
  await start()
  await openMenu()
  expect(icon().title).toBe('Open a folder, here or on another machine')
  expect(items().map((i) => i.textContent!.trim())).toEqual(['Open folder…Ctrl O', 'On another machine…', '~/dev/app', 'box:/srv/api', expect.stringContaining('/queue-worker'), `build-machine:${LONG}`, '/tmp/five'])
  expect(items()[4].title).toBe(LONG)
  await userEvent.click(items()[0])
  await settle()
  expect(picked).toBe(1)
  expect(document.querySelector('.folder .path')?.textContent).toBe('/picked')
})

test('another machine asks which, and giving that up comes back to the tab and the icon', async () => {
  await start()
  await openMenu()
  await userEvent.click(items()[1])
  await settle()
  expect(document.querySelector('dialog[open]')?.textContent).toContain('Machine')
  await userEvent.keyboard('{Escape}')
  await settle()
  onTheTab()
  expect(document.activeElement).toBe(icon())
})

test('a recent folder here shows its conversations', async () => {
  await start()
  await openMenu()
  await userEvent.click(items()[2])
  await settle()
  expect(menu()).toBeNull()
  expect(document.querySelector('.folder .row')?.textContent).toContain('Talk in /home/me/dev/app')
  await userEvent.keyboard('{Escape}')
  await settle()
  onTheTab()
})

test('a recent folder there connects with the accounts used before and shows its conversations; leaving them comes back to the tab', async () => {
  await start()
  await openMenu()
  await userEvent.click(items()[3])
  await settle()
  expect(there).toEqual([['/srv/api', '', 'box', 'here']])
  go.emit.sessions({ id: 1, host: 'box', dir: '/srv/api', more: false, error: '', sessions: [{ ...session('/srv/api'), id: 'x', held: false }] })
  await settle()
  expect(document.querySelector('.folder .path')?.textContent).toBe('box:/srv/api')
  await userEvent.keyboard('{Escape}')
  await settle()
  onTheTab()
})

test('the folders are read as it opens; without any there is no group', async () => {
  await start()
  go.overrides.RecentProjects = async () => [{ host: 'new', dir: '/just/opened', profile: '' }]
  await openMenu()
  expect(items().slice(2).map((i) => i.textContent!.trim())).toEqual(['new:/just/opened'])
  await userEvent.keyboard('{Escape}')
  go.overrides.RecentProjects = async () => []
  await settle()
  await openMenu()
  expect(items()).toHaveLength(2)
  expect(menu()!.textContent).not.toContain('Recent')
})

test('Ctrl+O goes straight to the folder picker', async () => {
  await start()
  await userEvent.keyboard('{Control>}o{/Control}')
  await settle()
  expect(picked).toBe(1)
  expect(menu()).toBeNull()
})

test('the keys: arrows round the items, Enter opens, Esc closes and the focus is back on the icon', async () => {
  await start()
  icon().focus()
  await userEvent.keyboard('{Enter}')
  await settle()
  await userEvent.keyboard('{ArrowUp}')
  expect(document.activeElement).toBe(items().at(-1))
  await userEvent.keyboard('{ArrowDown}')
  expect(document.activeElement).toBe(items()[0])
  await userEvent.keyboard('{Escape}')
  await settle()
  expect(menu()).toBeNull()
  expect(document.activeElement).toBe(icon())
  await userEvent.keyboard('{Enter}')
  await settle()
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}')
  await settle()
  expect(document.querySelector('.folder .row')?.textContent).toContain('Talk in /home/me/dev/app')
  // A click outside closes it too.
  await openMenu()
  document.querySelector<HTMLElement>('.side .backdrop')!.click()
  await settle()
  expect(menu()).toBeNull()
})

describe.each([
  ['a wide window', 1100, 700, 0],
  ['the narrowest sidebar', 900, 500, 200],
  ['the smallest window', 720, 480, 0],
  ['the sidebar over the conversation', 520, 420, 0],
])('in %s', (_name, width, height, sidebar) => {
  test('it is whole in the window, each folder by its name, and what it opens is not under the sidebar', async () => {
    if (sidebar) localStorage.setItem('pipa.width.sidebar', String(sidebar))
    await page.viewport(width, height)
    await start()
    if (!icon()) {
      document.querySelector<HTMLButtonElement>('.sidebar-toggle')!.click()
      await settle()
    }
    await openMenu()
    if (sidebar) expect(document.querySelector('.side')!.getBoundingClientRect().width).toBeLessThanOrEqual(sidebar)
    const m = menu()!.getBoundingClientRect()
    expect(m.left).toBeGreaterThanOrEqual(0)
    expect(m.top).toBeGreaterThanOrEqual(0)
    expect(m.right).toBeLessThanOrEqual(width)
    expect(m.bottom).toBeLessThanOrEqual(height)
    expect(menu()!.scrollWidth).toBeLessThanOrEqual(menu()!.clientWidth)
    for (const item of items()) {
      item.scrollIntoView({ block: 'nearest' })
      const r = item.getBoundingClientRect()
      expect(item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true)
      expect(document.elementFromPoint(r.right - 12, r.top + r.height / 2)?.closest('.menu')).toBe(menu())
      const name = item.querySelector<HTMLElement>('.name')
      if (name) expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth)
    }
    const long = items()[5]
    const [host, before, name] = ['.host', '.before', '.name'].map((c) => long.querySelector<HTMLElement>(c)!)
    expect(before.scrollWidth).toBeGreaterThan(before.clientWidth)
    expect([host.textContent, name.textContent]).toEqual(['build-machine:', 'queue-worker'])
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth)
    await userEvent.click(items()[2])
    await settle()
    const row = document.querySelector('.folder .row')!.getBoundingClientRect()
    expect(document.elementFromPoint(row.left + 20, row.top + row.height / 2)?.closest('.folder')).not.toBeNull()
  })
})

test('from the sidebar over the conversation, giving up another machine leaves the tab in sight and the focus on the page', async () => {
  await page.viewport(520, 420)
  await start()
  document.querySelector<HTMLButtonElement>('.sidebar-toggle')!.click()
  await settle()
  await openMenu()
  await userEvent.click(items()[1])
  await settle()
  await userEvent.keyboard('{Escape}')
  await settle()
  onTheTab()
  expect(document.querySelector('.side')).toBeNull()
  expect(document.activeElement).not.toBe(document.body)
})

// The two ways to a worktree, over an open tab, in a real browser: where they
// show, the dialog, and what each end of it leaves behind.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { frames: (_tab: string, _frames: unknown[]) => {} }
  return { overrides, svc, emit, prompt: async (_tab: string, _message: string): Promise<unknown> => null }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string, params?: { message: string }) => (command === 'get_state' ? { sessionFile: `/s/${tab}.jsonl` } : command === 'prompt' ? go.prompt(tab, params!.message) : null),
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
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
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'
import { setLocale } from './lib/i18n.svelte'

let app: Record<string, unknown> | null = null
let opened: unknown[][]
let closed: string[]
/** each /wt sent, and how to end it */
let asked: { tab: string; line: string; moves: () => void; refuses: (why: string) => void }[]
let repo: Record<string, unknown>

beforeEach(async () => {
  localStorage.clear()
  setLocale('en')
  opened = []
  closed = []
  asked = []
  repo = { repo: true, root: '/work/proj', prefix: '', files: [] }
  const o = go.overrides
  for (const k of Object.keys(o)) delete o[k]
  o.Info = async () => ({ locale: 'en', ompVersion: '1.2.3', home: '/home/me' })
  o.StartupFolders = async () => []
  o.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  o.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  o.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: 'work', session: '/s/a.jsonl', title: 'The open tab', approval: 'write' }], active: 0, dropped: [] })
  o.OpenTab = async (...args: unknown[]) => {
    opened.push(args)
    return { id: `tab-${opened.length}`, cwd: args[0], profile: args[2], state: {} }
  }
  o.CloseTab = async (id: string) => void closed.push(id)
  o.Messages = async () => [{ role: 'user', content: 'what the tab shows', timestamp: 1 }]
  o.Changes = async () => repo
  go.prompt = (tab, line) => {
    if (!line.startsWith('/wt')) return Promise.resolve({ agentInvoked: false })
    return new Promise((r) => {
      const end = (frames: unknown[]) => (go.emit.frames(tab, frames), r({ agentInvoked: false }))
      const message = { role: 'custom', customType: 'session-move', content: '', display: true, details: { fromCwd: '/work/proj', cwd: '/wt/one' }, timestamp: 5 }
      asked.push({ tab, line, moves: () => end([{ type: 'message_start', message }, { type: 'message_end', message }]), refuses: (text) => end([{ type: 'command_output', text }]) })
    })
  }
  await page.viewport(1100, 700)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle(ms = 0) {
  await new Promise((r) => setTimeout(r, ms))
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}
const offer = (tab: string) => go.emit.frames(tab, [{ type: 'available_commands_update', commands: [{ name: 'wt', source: 'builtin' }] }])
async function start() {
  app = mount(App, { target: document.body })
  await settle(30)
  offer('tab-1')
  await settle()
}
const icon = () => document.querySelector<HTMLButtonElement>('.side .top button[aria-haspopup="menu"]')!
const more = () => document.querySelector<HTMLButtonElement>('.head .pop > .chip')
const entry = (text: string) => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((i) => i.textContent!.trim() === text)
const dialog = () => document.querySelector<HTMLElement>('dialog[open]')
const field = () => dialog()!.querySelector('input')!
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const NEW = 'New conversation in a worktree…'
const MOVE = 'Move conversation to a worktree…'
const EXISTS = "Worktree creation failed: Branch 'one' already exists; pick another name."

async function ask(kind: 'new' | 'move') {
  await userEvent.click(kind === 'new' ? icon() : more()!)
  await settle()
  await userEvent.click(entry(kind === 'new' ? NEW : MOVE)!)
  await settle()
  expect(document.activeElement).toBe(field())
}

test('both show only with /wt and the folder in a git repository, the second in a "⋯" of its own', async () => {
  app = mount(App, { target: document.body })
  await settle(30)
  expect(more()).toBeNull()
  offer('tab-1')
  await settle()
  await userEvent.click(more()!)
  await settle()
  expect([...document.querySelectorAll('.hmenu [role=menuitem]')].map((i) => i.textContent)).toEqual([MOVE])
  await userEvent.keyboard('{Escape}')
  await userEvent.click(icon())
  await settle()
  expect([...document.querySelectorAll('.side [role=menuitem]')].map((i) => i.textContent!.trim()).slice(0, 3)).toEqual(['Open folder…Ctrl O', NEW, 'On another machine…'])
})

test.each([
  ['no repository', { repo: false, root: '', prefix: '', files: [] }],
  ['repositories under the folder only', { repo: false, root: '', prefix: '', files: [], repos: [{ dir: 'sub', root: '/work/proj/sub', branch: 'main', files: [] }] }],
])('with %s neither shows', async (_name, list) => {
  repo = list
  await start()
  expect(more()).toBeNull()
  await userEvent.click(icon())
  await settle()
  expect(entry(NEW)).toBeUndefined()
})

test('moving: Enter sends it once, the dialog says it works, and closes as the conversation is there; the draft stays', async () => {
  await start()
  await userEvent.type(composer(), 'half a thought')
  await ask('move')
  expect(dialog()!.textContent).not.toContain('will be stopped')
  go.emit.frames('tab-1', [{ type: 'agent_start' }])
  await settle()
  expect(dialog()!.textContent).toContain('The reply in progress will be stopped.')
  await userEvent.keyboard('feat/x{Enter}')
  await settle()
  expect(dialog()!.textContent).toContain('Creating the worktree…')
  await userEvent.keyboard('{Enter}')
  await settle()
  expect(asked.map((a) => [a.tab, a.line])).toEqual([['tab-1', '/wt feat/x']])
  asked[0].moves()
  await settle()
  expect(dialog()).toBeNull()
  expect(document.querySelector('.path .name')?.textContent).toBe('one')
  expect(document.activeElement).toBe(more())
  expect(composer().value).toBe('half a thought')
  expect(opened).toHaveLength(1)
})

test('a refusal shows in the dialog with the name to change; Esc gives the focus back', async () => {
  await start()
  await ask('move')
  await userEvent.keyboard('one{Enter}')
  await settle()
  asked[0].refuses(EXISTS)
  await settle(300)
  expect(dialog()!.textContent).toContain(EXISTS)
  expect([field().value, document.activeElement, field().selectionEnd]).toEqual(['one', field(), 3])
  await userEvent.keyboard('two{Enter}')
  await settle()
  expect(asked[1].line).toBe('/wt two')
  expect(dialog()!.textContent).not.toContain(EXISTS)
  asked[1].refuses(EXISTS)
  await settle(300)
  await userEvent.keyboard('{Escape}')
  await settle()
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(more())
  expect(closed).toEqual([])
})

test('a new one opens in the folder and profile of the tab with the first try, and the next try uses it', async () => {
  await start()
  await userEvent.type(composer(), 'half a thought')
  await ask('new')
  expect(opened).toHaveLength(1)
  await userEvent.keyboard('one{Enter}')
  await settle(30)
  expect(opened[1].slice(0, 5)).toEqual(['/work/proj', '', 'work', '', ''])
  asked[0].refuses(EXISTS)
  await settle(300)
  await userEvent.keyboard('{Backspace}{Enter}')
  await settle()
  expect(asked.map((a) => [a.tab, a.line])).toEqual([
    ['tab-2', '/wt one'],
    ['tab-2', '/wt'],
  ])
  asked[1].moves()
  await settle()
  expect(dialog()).toBeNull()
  expect(opened).toHaveLength(2)
  expect(closed).toEqual([])
  expect(document.activeElement).toBe(composer())
  expect(composer().value).toBe('')
  await userEvent.keyboard('{Control>}1{/Control}')
  await settle()
  expect(composer().value).toBe('half a thought')
})

test('given up after a refusal, the new one goes and the tab before is back as it was', async () => {
  await start()
  await userEvent.type(composer(), 'half a thought')
  await ask('new')
  await userEvent.keyboard('one{Enter}')
  await settle(30)
  asked[0].refuses(EXISTS)
  await settle(300)
  await userEvent.keyboard('{Escape}')
  await settle()
  expect(closed).toEqual(['tab-2'])
  expect(document.body.textContent).toContain('what the tab shows')
  // The tab comes back with the focus in its composer, as when it left.
  expect(composer().value).toBe('half a thought')
  expect(document.activeElement).toBe(composer())
})

test('given up while omp starts, nothing is asked of it and the new one goes', async () => {
  await start()
  let started = (_: unknown) => {}
  go.overrides.OpenTab = () => new Promise((r) => (started = r))
  await ask('new')
  await userEvent.keyboard('one{Enter}')
  await settle()
  await userEvent.keyboard('{Escape}')
  started({ id: 'tab-2', cwd: '/work/proj', profile: 'work', state: {} })
  await settle()
  expect([asked, closed]).toEqual([[], ['tab-2']])
  expect(document.body.textContent).toContain('what the tab shows')
})

test.each(['new', 'move'] as const)('closed while omp works, a refusal is still said: %s', async (kind) => {
  await start()
  await ask(kind)
  await userEvent.keyboard('one{Enter}')
  await settle(30)
  expect(dialog()!.textContent).toContain('omp goes on all the same')
  await userEvent.keyboard('{Escape}')
  await settle()
  expect(dialog()).toBeNull()
  expect(closed).toEqual([])
  asked[0].refuses(EXISTS)
  await settle(300)
  expect(closed).toEqual(kind === 'new' ? ['tab-2'] : [])
  expect(document.body.textContent).toContain('what the tab shows')
  expect(document.body.textContent).toContain(EXISTS)
})

test.each(['en', 'pt-BR'] as const)('the dialog is whole in the smallest window, with a long refusal: %s', async (locale) => {
  await page.viewport(720, 480)
  await start()
  await ask('move')
  setLocale(locale)
  go.emit.frames('tab-1', [{ type: 'agent_start' }])
  await userEvent.keyboard('one{Enter}')
  await settle()
  asked[0].refuses(`Worktree creation failed: ${'/a/very/long/path/that/goes/on '.repeat(30)}`)
  await settle(300)
  const box = dialog()!.querySelector('.box')!.getBoundingClientRect()
  expect(box.top >= 0 && box.bottom <= 480 && box.left >= 0 && box.right <= 720).toBe(true)
  for (const b of dialog()!.querySelectorAll('button')) {
    const r = b.getBoundingClientRect()
    expect(b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))).toBe(true)
    expect(b.scrollWidth).toBeLessThanOrEqual(b.clientWidth)
  }
})

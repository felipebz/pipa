// "Remove worktree…", over an open tab, in a real browser: when it shows, what
// keeps the worktree, and what each end of the removal leaves.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: never[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  return { overrides, svc, frames: (_tab: string, _frames: unknown[]) => {} }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string) => (command === 'get_state' ? { sessionFile: `/s/${tab}.jsonl` } : null),
    respond: async () => {},
    onFrames: (fn: typeof go.frames) => ((go.frames = fn), () => {}),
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
import { setLocale } from './lib/i18n.svelte'
import { settle, until } from './test-settle'

type Tree = Record<string, unknown>
const none = { first: [], count: 0 }
const state = (tree: Tree = {}, more: Tree = {}) => ({
  tree: { root: '/wt/one', main: '/work/proj', branch: 'feat/one', head: 'abcdef1234', changed: none, hidden: none, ignored: none, detached: false, locked: false, lockReason: '', submodules: false, inner: [], print: 'p1', ...tree },
  tabs: [],
  busy: false,
  conversations: 0,
  ...more,
})
const gone = { state: null, cwd: '/work/proj', warnings: [], error: '', left: '', listed: false }

let app: Record<string, unknown> | null = null
let now: ReturnType<typeof state>
let looks: unknown[][]
let removals: unknown[][]
let removed: () => Promise<unknown>
let repo: Record<string, unknown>

beforeEach(async () => {
  localStorage.clear()
  setLocale('en')
  now = state()
  looks = []
  removals = []
  removed = async () => gone
  repo = { repo: true, root: '/wt/one', prefix: '', files: [], main: '/work/proj' }
  const o = go.overrides
  for (const k of Object.keys(o)) delete o[k]
  o.Info = async () => ({ locale: 'en', ompVersion: '1.2.3', home: '/home/me' })
  o.StartupFolders = async () => []
  o.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  o.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  o.RestoreTabs = async () => ({
    tabs: [
      { cwd: '/wt/one', profile: '', session: '/s/a.jsonl', title: 'The open tab' },
      { cwd: '/wt/one/sub', profile: '', session: '/s/b.jsonl', title: 'Asleep' },
    ],
    active: 0,
    dropped: [],
  })
  o.OpenTab = async (...args: unknown[]) => ({ id: 'tab-1', cwd: args[0], profile: args[2], state: {} })
  o.Messages = async () => [{ role: 'user', content: 'what the tab shows', timestamp: 1 }]
  o.Changes = async () => repo
  o.Worktree = async (...args: unknown[]) => (looks.push(args), now)
  o.RemoveWorktree = async (...args: unknown[]) => (removals.push(args), removed())
  await page.viewport(1100, 700)
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const offer = (...names: string[]) => go.frames('tab-1', [{ type: 'available_commands_update', commands: names.map((name) => ({ name, source: 'builtin' })) }])
async function start(...commands: string[]) {
  app = mount(App, { target: document.body })
  await until(() => expect(document.body.textContent).toContain('what the tab shows'))
  offer(...(commands.length ? commands : ['move']))
  await settle()
}
const more = () => document.querySelector<HTMLButtonElement>('.head .pop > .chip')
const entry = () => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((i) => /^(Remove|Remover) worktree…$/.test(i.textContent!.trim()))
const dialog = () => document.querySelector<HTMLElement>('dialog[open]')
const text = () => dialog()!.textContent!.replace(/\s+/g, ' ')
const button = (name: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent!.trim() === name)
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const said = () => document.querySelector('main')!.textContent!
async function open() {
  await userEvent.click(more()!)
  await settle()
  await userEvent.click(entry()!)
  await settle()
}

test('shows only in a linked worktree of an omp with /move, in a "⋯" of its own if need be', async () => {
  repo = { ...repo, main: undefined }
  await start()
  expect(more()).toBeNull()
  unmount(app!)
  repo = { ...repo, main: '/work/proj' }
  await start('wt')
  await userEvent.click(more()!)
  await settle()
  expect(entry()).toBeUndefined()
  await userEvent.keyboard('{Escape}')
  offer('move')
  await settle()
  await userEvent.click(more()!)
  await settle()
  expect([...document.querySelectorAll('[role=menuitem]')].map((i) => i.textContent!.trim())).toEqual(['Remove worktree…'])
})

test('says what goes and what stays, and the focus is not on the removal', async () => {
  now = state({ ignored: { first: ['.env', 'node_modules/'], count: 9 } }, { conversations: 2 })
  await start()
  await open()
  expect(looks).toEqual([['tab-1', [{ id: 'saved-1', cwd: '/wt/one/sub' }]]])
  expect([...dialog()!.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['/wt/one', 'feat/one', '/work/proj'])
  expect(text()).toContain('The branch and its commits stay.')
  expect(text()).toContain('9 items that git ignores will be deleted too:')
  expect([...dialog()!.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['.env', 'node_modules/', 'and 7 more'])
  expect(text()).toContain('2 other conversations of this worktree')
  expect(document.activeElement).toBe(button('Cancel'))
  // Enter where the focus is does not remove.
  await userEvent.keyboard('{Enter}')
  await settle()
  expect([dialog(), removals]).toEqual([null, []])
})

test('Esc cancels, and the focus goes back to the menu’s button', async () => {
  await start()
  await userEvent.fill(composer(), 'half a thought')
  await open()
  await userEvent.keyboard('{Escape}')
  await settle()
  expect([dialog(), removals, composer().value]).toEqual([null, [], 'half a thought'])
})

describe('what keeps the worktree', () => {
  test.each<[string, Tree, Tree, string[]]>([
    ['changes', { changed: { first: ['a.txt', 'new/'], count: 7 } }, {}, ['7 changes or new files are not committed', 'a.txt', 'new/', 'and 5 more']],
    ['marked files', { hidden: { first: ['conf.yml'], count: 1 } }, {}, ['1 changed file is marked', 'conf.yml']],
    ['a detached HEAD', { detached: true, branch: '' }, {}, ['HEAD is detached', 'git switch -c', 'none, HEAD at abcdef1']],
    ['a lock', { locked: true }, {}, ['The worktree is locked. Unlock it']],
    ['a lock with a reason', { locked: true, lockReason: 'on a disk' }, {}, ['is locked: “on a disk”']],
    ['a tab', {}, { tabs: ['saved-1'] }, ['Another tab is open in this folder: Asleep. Close it.']],
    ['a worktree inside', { inner: ['/wt/one/in'] }, {}, ['Another worktree of the repository is inside', '/wt/one/in']],
    ['submodules', { submodules: true }, {}, ['It has submodules']],
    ['what omp says goes on', {}, { busy: true }, ['Work goes on in this tab: omp is busy']],
  ])('%s: says why, and what to do', async (_name, tree, rest, says) => {
    now = state(tree, rest)
    await start()
    await open()
    expect(text()).toContain('The worktree cannot be removed now')
    for (const s of says) expect(text()).toContain(s)
    expect(button('Remove')!.disabled).toBe(true)
    if (tree.detached) expect(text()).not.toContain('The branch and its commits stay')
    // Seen to outside pipa: looked at again.
    now = state()
    await userEvent.click(button('Check again')!)
    await settle()
    expect([button('Remove')!.disabled, button('Check again')]).toEqual([false, undefined])
    expect(document.activeElement).toBe(button('Cancel'))
  })

  test('a reply that starts and ends under the dialog', async () => {
    await start()
    await open()
    go.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    expect(text()).toContain('Work goes on in this tab: a reply.')
    expect(button('Remove')!.disabled).toBe(true)
    go.frames('tab-1', [{ type: 'agent_end', messages: [] }, { type: 'session_settled' }])
    await settle()
    expect(text()).not.toContain('Work goes on')
  })

  test('a subagent', async () => {
    await start()
    go.frames('tab-1', [{ type: 'subagent_lifecycle', payload: { id: 'S', agent: 'task', index: 0, status: 'started' } }])
    await open()
    expect(text()).toContain('Work goes on in this tab: subagents.')
  })
})

describe('confirmed', () => {
  const confirm = async () => {
    await userEvent.click(button('Remove')!)
    await settle()
  }

  test('the tab goes on in the main folder, with its draft', async () => {
    let done = (_: unknown) => {}
    removed = () => new Promise((r) => (done = r))
    await start()
    await userEvent.fill(composer(), 'half a thought')
    await open()
    await confirm()
    expect(removals).toEqual([['tab-1', 'p1', [{ id: 'saved-1', cwd: '/wt/one/sub' }]]])
    expect([button('Remove')!.disabled, document.activeElement === button('Close')]).toEqual([true, true])
    expect(text()).toContain('Moving the conversation')
    repo = { repo: true, root: '/work/proj', prefix: '', files: [] }
    done(gone)
    await until(() => expect(dialog()).toBeNull())
    expect(dialog()).toBeNull()
    expect(document.querySelector('.head')!.textContent).toContain('/work/proj')
    expect(document.querySelector('.toast')!.textContent).toContain('The worktree /wt/one was removed. The branch feat/one stays.')
    expect([composer().value, document.activeElement === composer(), more()]).toEqual(['half a thought', true, null])
  })

  test('it changed since: nothing is removed, and it shows as it is now', async () => {
    removed = async () => ({ ...gone, cwd: '', state: state({ ignored: { first: ['.env'], count: 1 }, print: 'p2' }) })
    await start()
    await open()
    await confirm()
    expect(text()).toContain('Nothing was removed: the worktree changed')
    expect(text()).toContain('1 item that git ignores will be deleted too:')
    expect(dialog()!.querySelector('li')!.textContent).toBe('.env')
    expect(document.querySelector('.head')!.textContent).toContain('/wt/one')
    expect(document.activeElement).toBe(button('Cancel'))
    // Seen, it may go.
    removed = async () => gone
    await confirm()
    await until(() => expect(dialog()).toBeNull())
    expect([removals.map((r) => r[1]), dialog()]).toEqual([['p1', 'p2'], null])
  })

  test('omp does not take the conversation: nothing is deleted, and the dialog says why', async () => {
    removed = () => Promise.reject('Move failed: taken')
    await start()
    await open()
    await confirm()
    expect(text()).toContain('Nothing was deleted, as omp did not take the conversation to the main folder: Move failed: taken')
    expect(document.querySelector('.head')!.textContent).toContain('/wt/one')
  })

  test.each([
    ['whole', true, 'git did not remove the worktree. It is still at /wt/one.'],
    ['in part', false, 'What is left is at /wt/one, and git no longer lists it'],
  ])('git leaves the folder %s: the conversation says so, in git’s words', async (_name, listed, says) => {
    removed = async () => ({ ...gone, left: '/wt/one', listed, error: 'git worktree: error: failed to delete' })
    await start()
    await open()
    await confirm()
    await until(() => expect(dialog()).toBeNull())
    expect(dialog()).toBeNull()
    expect(document.querySelector('.head')!.textContent).toContain('/work/proj')
    expect(said()).toContain(says)
    expect(said()).toContain('git worktree: error: failed to delete')
  })

  test('what git says goes under omp’s word for the move, which comes later', async () => {
    const message = { role: 'custom', customType: 'session-move', content: '', display: true, details: { fromCwd: '/wt/one', cwd: '/work/proj' }, timestamp: 5 }
    removed = async () => {
      setTimeout(() => go.frames('tab-1', [{ type: 'message_start', message }, { type: 'message_end', message }]), 60)
      return { ...gone, left: '/wt/one', listed: true, error: 'git says no' }
    }
    await start()
    await open()
    await confirm()
    await until(() => expect(said()).toContain('git says no'))
    expect(said().indexOf('git says no')).toBeGreaterThan(said().indexOf('Conversation moved to'))
    expect(said().indexOf('Conversation moved to')).toBeGreaterThan(0)
  })

  test('closed meanwhile, it goes on, and what stopped it is told', async () => {
    let done = (_: unknown) => {}
    removed = () => new Promise((r) => (done = r))
    await start()
    await open()
    await confirm()
    await userEvent.keyboard('{Escape}')
    await settle()
    expect(dialog()).toBeNull()
    done({ ...gone, cwd: '', state: state({ changed: { first: ['a'], count: 1 } }) })
    await settle()
    expect(document.querySelector('.toast')!.textContent).toContain('it changed after the dialog opened')
  })
})

test.each(['en', 'pt-BR'] as const)('fits a small window with all there is to say (%s)', async (locale) => {
  setLocale(locale)
  go.overrides.Info = async () => ({ locale, home: '/home/me' })
  const long = `${'a-long-folder-name/'.repeat(8)}end`
  now = state(
    { root: `/${long}`, main: `/main/${long}`, changed: { first: [long, 'b', 'c', 'd', 'e', 'f'], count: 40 }, ignored: { first: [`${long}/`, 'b', 'c', 'd', 'e', 'f'], count: 90 }, locked: true, lockReason: 'why', inner: [`/${long}/in`], submodules: true },
    { tabs: ['saved-1'], conversations: 3 },
  )
  await start()
  await page.viewport(720, 480)
  await settle()
  await userEvent.click(more()!)
  await settle()
  await userEvent.click(entry()!)
  await settle()
  const box = dialog()!.querySelector('.box')!.getBoundingClientRect()
  expect([box.bottom <= 480, box.right <= 720, box.left >= 0]).toEqual([true, true, true])
  const actions = [...dialog()!.querySelectorAll('.actions button')].map((b) => b.getBoundingClientRect())
  expect(new Set(actions.map((r) => Math.round(r.top))).size).toBe(1)
  expect(Math.max(...actions.map((r) => r.bottom))).toBeLessThanOrEqual(box.bottom)
  const body = dialog()!.querySelector('.body')!
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  // What does not fit is reached with the keyboard.
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}{Shift>}{Tab}{/Shift}')
  expect(document.activeElement).toBe(body)
})

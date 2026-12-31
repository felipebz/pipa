// The sidebar with many open tabs, in a real browser: their list scrolls on its own and
// keeps the active one in sight, while the filter and the footer stay in the window.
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
  /** each tab's session file, as omp's get_state has it */
  const files: Record<string, string> = {}
  return { overrides, svc, files, frames: (_tab: string, _frames: unknown[]) => {} }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string) => (command === 'get_state' && go.files[tab] ? { sessionFile: go.files[tab] } : null),
    respond: async () => {},
    onFrames: (fn: typeof go.frames) => {
      go.frames = fn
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
import { settle, until } from './test-settle'

const SAVED = Array.from({ length: 20 }, (_, i) => ({ file: `/s/old-${i}.jsonl`, cwd: '/work/proj', title: `Old conversation ${i + 1}`, preview: '', modified: '2026-01-01T00:00:00Z', model: '', size: 1, branches: 1 }))

let app: Record<string, unknown> | null = null
beforeEach(() => {
  localStorage.clear()
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  for (const k of Object.keys(go.files)) delete go.files[k]
  let opened = 0
  go.overrides.Info = async () => ({ locale: 'en', ompVersion: '1.2.3' })
  go.overrides.StartupFolders = async () => []
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.OpenTab = async (cwd: string, session: string) => ({ id: `tab-${++opened}`, cwd, profile: '', state: { sessionFile: session } })
  go.overrides.Messages = async () => []
  go.overrides.Sessions = async () => SAVED
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

/** On screen and not under anything else: the point at its middle hits it. */
function onScreen(el: Element | null): boolean {
  if (!el) return false
  const r = el.getBoundingClientRect()
  if (r.height < 1 || r.width < 1 || r.top < 0 || r.bottom > innerHeight + 0.5) return false
  const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
  return !!hit && (hit === el || el.contains(hit))
}

const list = () => document.querySelector<HTMLElement>('.side > .group:not(.scroll)')!
const rows = () => [...list().querySelectorAll<HTMLElement>('.item')]
const activeRow = () => list().querySelector<HTMLElement>('.item.active')!
const filter = () => document.querySelector<HTMLInputElement>('.side input.filter')!
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const height = (el: Element) => el.getBoundingClientRect().height
/** The whole row is inside what the list shows. */
function inList(row: Element): boolean {
  const r = row.getBoundingClientRect()
  const l = list().getBoundingClientRect()
  return r.top >= l.top - 0.5 && r.bottom <= l.bottom + 0.5
}

/** The app with `n` reopened tabs, the `active`th one on show, and the sidebar open. */
async function open(n: number, active: number, w = 965, h = 625, scale = 100) {
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: scale, codeScale: 100 })
  go.overrides.RestoreTabs = async () => ({
    tabs: Array.from({ length: n }, (_, i) => ({ cwd: '/work/proj', profile: '', session: `/s/${i}.jsonl`, title: `Tab ${i + 1}` })),
    active,
    dropped: [],
  })
  await page.viewport(w, h)
  app = mount(App, { target: document.body })
  await settle()
  // A narrow window shows the sidebar over the conversation, on request.
  if (!document.querySelector('.side')) await userEvent.keyboard('{Control>}b{/Control}')
  await settle()
}

describe.each([
  [720, 480],
  [965, 625],
])('at %ix%i', (w, h) => {
  test.each([100, 125])('12 open tabs leave the filter and Settings in the window, at %i percent', async (scale) => {
    await open(12, 11, w, h, scale)
    expect(rows()).toHaveLength(12)
    expect(onScreen(document.querySelector('.side .foot .gear')), 'Settings').toBe(true)
    expect(onScreen(filter()), 'the filter').toBe(true)
    const saved = document.querySelector('.side .scroll')!
    expect(onScreen(saved.querySelector('.item')), 'the first saved conversation').toBe(true)
    expect(height(saved), 'room for a whole row of them').toBeGreaterThanOrEqual(height(saved.querySelector('.item')!))
    expect(height(list())).toBeLessThanOrEqual(height(document.querySelector('.side')!) / 2 + 1)
    expect(list().scrollHeight).toBeGreaterThan(list().clientHeight)
    expect(inList(activeRow()), 'the active tab').toBe(true)
  })
})

// On a change of tab the app puts the focus in the composer; the list must leave it there.
test('a tab reached with Ctrl+1..9 comes into view in the list, the focus in its composer', async () => {
  await open(12, 0)
  expect(inList(rows()[8])).toBe(false)
  for (const [key, i] of [['9', 8], ['1', 0]] as const) {
    await userEvent.keyboard(`{Control>}${key}{/Control}`)
    await settle()
    expect(activeRow()).toBe(rows()[i])
    expect(inList(rows()[i]), `tab ${key}`).toBe(true)
    expect(document.activeElement, `tab ${key}`).toBe(composer())
  }
})

test('a half-hidden tab that is clicked comes wholly into view', async () => {
  await open(12, 0)
  const row = () => rows()[8]
  const r = row().getBoundingClientRect()
  list().scrollTop += r.top + r.height / 2 - list().getBoundingClientRect().bottom
  expect(inList(row())).toBe(false)
  // A DOM click: the test runner's own click scrolls to its target first.
  row().click()
  await settle()
  expect(activeRow()).toBe(row())
  expect(inList(row())).toBe(true)
  expect(document.activeElement).toBe(composer())
})

test('closing another tab brings the active one back into view, the focus staying put', async () => {
  await open(12, 11)
  filter().focus()
  list().scrollTop = 0
  expect(inList(activeRow())).toBe(false)
  rows()[0].querySelector<HTMLButtonElement>('button[aria-label="Close (Ctrl+W)"]')!.click()
  await settle()
  expect(rows()).toHaveLength(11)
  expect(inList(activeRow())).toBe(true)
  expect(document.activeElement).toBe(filter())
})

test.each([100, 125])('the ✕ in the filter clears it and leaves the focus there, at %i percent', async (scale) => {
  await open(1, 0, 720, 480, scale)
  const clear = () => document.querySelector<HTMLButtonElement>('.side .field .clear')
  const saved = () => document.querySelectorAll('.side .scroll .item').length
  const all = saved()
  const before = filter().getBoundingClientRect()
  expect(clear()).toBeNull()
  await userEvent.fill(filter(), 'conversation 12')
  await settle()
  expect(saved()).toBe(1)
  const box = filter().getBoundingClientRect()
  const x = clear()!.getBoundingClientRect()
  expect([box.width, box.height]).toEqual([before.width, before.height])
  expect(x.top >= box.top && x.bottom <= box.bottom && x.right <= box.right, 'inside the field').toBe(true)
  expect(box.right - parseFloat(getComputedStyle(filter()).paddingRight), 'the text ends before it').toBeLessThanOrEqual(x.left)
  await userEvent.click(clear()!)
  await settle()
  expect(filter().value).toBe('')
  expect(saved()).toBe(all)
  expect(clear()).toBeNull()
  expect(document.activeElement).toBe(filter())
})

test('the focus ring of the tabs at the ends of the list is not cut off', async () => {
  await open(12, 0)
  for (const i of [0, 11]) {
    rows()[i].focus({ focusVisible: true } as FocusOptions)
    await settle()
    const style = getComputedStyle(rows()[i])
    expect(style.outlineStyle).toBe('solid')
    const out = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth)
    const r = rows()[i].getBoundingClientRect()
    const l = list().getBoundingClientRect()
    expect(r.top - out).toBeGreaterThanOrEqual(l.top - 0.5)
    expect(r.bottom + out).toBeLessThanOrEqual(l.bottom + 0.5)
  }
})

test.each([
  [965, 625, 100],
  [720, 480, 125],
])('3 open tabs take just their rows, with nothing to scroll, at %ix%i and %i percent', async (w, h, scale) => {
  await open(3, 2, w, h, scale)
  expect(list().scrollHeight).toBe(list().clientHeight)
  expect(height(list())).toBeCloseTo(rows().reduce((sum, row) => sum + height(row), 0), 0)
  expect(rows()[0].getBoundingClientRect().top).toBeCloseTo(list().getBoundingClientRect().top, 0)
})

// A project and its worktrees, for the "Folder" filter and the message search.
describe('the folder’s other checkouts', () => {
  const S = '/agent/sessions'
  const conv = (dir: string, cwd: string, title: string) => ({ file: `${S}/${dir}/${title}.jsonl`, cwd, title, preview: '', modified: '2026-01-01T00:00:00Z', model: '', size: 1, branches: 1, profile: '' })
  let asked: unknown[][]
  let searches: { folder: string; bucket: string; family: string[] | null }[]
  let answers: Record<string, () => Promise<string[] | null>>
  const saved = () => [...document.querySelectorAll('.side .scroll > .item')].map((e) => [e.querySelector('.head-row .ellipsis')!.textContent, e.querySelector('.sub')?.textContent ?? ''])
  const names = () => saved().map((r) => r[0])
  beforeEach(() => {
    asked = []
    searches = []
    answers = { '/w/proj': async () => [`${S}/proj`, `${S}/one`], '/wt/one': async () => [`${S}/proj`, `${S}/one`] }
    const o = go.overrides
    o.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false } })
    let n = 0
    o.OpenTab = (async (cwd: string, session: string) => {
      go.files[`tab-${++n}`] = session
      return { id: `tab-${n}`, cwd, profile: '', state: { sessionFile: session } }
    }) as never
    o.Changes = async () => ({ repo: true, root: '', prefix: '', files: [] })
    o.Sessions = async () => [conv('proj', '/w/proj', 'In the project'), conv('one', '/wt/one', 'In a worktree'), conv('other', '/w/other', 'Elsewhere')]
    o.SessionFamily = (async (...args: string[]) => (asked.push(args), answers[args[1]]?.() ?? null)) as never
    o.SearchSessions = (async (_id: number, _owner: string, _q: string, scope: (typeof searches)[number]) => void searches.push(scope)) as never
    o.RestoreTabs = async () => ({
      tabs: [
        { cwd: '/w/proj', profile: '', session: `${S}/proj/a.jsonl`, title: 'A' },
        { cwd: '/wt/one', profile: '', session: `${S}/one/b.jsonl`, title: 'B' },
      ],
      active: 0,
      dropped: [],
    })
  })
  async function start() {
    await page.viewport(965, 625)
    app = mount(App, { target: document.body })
    // The saved conversations come a moment after the tabs.
    await until(() => expect(document.querySelector('.side .scroll > .item')).not.toBeNull())
  }
  const to = async (n: number) => {
    await userEvent.keyboard(`{Control>}${n}{/Control}`)
    await settle()
  }

  test('they come into the list once omp said them, by the name of their folder, and into the search', async () => {
    let say = (_: string[]) => {}
    answers['/w/proj'] = () => new Promise((r) => (say = r))
    await start()
    expect(asked[0]).toEqual(['', '/w/proj', `${S}/proj`])
    expect(names()).toEqual(['In the project'])
    say([`${S}/proj`, `${S}/one`])
    await settle()
    expect(saved()).toEqual([
      ['In the project', ''],
      ['In a worktree', 'one'],
    ])
    await userEvent.type(filter(), 'project')
    await until(() => expect(searches.at(-1)).toMatchObject({ folder: '/w/proj' }))
    expect(searches.at(-1)).toMatchObject({ folder: '/w/proj', bucket: `${S}/proj`, family: [`${S}/one`] })
    await userEvent.clear(filter())
    await to(2)
    expect(saved()).toEqual([
      ['In the project', 'proj'],
      ['In a worktree', ''],
    ])
  })

  test('an answer that comes after the tab changed is of the other folder; back there it shows at once', async () => {
    let say = (_: string[]) => {}
    answers['/w/proj'] = () => new Promise((r) => (say = r))
    answers['/wt/one'] = async () => null
    await start()
    await to(2)
    say([`${S}/proj`, `${S}/other`])
    await settle()
    await until(() => expect(names()).toEqual(['In a worktree']))
    await userEvent.keyboard('{Control>}1{/Control}')
    await settle()
    expect(names()).toEqual(['In the project', 'Elsewhere'])
  })

  test('each folder is asked about as it comes to show, the list of conversations unchanged', async () => {
    await start()
    const before = asked.length
    await to(2)
    expect(asked.slice(before).map((a) => a[1])).toContain('/wt/one')
    const message = { role: 'custom', customType: 'session-move', content: '', display: true, details: { fromCwd: '/wt/one', cwd: '/wt/two' }, timestamp: 5 }
    go.files['tab-2'] = `${S}/two/b.jsonl`
    go.frames('tab-2', [{ type: 'session_info_update' }, { type: 'message_start', message }, { type: 'message_end', message }])
    await settle()
    expect(asked.at(-1)).toEqual(['', '/wt/two', `${S}/two`])
  })

  test.each([
    ['cannot tell', async () => null],
    ['fails', async () => Promise.reject('no omp')],
  ])('an omp that %s leaves the filter as it was, and says nothing', async (_name, answer) => {
    answers['/w/proj'] = answer
    await start()
    expect(asked.length).toBeGreaterThan(0)
    expect(names()).toEqual(['In the project'])
    expect(document.querySelector('.toast, .list-error')).toBeNull()
  })

  test('out of git, and with every project listed, omp is not asked', async () => {
    go.overrides.Changes = async () => ({ repo: false, root: '', prefix: '', files: [] })
    await start()
    expect([asked, names()]).toEqual([[], ['In the project']])
    unmount(app!)
    go.overrides.Changes = async () => ({ repo: true, root: '', prefix: '', files: [] })
    localStorage.setItem('pipa.scope', 'all')
    await start()
    expect(asked).toEqual([])
  })
})

// What a saved conversation's row says, and what it leaves for its tooltip.
describe('a saved conversation’s row', () => {
  const LONG = 'Review the login flow with more than one provider and a very long title'
  const conv = (title: string, cwd: string, more = {}) => ({ file: `/s/${title}.jsonl`, cwd, title, preview: '', modified: new Date(Date.now() - 4 * 3600e3).toISOString(), model: 'anthropic/claude-opus-5-6', size: 2048, branches: 1, profile: '', ...more })
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>('.side .scroll > .item')].find((e) => e.textContent!.includes(title))!
  const parts = (r: HTMLElement) => ['.head-row .ellipsis', '.when', '.sub'].map((q) => r.querySelector(q)?.textContent?.trim())
  async function start(scope: 'folder' | 'all') {
    localStorage.setItem('pipa.scope', scope)
    go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: '/s/open.jsonl', title: 'Open' }], active: 0, dropped: [] })
    go.overrides.Sessions = async () => [conv(LONG, '/work/proj'), conv('Elsewhere', '/work/api', { branches: 3, profile: 'work' })]
    go.overrides.Profiles = async () => [{ name: '' }, { name: 'work' }]
    await page.viewport(965, 625)
    app = mount(App, { target: document.body })
    // The saved conversations come a moment after the tabs.
    await until(() => expect(document.querySelector('.side .scroll > .item')).not.toBeNull())
  }

  test('one line in its own folder; with the folder’s name under it elsewhere, the rest in the tooltip', async () => {
    await start('folder')
    expect(parts(row(LONG))).toEqual([LONG, '4 h', undefined])
    await userEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'All')!)
    await settle()
    expect(parts(row(LONG))).toEqual([LONG, '4 h', 'proj'])
    expect(parts(row('Elsewhere'))).toEqual(['Elsewhere', '4 h', 'api'])
    expect(row('Elsewhere').title.split('\n')).toEqual(['/work/api', 'anthropic/claude-opus-5-6', '3 variants', '2.0 KB'])
    expect(row(LONG).title).not.toContain('variant')
    // All of it is the row's name, the time too.
    await expect.element(page.getByRole('button', { name: /Elsewhere.*work.*4 h.*api/ })).toBeInTheDocument()
  })

  test('the title gives way, never the time, which goes for the buttons, the question and the new name', async () => {
    await start('all')
    const r = row(LONG)
    const [title, when] = [r.querySelector<HTMLElement>('.head-row .ellipsis')!, r.querySelector<HTMLElement>('.when')!]
    expect(title.scrollWidth).toBeGreaterThan(title.clientWidth)
    expect(when.scrollWidth).toBeLessThanOrEqual(when.clientWidth)
    expect(when.getBoundingClientRect().right).toBeLessThanOrEqual(r.getBoundingClientRect().right)
    r.focus()
    await userEvent.keyboard('{ArrowDown}')
    await settle()
    expect(getComputedStyle(when).opacity).toBe('0')
    await userEvent.keyboard('{F2}')
    await settle()
    expect(r.querySelector('.when')).toBeNull()
    await userEvent.keyboard('{Escape}')
    r.focus()
    await userEvent.keyboard('{Delete}')
    await settle()
    expect(r.querySelector('.when')).toBeNull()
    expect(r.querySelector('.ask')).not.toBeNull()
  })
})

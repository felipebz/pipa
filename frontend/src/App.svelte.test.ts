// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The Go service: each test says what RestoreTabs and StartupFolders give;
// OpenTab starts a tab; anything else answers nothing. emit sends the events
// the UI listens to.
const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, {
    get: (o, k: string) => (o[k] ??= async () => null),
  })
  /** each started tab's get_state */
  const states: Record<string, unknown> = {}
  /** the commands sent to omp, and the replies to some */
  const sent: string[] = []
  const replies: Record<string, unknown> = {}
  const emit = { frames: (_tab: string, _frames: unknown[]) => {}, update: (_status: unknown) => {}, close: () => {}, dropped: (_files: unknown[]) => {}, loginOutput: (_run: number, _text: string) => {}, loginExit: (_run: number, _code: number) => {}, launched: () => {}, schedules: (_list: unknown[]) => {}, slept: (_tab: string) => {}, woke: (_tab: string, _state: unknown, _changed: boolean, _fresh: boolean, _planLost: string) => {} }
  /** whoever listens to the message search's results */
  const searchers = new Set<(batch: unknown) => void>()
  /** the messages sent, each with its tab, and who answers them */
  const prompts: { tab: string; message: string }[] = []
  const onPrompt = null as ((tab: string, message: string) => void) | null
  return { overrides, svc, states, sent, replies, emit, searchers, prompts, onPrompt }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string, params?: unknown) => {
      go.sent.push(params ? `${command} ${JSON.stringify(params)}` : command)
      if (command === 'prompt') {
        const { message } = params as { message: string }
        go.prompts.push({ tab, message })
        go.onPrompt?.(tab, message)
      }
      return command === 'get_state' ? go.states[tab] : (go.replies[command] ?? null)
    },
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onClosed: off,
    onLoginOutput: (fn: (run: number, text: string) => void) => {
      go.emit.loginOutput = fn
      return () => {}
    },
    onLoginExit: (fn: (run: number, code: number) => void) => {
      go.emit.loginExit = fn
      return () => {}
    },
    onSlept: (fn: typeof go.emit.slept) => ((go.emit.slept = fn), () => {}),
    onWoke: (fn: typeof go.emit.woke) => ((go.emit.woke = fn), () => {}),
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: (fn: () => void) => {
      go.emit.close = fn
      return () => {}
    },
    onActivateTab: off,
    onLaunched: (fn: () => void) => {
      go.emit.launched = fn
      return () => {}
    },
    onSessionsChanged: off,
    onSearch: (fn: (batch: unknown) => void) => {
      go.searchers.add(fn)
      return () => go.searchers.delete(fn)
    },
    onFocusChanged: off,
    onSSHQuestion: off,
    onHostSessions: off,
    onGateway: off,
    onSchedules: (fn: typeof go.emit.schedules) => ((go.emit.schedules = fn), () => {}),
    onFilesDropped: (fn: (files: unknown[]) => void) => {
      go.emit.dropped = fn
      return () => {}
    },
    onOmpUpdate: (fn: (status: unknown) => void) => {
      go.emit.update = fn
      return () => {}
    },
    errorText: String,
  }
})
vi.mock('./lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : `${key} ${n}`),
  has: () => false,
  i18n: { locale: 'en' },
  LOCALES: [{ id: 'en', name: 'English' }],
  setLocale: () => {},
  useSystemLocale: () => {},
}))
// Images decode without a canvas: what is pasted is attached as it is.
vi.mock('./lib/images', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  prepareImage: async (f: File) => ({ ok: true, attachment: { mimeType: 'image/png', data: 'AAAA', name: f.name } }),
}))

import * as tan from './lib/__fixtures__/tan'
import App from './App.svelte'
import { ompUpdates } from './lib/ompUpdate.svelte'
import { sessionMenu } from './lib/sessionMenu.svelte'
import { frames } from './lib/__fixtures__/recordings'

const IDLE_UPDATES = { disabled: false, running: '', target: '', last: null }

let app: Record<string, unknown> | null = null
let started: string[][] = []

beforeEach(() => {
  started = []
  go.sent.length = 0
  go.prompts.length = 0
  go.onPrompt = null
  for (const k of Object.keys(go.replies)) delete go.replies[k]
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
  go.overrides.StartOmpUpdates = async () => IDLE_UPDATES
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
})

afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  ompUpdates.dismiss()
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

describe('a tab that sleeps', () => {
  const items = () => [...document.querySelectorAll<HTMLElement>('.side .tabs .item')]
  const mark = (i: number) => items()[i].querySelector('.asleep')?.getAttribute('aria-label')
  let woken: string[] = []
  beforeEach(async () => {
    woken = []
    go.overrides.RestoreTabs = async () => SAVED
    go.overrides.StartupFolders = async () => []
    go.overrides.WakeTab = async (id: string) => void woken.push(id)
    app = mount(App, { target: document.body })
    await settle()
    // Alpha starts too, and shows: Gamma, tab-1, is the one at rest.
    items()[0].click()
    await settle()
    go.emit.slept('tab-1')
    await settle()
  })

  test('has a mark with a name, and wakes as it shows; the others do not', async () => {
    // The second one, reopened and not shown yet, has no omp either.
    expect([mark(0), mark(1), mark(2)]).toEqual([undefined, 'sidebar.asleep', 'sidebar.asleep'])
    expect(items()[2].textContent).not.toContain('sidebar.asleep')
    expect(woken).toEqual([])
    items()[2].click()
    await settle()
    expect(woken).toEqual(['tab-1'])
    expect(mark(2)).toBeUndefined()
    // The conversation shows and can be written in.
    expect(document.querySelector('.user')?.textContent).toContain('hello')
    expect(document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')?.disabled).toBe(false)
    go.emit.woke('tab-1', go.states['tab-1'], false, false, '')
    await settle()
    expect(document.body.textContent).not.toContain('tab.restarted')
    expect(woken).toHaveLength(1)
  })

  test('is renamed, saved and closed without its omp', async () => {
    const renamed: unknown[] = []
    go.overrides.RenameSession = async (file: string, title: string) => (renamed.push([file, title]), title)
    const closed: string[] = []
    go.overrides.CloseTab = async (id: string) => void closed.push(id)
    go.sent.length = 0
    items()[2].querySelector<HTMLElement>('.x')!.click()
    await settle()
    const field = items()[2].querySelector<HTMLInputElement>('input.rename')!
    field.value = 'Renamed'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(renamed).toEqual([['/s/c.jsonl', 'Renamed']])
    expect(sidebarTabs()[2]).toBe('Renamed')
    items()[2].querySelectorAll<HTMLElement>('.x')[1].click()
    await settle()
    expect(closed).toEqual(['tab-1'])
    expect(woken).toEqual([])
    expect(go.sent).toEqual([])
  })
})

describe('the mark of a reopened tab', () => {
  const items = () => [...document.querySelectorAll<HTMLElement>('.side .tabs .item')]
  const marks = () => items().map((i) => i.querySelector('.asleep')?.getAttribute('aria-label') ?? null)
  const at = (host: string) => ({ tabs: [SAVED.tabs[0], { host, cwd: '/b', profile: '', session: '/s/b.jsonl', title: 'Beta' }], active: 0, dropped: [] })

  test('not used yet it is as one asleep; the mark goes as its omp starts', async () => {
    go.overrides.RestoreTabs = async () => at('')
    app = mount(App, { target: document.body })
    await settle()
    expect(marks()).toEqual([null, 'sidebar.asleep'])
    expect(items()[1].querySelector('.asleep')?.getAttribute('title')).toBe('sidebar.asleep')

    const start = go.overrides.OpenTab
    let proceed = () => {}
    go.overrides.OpenTab = async (...args) => {
      await new Promise<void>((r) => (proceed = r))
      return start(...args)
    }
    items()[1].click()
    await settle()
    expect(marks()).toEqual([null, null])
    proceed()
    await settle()
    expect(marks()).toEqual([null, null])
    expect(started).toHaveLength(2)
  })

  test('one that failed to start has none, on show or not', async () => {
    go.overrides.RestoreTabs = async () => at('')
    app = mount(App, { target: document.body })
    await settle()
    go.overrides.OpenTab = async () => Promise.reject(new Error('no'))
    items()[1].click()
    await settle()
    expect(marks()).toEqual([null, null])
    items()[0].click()
    await settle()
    expect(marks()).toEqual([null, null])
  })

  test('on another machine it says it is not connected, on show too, until the user connects', async () => {
    go.overrides.RestoreTabs = async () => at('box')
    app = mount(App, { target: document.body })
    await settle()
    expect(marks()).toEqual([null, 'sidebar.notConnected'])
    items()[1].click()
    await settle()
    expect(marks()).toEqual([null, 'sidebar.notConnected'])
    expect(started).toHaveLength(1)

    let fail = (_: Error) => {}
    go.overrides.OpenTab = () => new Promise((_, no) => (fail = no))
    button(document, 'host.connect')!.click()
    await settle()
    expect(marks()).toEqual([null, null])
    fail(new Error('host(connect): refused'))
    await settle()
    expect(marks()).toEqual([null, null])
  })
})

describe('starting over in the tab', () => {
  const FIRST = '/s/a.jsonl'
  const dividers = () => (document.body.textContent ?? '').split('plan.mark.off').length - 1
  const shown = () => document.querySelector('.user')?.textContent?.includes('hello') ?? false
  const frame = () => go.emit.frames('tab-1', [{ type: 'session_info_update' }])
  /** what omp's get_state answers now, and the answers held back */
  let now: Record<string, unknown>
  let held: (() => void)[] | null

  /** A tab with a conversation; reply is what new_session gives, once omp did what it says. */
  async function show(plan: boolean, reply: () => unknown) {
    held = null
    go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/a', profile: '', session: FIRST, title: 'Alpha' }], active: 0, dropped: [] })
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    now = { sessionFile: FIRST, planModeEnabled: plan }
    Object.defineProperty(go.states, 'tab-1', {
      configurable: true,
      get: () => {
        const answer = now
        return held ? new Promise((r) => held!.push(() => r(answer))) : answer
      },
    })
    Object.defineProperty(go.replies, 'new_session', { configurable: true, enumerable: true, get: reply })
    frame()
    await settle()
    expect(shown()).toBe(true)
    expect(dividers()).toBe(0)
  }
  async function startOver(how: string) {
    if (how === 'button') [...document.querySelectorAll<HTMLButtonElement>('.head button')].find((b) => b.textContent?.trim() === 'app.newSession')!.click()
    else {
      const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
      ta.value = '/new'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      await settle()
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await settle()
      if (ta.value) ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    }
    await settle()
  }
  const left = () => {
    now = { sessionFile: '/s/new.jsonl', planModeEnabled: false }
  }
  afterEach(() => delete go.states['tab-1'])

  for (const how of ['button', '/new'])
    for (const plan of [true, false]) {
      const name = `${how}, plan mode ${plan ? 'on' : 'off'}`
      test(`${name}: the state read before the new conversation shows`, async () => {
        await show(plan, () => {
          left()
          frame()
          return new Promise((r) => setTimeout(() => r({ cancelled: false }), 20))
        })
        await startOver(how)
        await new Promise((r) => setTimeout(r, 30))
        await settle()
        expect([shown(), dividers()]).toEqual([false, plan ? 1 : 0])
        expect(go.prompts.filter((p) => p.message === '/new')).toEqual([])
        frame()
        await settle()
        expect(dividers()).toBe(plan ? 1 : 0)
      })

      test(`${name}: the state read after, an older answer last`, async () => {
        await show(plan, () => {
          left()
          return { cancelled: false }
        })
        held = []
        frame()
        await settle()
        await startOver(how)
        expect([shown(), dividers()]).toEqual([false, 0])
        const answers = held
        held = null
        for (const answer of answers.reverse()) {
          answer()
          await settle()
        }
        expect([shown(), dividers()]).toEqual([false, plan ? 1 : 0])
      })
    }

  test.each(['button', '/new'])('%s, cancelled by an extension: the conversation goes on as it is', async (how) => {
    await show(true, () => {
      frame()
      return { cancelled: true }
    })
    await startOver(how)
    expect([shown(), dividers()]).toEqual([true, 0])
    expect(go.sent.filter((c) => c === 'new_session')).toHaveLength(1)
  })
})

test('a conversation whose plan mode did not come back says so, woken or opened', async () => {
  const open = go.overrides.OpenTab
  go.overrides.OpenTab = async (...args: unknown[]) => ({ ...((await open(...args)) as object), planLost: 'Plan mode is disabled.' })
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.Sessions = async () => [{ file: '/s/past.jsonl', cwd: '/c', title: 'Past one', modified: '2026-01-01T00:00:00Z', profile: '' }]
  app = mount(App, { target: document.body })
  await settle()
  const said = () => [...document.querySelectorAll('.note.error')].map((e) => e.textContent).join()
  expect(said()).toContain('plan.lost')
  expect(said()).toContain('Plan mode is disabled.')
  const past = [...document.querySelectorAll('.side .item')].find((e) => e.textContent?.includes('Past one')) as HTMLElement
  past.click()
  await settle()
  expect(started.at(-1)?.[1]).toBe('/s/past.jsonl')
  expect(said()).toContain('plan.lost')
})

test('pipa launched again opens its folders after the tabs of the last run, and none with no folder', async () => {
  let folders: string[] = []
  let back = (_: unknown) => {}
  go.overrides.RestoreTabs = () => new Promise((resolve) => (back = resolve))
  go.overrides.StartupFolders = async () => folders.splice(0)
  go.overrides.FolderProfile = async (dir: string) => (dir === '/y' ? 'work' : '')
  app = mount(App, { target: document.body })
  await settle()
  // Launched again while the last run's tabs are still coming back.
  folders = ['/x']
  go.emit.launched()
  await settle()
  expect(started).toEqual([])
  back(SAVED)
  await settle()
  expect(started).toEqual([['/x', '', '', '']])
  expect(sidebarTabs().slice(0, 3)).toEqual(['Alpha', 'tab.newConversation', 'Gamma'])
  folders = ['/y', '/z']
  go.emit.launched()
  await settle()
  expect(started.slice(1)).toEqual([
    ['/y', '', 'work', ''],
    ['/z', '', '', ''],
  ])
  go.emit.launched()
  await settle()
  expect(started).toHaveLength(3)
})

const NO_MODEL = new Error('omp failed to start: exit status 1\nNo default model selected. Use /login, set an API key environment variable, or select a local model with /model or --model.')
const button = (root: Element | Document, text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined

test('a reopened tab whose omp has no model says so, logs in in the login dialog, and starts again once that ended well', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/w', profile: 'work', title: 'W' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  const open = go.overrides.OpenTab
  let broken = true
  go.overrides.OpenTab = async (...args: unknown[]) => {
    if (broken) throw NO_MODEL
    return open(...args)
  }
  go.overrides.StartLogin = vi.fn(async () => 7)
  app = mount(App, { target: document.body })
  await settle()
  // omp's words, whole, and the way out beside them.
  const note = document.querySelector('.closed.wake')!
  expect(note.textContent).toContain('No default model selected. Use /login, set an API key environment variable')
  button(note, 'noModel.login')!.click()
  await settle()
  expect(go.overrides.StartLogin).toHaveBeenCalledWith('work')

  go.emit.loginOutput(7, 'Select a provider:\n  1) Fake AI https://example.test/login\nNumber: ')
  await settle()
  const dialog = document.querySelector('dialog')!
  expect(dialog.textContent).toContain('1) Fake AI')
  expect(dialog.querySelector('a')?.getAttribute('href')).toBe('https://example.test/login')

  // It ended badly: the dialog stays with what omp printed, and a retry.
  go.emit.loginExit(7, 1)
  await settle()
  expect(document.querySelector('dialog')).not.toBeNull()
  expect(button(document.querySelector('dialog')!, 'login.retry')).toBeDefined()
  expect(started).toEqual([])

  go.overrides.StartLogin = vi.fn(async () => 8)
  button(document.querySelector('dialog')!, 'login.retry')!.click()
  await settle()
  expect(go.overrides.StartLogin).toHaveBeenCalledWith('work')
  broken = false
  go.emit.loginExit(8, 0)
  await settle()
  expect(document.querySelector('dialog')).toBeNull()
  // The tab that failed starts again, with its profile.
  expect(started).toEqual([['/w', '', 'work', '']])
})

test('an open with no model to start omp with offers the login in the welcome, and opens again once it ended well', async () => {
  go.overrides.RestoreTabs = async () => null
  go.overrides.StartupFolders = async () => ['/cli']
  go.overrides.FolderProfile = async () => ''
  const open = go.overrides.OpenTab
  let broken = true
  go.overrides.OpenTab = async (...args: unknown[]) => {
    if (broken) throw NO_MODEL
    return open(...args)
  }
  go.overrides.StartLogin = vi.fn(async () => 20)
  app = mount(App, { target: document.body })
  await settle()
  expect(document.querySelector('.welcome .err')?.textContent).toContain('No default model selected')
  button(document.querySelector('.welcome')!, 'noModel.login')!.click()
  await settle()
  expect(go.overrides.StartLogin).toHaveBeenCalledWith('')
  broken = false
  go.emit.loginExit(20, 0)
  await settle()
  expect(started).toEqual([['/cli', '', '', '']])
  expect(document.querySelector('.welcome')).toBeNull()
})

test('Space on a conversation of the sidebar, as Enter, opens it; a key in a control inside it does not', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const item = document.querySelectorAll('.side .item')[1] as HTMLElement
  const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
  item.dispatchEvent(space)
  await settle()
  expect(space.defaultPrevented).toBe(true)
  expect(started.at(-1)).toEqual(['/b', '', 'work', ''])
  const inner = document.createElement('input')
  document.querySelectorAll('.side .item')[2].append(inner)
  const typed = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
  inner.dispatchEvent(typed)
  await settle()
  expect(typed.defaultPrevented).toBe(false)
  expect(started).toHaveLength(2)
})

test('a right click on a conversation of the sidebar offers the export of its file; on one open in a tab, too', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  go.overrides.ExportSession = vi.fn(async () => '')
  app = mount(App, { target: document.body })
  await settle()
  const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 50 })
  // The first tab was saved with its session and has not started.
  ;(document.querySelectorAll('.side .item')[0] as HTMLElement).dispatchEvent(click)
  await settle()
  expect(click.defaultPrevented).toBe(true)
  ;(document.querySelector('[role="menuitem"]') as HTMLButtonElement).click()
  await settle()
  expect(go.overrides.ExportSession).toHaveBeenCalledWith('/s/a.jsonl')
  sessionMenu.hide()
  // A field inside the row (the rename's) keeps the system's menu for copy and paste.
  const row = document.querySelectorAll('.side .item')[0] as HTMLElement
  const field = document.createElement('input')
  row.append(field)
  const inField = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  field.dispatchEvent(inField)
  await settle()
  expect(inField.defaultPrevented).toBe(false)
  expect(document.querySelector('[role="menu"]')).toBeNull()
  // The second has no session yet: nothing to export, the system's menu stays.
  const none = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  ;(document.querySelectorAll('.side .item')[1] as HTMLElement).dispatchEvent(none)
  await settle()
  expect(none.defaultPrevented).toBe(false)
  expect(document.querySelector('[role="menu"]')).toBeNull()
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

test('saved tabs that could not be read are said, and not written over by the start: only by a later change', async () => {
  const saves: { tabs: { cwd: string }[] }[] = []
  go.overrides.SaveTabs = async (t: { tabs: { cwd: string }[] }) => void saves.push(t)
  go.overrides.RestoreTabs = async () => {
    throw new Error('tabs.json: unexpected end of JSON input')
  }
  go.overrides.StartupFolders = async () => ['/cli']
  go.overrides.FolderProfile = async () => ''
  app = mount(App, { target: document.body })
  await settle()
  await new Promise((r) => setTimeout(r, 700))
  expect(started).toEqual([['/cli', '', '', '']])
  expect(saves).toEqual([])
  expect(document.querySelector('.toast.warning')?.textContent).toContain('restore.unreadable')
  expect(document.querySelector('.toast.warning')?.textContent).toContain('unexpected end of JSON input')

  // A tab opened afterwards: from now on the tabs are saved again.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
  await settle()
  await new Promise((r) => setTimeout(r, 700))
  expect(saves.at(-1)?.tabs.map((t) => t.cwd)).toEqual(['/cli', '/cli'])
})

test('with no tab open, saved tabs that could not be read are said on the start screen and nothing is saved', async () => {
  const saves: unknown[] = []
  go.overrides.SaveTabs = async (t: unknown) => void saves.push(t)
  go.overrides.RestoreTabs = async () => {
    throw new Error('permission denied')
  }
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  await new Promise((r) => setTimeout(r, 700))
  expect(saves).toEqual([])
  expect(document.body.textContent).toContain('restore.unreadable')
})

test('a tab asked for while another opens is not lost: it opens once that one is done', async () => {
  let release!: () => void
  let calls = 0
  const open = go.overrides.OpenTab
  go.overrides.OpenTab = async (...args: string[]) => {
    // The second open (the first Ctrl+T) hangs until released.
    if (++calls === 2) await new Promise<void>((r) => (release = r))
    return open(...args)
  }
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  go.overrides.StartupFolders = async () => ['/cli']
  go.overrides.FolderProfile = async () => ''
  app = mount(App, { target: document.body })
  await settle()
  const ctrlT = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
  ctrlT()
  await settle()
  expect(document.querySelector('.opening')).not.toBeNull()

  // Another Ctrl+T while that one is opening: it waits instead of being dropped.
  ctrlT()
  await settle()
  expect(started).toHaveLength(1)

  release()
  await settle()
  expect(started.map(([cwd]) => cwd)).toEqual(['/cli', '/cli', '/cli'])
  expect(sidebarTabs()).toHaveLength(3)
  expect(document.querySelector('.opening')).toBeNull()
})

test('the settings open from the gear and Ctrl+, and close with Esc or a click outside', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const dialog = () => document.querySelector('dialog[aria-labelledby="settings-title"]')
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
  dialog()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  ;(dialog() as HTMLElement).click()
  await settle()
  expect(dialog()).toBeNull()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true }))
  await settle()
  expect(dialog()).not.toBeNull()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
  await settle()
  expect(dialog()).toBeNull()
})

const ONE = { tabs: [{ cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha' }], active: 0, dropped: [] }
const press = (key: string, init: KeyboardEventInit = {}) =>
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
const chip = (hint: string) => document.querySelector(`[title="${hint}"]`) as HTMLButtonElement
const thinkingMenu = () => document.querySelector('.menu[role="listbox"]')

test('Alt+M opens the active tab\'s model picker, closes it again, and waits while a modal is open', async () => {
  go.overrides.RestoreTabs = async () => ONE
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const picker = () => document.querySelector('.picker')
  press('m', { altKey: true })
  await settle()
  expect(picker()).not.toBeNull()
  press('m', { altKey: true })
  await settle()
  expect(picker()).toBeNull()
  // Not with Ctrl or Shift as well, and not under a modal.
  press('m', { altKey: true, ctrlKey: true })
  press('M', { altKey: true, shiftKey: true })
  await settle()
  expect(picker()).toBeNull()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
  await settle()
  press('m', { altKey: true })
  await settle()
  expect(picker()).toBeNull()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
  await settle()
  press('m', { altKey: true })
  await settle()
  expect(picker()).not.toBeNull()
})

test('Esc closes the top layer only, reaches neither the one below nor the composer, and gives the focus back', async () => {
  go.replies.get_available_thinking_levels = { levels: ['low', 'high'] }
  go.overrides.RestoreTabs = async () => ONE
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const ta = document.querySelector('textarea')!
  ta.value = 'a draft'
  ta.dispatchEvent(new Event('input', { bubbles: true }))
  const model = chip('composer.modelHint')
  const think = chip('composer.thinkingHint')

  model.focus()
  model.click()
  await settle()
  think.focus()
  think.click()
  await settle()
  expect(document.querySelector('.picker')).not.toBeNull()
  expect(document.activeElement).toBe(thinkingMenu())

  press('Escape')
  await settle()
  expect(thinkingMenu()).toBeNull()
  expect(document.querySelector('.picker')).not.toBeNull()
  expect(document.activeElement).toBe(think)
  press('Escape')
  await settle()
  expect(document.querySelector('.picker')).toBeNull()
  // Neither Esc cleared the draft or stopped anything.
  expect(ta.value).toBe('a draft')
  expect(go.sent.filter((c) => c.startsWith('abort'))).toEqual([])

  model.focus()
  model.click()
  await settle()
  expect(document.activeElement).toBe(document.querySelector('.picker input'))
  press('Escape')
  await settle()
  expect(document.activeElement).toBe(model)
})

test('the reasoning menu answers the arrows and Enter', async () => {
  go.replies.get_available_thinking_levels = { levels: ['low', 'high'] }
  go.overrides.RestoreTabs = async () => ONE
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  chip('composer.thinkingHint').click()
  await settle()
  expect(document.querySelector('.menu .item.sel')?.textContent).toBe('auto')
  press('ArrowDown')
  press('ArrowDown')
  press('ArrowUp')
  await settle()
  expect(document.querySelector('.menu .item.sel')?.textContent).toBe('low')
  press('Enter')
  await settle()
  expect(thinkingMenu()).toBeNull()
  expect(go.sent).toContain('set_thinking_level {"level":"low"}')
})

test('the settings keep Tab and Shift+Tab inside, hold the shortcuts, and the × gives the focus back', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const gear = document.querySelector('.side .gear') as HTMLButtonElement
  gear.focus()
  gear.click()
  await settle()
  const dlg = document.querySelector('dialog[aria-labelledby="settings-title"]') as HTMLDialogElement
  expect(dlg.open).toBe(true)
  const controls = [...dlg.querySelectorAll<HTMLElement>('button, input, select, textarea')].filter((el) => !el.hasAttribute('disabled'))

  // Right after opening, Shift+Tab goes to the last control inside, not to the page behind.
  press('Tab', { shiftKey: true })
  expect(document.activeElement).toBe(controls.at(-1))
  press('Tab')
  expect(document.activeElement).toBe(controls[0])
  press('Tab', { shiftKey: true })
  expect(document.activeElement).toBe(controls.at(-1))
  expect(dlg.contains(document.activeElement)).toBe(true)

  press('w', { ctrlKey: true })
  press('b', { ctrlKey: true })
  await settle()
  expect(document.querySelectorAll('.side .item').length).toBeGreaterThanOrEqual(3)

  ;(dlg.querySelector('.x') as HTMLElement).click()
  await settle()
  expect(document.querySelector('dialog[aria-labelledby="settings-title"]')).toBeNull()
  expect(document.activeElement).toBe(gear)
})

describe('a tab keeps where you were', () => {
  const TWO = {
    tabs: [
      { cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha' },
      { cwd: '/b', profile: '', session: '/s/b.jsonl', title: 'Beta' },
    ],
    active: 0,
    dropped: [],
  }
  const ctrl = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, cancelable: true }))
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  test('the Ctrl+F bar comes back on the same match', async () => {
    go.overrides.Messages = async () => [
      { role: 'user', content: 'write the summary', timestamp: 1 },
      { role: 'user', content: 'and a shorter summary', timestamp: 2 },
    ]
    go.overrides.RestoreTabs = async () => TWO
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    ;(document.querySelector('.scroller') as HTMLElement).focus()
    ctrl('f')
    await settle()
    const input = () => document.querySelector<HTMLInputElement>('.search input')
    input()!.value = 'summary'
    input()!.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(350)
    await settle()
    input()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    const count = () => document.querySelector('.search .count')?.textContent?.trim()
    expect(count()).toBe('search.count {"i":2,"n":2}')

    ctrl('2')
    await settle()
    expect(input()).toBeNull()
    ctrl('1')
    await settle()
    await wait(350)
    await settle()
    expect(input()?.value).toBe('summary')
    expect(count()).toBe('search.count {"i":2,"n":2}')
  })

  /** Opens the Ctrl+F bar on query, and steps to match i. */
  async function searchAt(query: string, i: number) {
    ;(document.querySelector('.scroller') as HTMLElement).focus()
    ctrl('f')
    await settle()
    const input = document.querySelector<HTMLInputElement>('.search input')!
    input.value = query
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(350)
    await settle()
    for (let n = 0; n < 8 && !count()?.includes(`"i":${i},`); n++) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await settle()
    }
    expect(count()).toBe(`search.count {"i":${i},"n":4}`)
    return input
  }
  const count = () => document.querySelector('.search .count')?.textContent?.trim()
  const FOUR = async () => [1, 2, 3, 4].map((n) => ({ role: 'user', content: `summary ${n}`, timestamp: n }))
  /** Enter where the focus is, as the keyboard sends it. */
  const enter = () => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

  test('the bar had the focus: back on the tab it has it again, and Enter goes on to the next match', async () => {
    go.overrides.Messages = FOUR
    go.overrides.RestoreTabs = async () => TWO
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    const input = await searchAt('summary', 2)
    input.focus()
    ctrl('2')
    await settle()
    ctrl('1')
    await settle()
    await wait(350)
    await settle()
    expect(document.activeElement).toBe(document.querySelector('.search input'))
    enter()
    await settle()
    expect(count()).toBe('search.count {"i":3,"n":4}')
  })

  test('the composer had the focus: back on the tab it keeps it, and Enter leaves the bar alone', async () => {
    go.overrides.Messages = FOUR
    go.overrides.RestoreTabs = async () => TWO
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await searchAt('summary', 2)
    document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!.focus()
    ctrl('2')
    await settle()
    ctrl('1')
    await settle()
    await wait(350)
    await settle()
    expect(document.activeElement).toBe(document.querySelector('textarea[data-composer]'))
    enter()
    await settle()
    expect(count()).toBe('search.count {"i":2,"n":4}')
  })

  test('the sidebar keeps its filter when hidden and shown again', async () => {
    go.overrides.RestoreTabs = async () => TWO
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    const filter = () => document.querySelector<HTMLInputElement>('.side input.filter')
    filter()!.value = 'parser'
    filter()!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
    ctrl('b')
    await settle()
    expect(filter()).toBeNull()
    ctrl('b')
    await settle()
    expect(filter()?.value).toBe('parser')
    filter()!.value = ''
    filter()!.dispatchEvent(new Event('input', { bubbles: true }))
  })
})

describe('the folder screen and the sidebar find the same', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const conv = (n: number, title: string) => ({ file: `/s/p${n}.jsonl`, cwd: '/p', title, preview: '', modified: new Date(1e12 - n), profile: '' })
  const OPEN = { tabs: [{ cwd: '/p', profile: '', session: '/s/p1.jsonl', title: 'Parser' }], active: 0, dropped: [] }
  /** the message search's calls, by owner */
  let searched: string[] = []

  beforeEach(() => {
    searched = []
    go.overrides.RestoreTabs = async () => OPEN
    go.overrides.StartupFolders = async () => []
    go.overrides.PickFolder = async () => '/p'
    go.overrides.FolderProfile = async () => ''
    // Only the message of p3 holds "greet"; p2's title does.
    go.overrides.SearchSessions = async (id: number, owner: string, query: string) => {
      searched.push(`${owner} ${query}`)
      const hit = { role: 'user', text: 'please greet the user', timestamp: 7, before: '', after: '' }
      setTimeout(() => {
        for (const fn of go.searchers) fn({ id, results: [{ session: conv(3, 'Old work'), hits: [hit], rank: 0 }], done: true })
      })
    }
  })

  async function type(input: HTMLInputElement, text: string) {
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await wait(300)
    await settle()
  }
  const openFolderScreen = async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true }))
    await settle()
  }
  const rows = (root: string) => [...document.querySelectorAll(`${root}`)].map((e) => e.textContent!.replace(/\s+/g, ' ').trim())

  test('the same query finds the same conversation and the same message in both, and a found message opens there', async () => {
    go.overrides.Sessions = async () => [conv(1, 'Parser'), conv(2, 'greet docs'), conv(3, 'Old work')]
    app = mount(App, { target: document.body })
    await settle()
    await openFolderScreen()
    await type(document.querySelector<HTMLInputElement>('.folder input.filter')!, 'greet')
    await type(document.querySelector<HTMLInputElement>('.side input.filter')!, 'greet')

    expect(searched).toEqual(['folder greet', 'sidebar greet'])
    const folderRows = rows('.folder .row')
    expect(folderRows[0]).toContain('greet docs')
    expect(folderRows[1]).toContain('Old work')
    expect(folderRows[1]).toContain('please greet the user')
    expect(rows('.side .group.scroll > .item')[0]).toContain('greet docs')
    expect(rows('.side .result')[0]).toContain('Old work')
    expect(rows('.side .result')[0]).toContain('please greet the user')

    // Arrows reach the message; Enter opens its conversation.
    const input = document.querySelector<HTMLInputElement>('.folder input.filter')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await settle()
    expect(started.at(-1)).toEqual(['/p', '/s/p3.jsonl', '', ''])
    // The sidebar keeps its filter across mounts.
    await type(document.querySelector<HTMLInputElement>('.side input.filter')!, '')
  })

  test("the sidebar's folder list with its only conversation open in a tab says no other one is saved", async () => {
    go.overrides.Sessions = async () => [conv(1, 'Parser')]
    app = mount(App, { target: document.body })
    await settle()
    expect(document.querySelector('.side .none')?.textContent?.trim()).toBe('sidebar.noOtherInFolder')
  })

  test('past the page, both lists offer to show the rest instead of hiding it', async () => {
    go.overrides.Sessions = async () => [conv(1, 'Parser'), ...Array.from({ length: 64 }, (_, i) => conv(i + 2, `Saved ${i}`))]
    app = mount(App, { target: document.body })
    await settle()
    expect(document.querySelectorAll('.side .group.scroll > .item')).toHaveLength(60)
    const more = document.querySelector<HTMLButtonElement>('.side .more-list')!
    expect(more.textContent).toBe('search.showMore {"n":4}')
    more.click()
    await settle()
    expect(document.querySelectorAll('.side .group.scroll > .item')).toHaveLength(64)

    await openFolderScreen()
    // The open one, a page of saved ones, then "show more".
    expect(document.querySelectorAll('.folder .row')).toHaveLength(62)
    const folderMore = document.querySelector<HTMLButtonElement>('.folder .row.more')!
    expect(folderMore.textContent!.trim()).toBe('search.showMore {"n":4}')
    folderMore.click()
    await settle()
    expect(document.querySelectorAll('.folder .row')).toHaveLength(65)
    expect(document.querySelector('.folder .none')).toBeNull()
  })
})

describe('when something fails, it says what to do', () => {
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)
  const MISSING = { ompPath: '/opt/old/omp', ompFrom: 'located', ompError: 'fork/exec /opt/old/omp: no such file or directory' }

  beforeEach(() => {
    go.overrides.RestoreTabs = async () => null
    go.overrides.StartupFolders = async () => []
  })

  test('omp missing: what was tried, locate, retry and how to install; the system error under details', async () => {
    go.overrides.Info = async () => MISSING
    app = mount(App, { target: document.body })
    await settle()
    const box = document.querySelector('.welcome .omp')!
    expect(box.textContent).toContain('omp.triedLocated')
    expect(box.textContent).toContain('/opt/old/omp')
    expect([...box.querySelectorAll('.actions button')].map((b) => b.textContent?.trim())).toEqual(['omp.locate', 'omp.retry', 'omp.install'])
    expect(box.querySelector('details pre')?.textContent).toBe(MISSING.ompError)
    // Opening a folder would only fail again: it is not the way forward.
    expect(document.querySelector('.welcome .big')!.classList.contains('primary')).toBe(false)
  })

  test('omp not found anywhere says it looked in the PATH', async () => {
    go.overrides.Info = async () => ({ ompPath: 'omp', ompFrom: 'path', ompError: 'exec: "omp": executable file not found in $PATH' })
    app = mount(App, { target: document.body })
    await settle()
    expect(document.querySelector('.welcome .omp p')?.textContent?.trim()).toBe('omp.triedPath')
  })

  test('a PIPA_OMP that does not start: fix or remove it and try again; locating would not take its place', async () => {
    go.overrides.Info = async () => ({ ompPath: '/opt/dev/omp', ompFrom: 'env', ompError: 'fork/exec /opt/dev/omp: no such file or directory' })
    app = mount(App, { target: document.body })
    await settle()
    const box = document.querySelector('.welcome .omp')!
    expect(box.textContent).toContain('omp.triedEnv')
    expect(box.textContent).toContain('/opt/dev/omp')
    expect(box.textContent).toContain('omp.fixEnv')
    expect([...box.querySelectorAll('.actions button')].map((b) => b.textContent?.trim())).toEqual(['omp.retry', 'omp.install'])
  })

  test('About offers the PATH back when the omp is the one located, and checks again', async () => {
    let located = true
    let forgot = 0
    go.overrides.Info = async () => (located ? { ompPath: '/opt/old/omp', ompFrom: 'located', ompVersion: '14.0.0' } : { ompPath: '/usr/bin/omp', ompFrom: 'path', ompVersion: '14.1.0' })
    go.overrides.ForgetOmp = async () => {
      forgot++
      located = false
    }
    app = mount(App, { target: document.body })
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
    await settle()
    button('settings.about')!.click()
    await settle()
    button('settings.ompUsePath')!.click()
    await settle()
    expect(forgot).toBe(1)
    expect(document.querySelector('.about')?.textContent).toContain('/usr/bin/omp')
    expect(button('settings.ompUsePath')).toBeUndefined()
    // Back to the first section and closed, as the other tests expect the dialog.
    button('settings.general')!.click()
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await settle()
  })

  test('Locate omp keeps the chosen one and checks again with it; a file that is no omp says why', async () => {
    let located = ''
    go.overrides.Info = async () => (located ? { ompPath: located, ompFrom: 'located', ompVersion: '14.0.0' } : MISSING)
    go.overrides.LocateOmp = async () => {
      throw new Error('/tmp/notomp: exec format error')
    }
    app = mount(App, { target: document.body })
    await settle()
    button('omp.locate')!.click()
    await settle()
    expect(document.querySelector('.welcome .omp details pre')?.textContent).toBe('Error: /tmp/notomp: exec format error')

    go.overrides.LocateOmp = async () => (located = '/home/me/.bun/bin/omp')
    button('omp.locate')!.click()
    await settle()
    expect(document.querySelector('.welcome .omp')).toBeNull()
    expect(document.querySelector('.welcome .big')!.classList.contains('primary')).toBe(true)
  })

  test('a failed read of the conversations keeps the list read before, with a band to try again', async () => {
    const conv = { file: '/s/old.jsonl', cwd: '/p', title: 'Old talk', preview: '', modified: new Date(1e12), profile: '' }
    let fail = false
    go.overrides.Sessions = async () => {
      if (fail) throw new Error('permission denied')
      return [conv]
    }
    go.overrides.PickFolder = async () => '/p'
    go.overrides.FolderProfile = async () => ''
    app = mount(App, { target: document.body })
    await settle()
    expect(document.querySelector('.side .list-error')).toBeNull()

    fail = true
    // Opening a folder reads the list again once its tab is up.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true }))
    await settle()
    expect(document.querySelector('.side .list-error')?.textContent).toContain('sidebar.listStale')
    // Every project's list: the old conversation is still in it.
    document.querySelector<HTMLButtonElement>('.side .seg button:last-child')!.click()
    await settle()
    expect(document.querySelector('.side .group.scroll')?.textContent).toContain('Old talk')

    fail = false
    document.querySelector<HTMLButtonElement>('.side .list-error .link')!.click()
    await settle()
    expect(document.querySelector('.side .list-error')).toBeNull()
  })

  test('with no list read before, the sidebar says the read failed, not that there is nothing', async () => {
    go.overrides.Sessions = async () => {
      throw new Error('permission denied')
    }
    app = mount(App, { target: document.body })
    await settle()
    const none = document.querySelector('.side .none')!
    expect(none.textContent).toContain('sidebar.listFailed')
    expect(none.textContent).not.toContain('sidebar.nothing')
  })
})

describe('side panels open only when asked', () => {
  const panel = () => document.querySelector('.side-slot')
  const chipOf = (label: string) => [...document.querySelectorAll<HTMLElement>('.head .chip')].find((b) => b.textContent?.includes(label))!
  async function wide() {
    window.innerWidth = 1600
    window.dispatchEvent(new Event('resize'))
    await settle()
  }
  afterEach(() => {
    window.innerWidth = 1024
    window.dispatchEvent(new Event('resize'))
  })
  /** The recorded conversation where omp ran two subagents, played into tab-1. */
  async function subagentsRun() {
    go.emit.frames('tab-1', frames('subagents'))
    await settle()
  }

  test('a new tab has no panel; its first subagent shows in the chip, not in a panel', async () => {
    go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
    go.overrides.StartupFolders = async () => ['/a']
    go.overrides.FolderProfile = async () => ''
    app = mount(App, { target: document.body })
    await settle()
    await wide()
    expect(panel()).toBeNull()
    await subagentsRun()
    expect(panel()).toBeNull()
    expect(chipOf('app.subagents').querySelector('.pulse')?.textContent).toBe('2')
  })

  test('with the side questions open, a new subagent leaves them there', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await wide()
    chipOf('btw.chip').click()
    await settle()
    await subagentsRun()
    expect(chipOf('btw.chip').classList.contains('on')).toBe(true)
    expect(chipOf('app.subagents').classList.contains('on')).toBe(false)
  })

  test('a subagent clicked in the conversation opens the panel on it', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await wide()
    await subagentsRun()
    const row = document.querySelector<HTMLButtonElement>('.task-row:not([disabled])')!
    const name = row.querySelector('.tname')!.textContent
    row.click()
    await settle()
    expect(chipOf('app.subagents').classList.contains('on')).toBe(true)
    expect(panel()?.textContent).toContain(name)
  })

  test('a reopened tab and one brought back with Ctrl+Shift+T keep their panel', async () => {
    go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha', panel: 'btw' }], active: 0, dropped: [] })
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await wide()
    expect(chipOf('btw.chip').classList.contains('on')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, cancelable: true }))
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    expect(chipOf('btw.chip').classList.contains('on')).toBe(true)
  })
})

describe('room for the conversation', () => {
  async function at(width: number) {
    window.innerWidth = width
    window.dispatchEvent(new Event('resize'))
    await settle()
  }
  const sidebar = () => document.querySelector('.sidebar-slot')
  const panel = () => document.querySelector('.side-slot')
  const chipOf = (label: string) => [...document.querySelectorAll<HTMLElement>('.head .chip')].find((b) => b.textContent?.includes(label))!

  afterEach(() => at(1024))

  test('short of room the panel gives way, then the sidebar; each comes back as the window grows', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await at(1400)
    chipOf('app.subagents').click()
    await settle()
    expect(sidebar()?.classList.contains('over')).toBe(false)
    expect(panel()?.classList.contains('over')).toBe(false)

    await at(1000)
    expect(panel()).toBeNull()
    expect(sidebar()).not.toBeNull()
    expect(document.querySelector('.sidebar-toggle')).toBeNull()

    await at(720)
    expect(panel()).toBeNull()
    expect(sidebar()).toBeNull()
    // Neither is gone for good: the sidebar's button and the panel's chip stay.
    expect(document.querySelector('.head .sidebar-toggle')).not.toBeNull()
    expect(chipOf('app.subagents').classList.contains('on')).toBe(false)

    await at(1400)
    expect(sidebar()).not.toBeNull()
    expect(panel()).not.toBeNull()
  })

  test('asked for with no room, the panel and the sidebar show over the conversation, and Esc closes them', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await at(720)
    chipOf('changes.title').click()
    await settle()
    expect(panel()?.classList.contains('over')).toBe(true)
    press('Escape')
    await settle()
    expect(panel()).toBeNull()

    ;(document.querySelector('.head .sidebar-toggle') as HTMLElement).click()
    await settle()
    expect(sidebar()?.classList.contains('over')).toBe(true)
    press('Escape')
    await settle()
    expect(sidebar()).toBeNull()
  })

  test('at 1000 px a panel the user opens takes the sidebar\'s room', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    await at(1000)
    chipOf('app.subagents').click()
    await settle()
    expect(panel()?.classList.contains('over')).toBe(false)
    expect(sidebar()).toBeNull()
    // Closed again, the sidebar is back.
    chipOf('app.subagents').click()
    await settle()
    expect(panel()).toBeNull()
    expect(sidebar()).not.toBeNull()
  })
})

describe('closing a tab', () => {
  const closed: string[] = []
  const confirmBox = () => document.querySelector('dialog[role="alertdialog"]')
  async function open() {
    closed.length = 0
    go.overrides.CloseTab = async (id: string) => void closed.push(id)
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    return document.querySelector('textarea')!
  }
  function type(ta: HTMLTextAreaElement, text: string) {
    ta.value = text
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  const ctrlW = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, cancelable: true }))
  const tabCount = () => document.querySelectorAll('.side .item .x[title="sidebar.close"]').length

  test('a reply in progress: Ctrl+W asks, focused on staying, and staying keeps the tab', async () => {
    await open()
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    ctrlW()
    await settle()
    expect(confirmBox()?.textContent).toContain('closeTab.reply')
    expect(confirmBox()?.textContent).not.toContain('closeTab.draft')
    expect(document.activeElement?.textContent).toBe('closeTab.stay')
    ;(document.activeElement as HTMLElement).click()
    await settle()
    expect(confirmBox()).toBeNull()
    expect(closed).toEqual([])
    expect(tabCount()).toBe(1)
  })

  test('a shell command of the user still running asks; once it ends, the tab closes at once', async () => {
    const ta = await open()
    let finish: (r: unknown) => void = () => {}
    go.replies.bash = new Promise((r) => (finish = r))
    type(ta, '!npm run build')
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    ctrlW()
    await settle()
    expect([...confirmBox()!.querySelectorAll('.list li')].map((l) => l.textContent)).toEqual(['closeTab.shell'])
    ;(document.activeElement as HTMLElement).click()
    await settle()
    expect(closed).toEqual([])
    expect(go.sent).not.toContain('abort_bash')
    finish({ output: '', exitCode: 0, cancelled: false, truncated: false })
    await settle()
    ctrlW()
    await settle()
    expect(confirmBox()).toBeNull()
    expect(closed).toEqual(['tab-1'])
    expect(go.sent).not.toContain('abort_bash')
  })

  /** A tab with a shell command of the user running, whose omp ends it when asked, unless it hangs; and closing confirmed. */
  async function closeOverShell(hangs: boolean, close: () => void, confirm: string) {
    const ta = await open()
    let finish: (r: unknown) => void = () => {}
    go.replies.bash = new Promise((r) => (finish = r))
    type(ta, '!npm run dev')
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    Object.defineProperty(go.replies, 'abort_bash', { configurable: true, enumerable: true, get: () => (hangs ? new Promise(() => {}) : (finish({ output: '', cancelled: true, truncated: false }), {})) })
    close()
    await settle()
    vi.useFakeTimers()
    ;[...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === confirm)!.click()
  }

  test('closing over a running shell command cancels it before its omp ends, which would leave its processes behind', async () => {
    try {
      await closeOverShell(false, ctrlW, 'close.quit')
      await vi.advanceTimersByTimeAsync(0)
      expect(go.sent.filter((c) => c === 'abort_bash')).toHaveLength(1)
      expect(closed).toEqual(['tab-1'])
    } finally {
      vi.useRealTimers()
    }
  })

  test('an omp that does not cancel it holds neither the tab nor pipa for long', async () => {
    try {
      await closeOverShell(true, ctrlW, 'close.quit')
      await vi.advanceTimersByTimeAsync(1999)
      expect(closed).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(closed).toEqual(['tab-1'])
    } finally {
      vi.useRealTimers()
    }
    unmount(app!)
    app = null
    document.body.innerHTML = ''
    let quits = 0
    go.overrides.Quit = async () => void quits++
    try {
      // The second tab of this test: its omp hangs as well.
      await closeOverShell(true, () => go.emit.close(), 'close.discard')
      await vi.advanceTimersByTimeAsync(1999)
      expect(quits).toBe(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(quits).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  test('the × in the list asks the same', async () => {
    await open()
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    ;(document.querySelector('.side .item .x[title="sidebar.close"]') as HTMLElement).click()
    await settle()
    expect(confirmBox()?.textContent).toContain('closeTab.reply')
    press('Escape')
    await settle()
    expect(confirmBox()).toBeNull()
    expect(closed).toEqual([])
  })

  test('an unsent draft asks; closing anyway closes, and Ctrl+Shift+T brings the tab and its draft back', async () => {
    const ta = await open()
    type(ta, 'half a thought')
    ctrlW()
    await settle()
    expect(confirmBox()?.textContent).toContain('closeTab.recover')
    expect(confirmBox()?.textContent).not.toContain('closeTab.losing')
    ;[...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === 'close.quit')!.click()
    await settle()
    expect(closed).toEqual(['tab-1'])
    expect(tabCount()).toBe(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    expect(tabCount()).toBe(1)
    // Its omp starts again on the same conversation, and the draft is back in the composer.
    expect(started.at(-1)).toEqual(['/a', '/s/a.jsonl', '', ''])
    expect(document.querySelector('textarea')!.value).toBe('half a thought')
  })

  /** Pastes an image into the composer. */
  function pasteImage(ta: HTMLTextAreaElement, name: string) {
    const file = new File(['png'], name, { type: 'image/png' })
    const e = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'clipboardData', { value: { items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }], files: [file] } })
    ta.dispatchEvent(e)
  }

  test('a queue, a text and an image: what is lost and what Ctrl+Shift+T brings back on lines of their own; both come back', async () => {
    const ta = await open()
    go.emit.frames('tab-1', [{ type: 'queue_update', steering: [], followUp: ['later'] }])
    type(ta, 'half a thought')
    pasteImage(ta, 'shot.png')
    await settle()
    ctrlW()
    await settle()
    const box = confirmBox()!
    // What is lost: the queue; the draft is not among it.
    expect(box.querySelector('.text')?.textContent).toBe('closeTab.losing')
    expect([...box.querySelectorAll('.list li')].map((l) => l.textContent)).toEqual(['closeTab.queue'])
    // What comes back, apart: the text and the image, by name.
    const note = box.querySelector('.note')!.textContent!
    expect(note).toContain('closeTab.recover')
    expect(note).toContain('closeTab.what.text')
    expect(note).toContain('closeTab.what.images')
    expect(note).toContain('shot.png')
    ;[...box.querySelectorAll('button')].find((b) => b.textContent === 'close.quit')!.click()
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    expect(document.querySelector('textarea')!.value).toBe('half a thought')
    expect(document.querySelector('.thumb img')?.getAttribute('alt')).toBe('shot.png')
  })

  test('a text file dropped on the window is a chip; closing names it, and Ctrl+Shift+T brings it back', async () => {
    await open()
    // On Linux the Go side reads the drop: a text file by its path, a binary refused with why.
    go.emit.dropped([
      { name: 'notes.md', kind: 'text', path: '/home/me/notes.md', size: 2048, mimeType: '', data: '', error: '' },
      { name: 'app.bin', kind: '', path: '', size: 900, mimeType: '', data: '', error: 'binary' },
    ])
    await settle()
    const chip = () => document.querySelector('.file-chip')
    expect(chip()?.textContent).toContain('notes.md')
    expect(chip()?.textContent).toContain('2.0 KB')
    expect(document.body.textContent).toContain('composer.file.binary {"name":"app.bin","size":"900 B"')
    ctrlW()
    await settle()
    const note = confirmBox()!.querySelector('.note')!.textContent!
    expect(note).toContain('closeTab.what.files')
    expect(note).toContain('notes.md')
    ;[...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === 'close.quit')!.click()
    await settle()
    expect(chip()).toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    expect(chip()?.textContent).toContain('notes.md')
    expect(chip()?.getAttribute('title')).toContain('/home/me/notes.md')
  })

  test('only a queue: what is lost, and no word of bringing anything back', async () => {
    await open()
    go.emit.frames('tab-1', [{ type: 'queue_update', steering: ['now'], followUp: [] }])
    await settle()
    ctrlW()
    await settle()
    expect(confirmBox()?.textContent).toContain('closeTab.queue')
    expect(confirmBox()?.querySelector('.note')).toBeNull()
    expect(confirmBox()?.textContent).not.toContain('closeTab.recover')
  })

  test('the × of a tab with nothing at stake closes it at once', async () => {
    await open()
    ;(document.querySelector('.side .item .x[title="sidebar.close"]') as HTMLElement).click()
    await settle()
    expect(confirmBox()).toBeNull()
    expect(closed).toEqual(['tab-1'])
  })

  test('Ctrl+W on a tab with nothing at stake closes it at once', async () => {
    await open()
    ctrlW()
    await settle()
    expect(confirmBox()).toBeNull()
    expect(closed).toEqual(['tab-1'])
  })

  /** the jobs omp has running in each tab, and the tab whose omp hangs: at the cancel, or from the list on */
  let jobsIn: Record<string, number> = {}
  let deaf = ''
  let deafToList = false
  const kills = () => go.prompts.filter((p) => p.message === '/jobs kill all').map((p) => p.tab)
  /** Two started tabs, tab-1 and tab-2 (on show), whose omps answer /jobs. */
  async function openTwo() {
    jobsIn = {}
    deaf = ''
    deafToList = false
    await open()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
    await settle()
    for (const id of ['tab-1', 'tab-2']) go.emit.frames(id, [{ type: 'available_commands_update', commands: [{ name: 'jobs' }] }])
    go.onPrompt = (tab, message) => {
      if (tab === deaf && (deafToList || message !== '/jobs')) return
      const n = jobsIn[tab] ?? 0
      if (message === '/jobs kill all') jobsIn[tab] = 0
      const rows = Array.from({ length: n }, (_, i) => `[sh-${i}] bash (running) — 1m\n  a`).join('\n')
      const text = message !== '/jobs' ? `Cancelled ${n} background jobs.` : n ? `Background Jobs\nRunning: ${n}\n\n\`\`\`text\n${rows}\n\`\`\`` : 'No background jobs running.'
      queueMicrotask(() => go.emit.frames(tab, [{ type: 'command_output', text }]))
    }
  }

  test('the draft kept while an earlier message is edited is named too; closed and brought back, both are there', async () => {
    const message = { role: 'user', content: 'hello', timestamp: 1 }
    go.overrides.Messages = async () => [message]
    go.overrides.Entries = async () => ({ entries: [{ id: 'u1', type: 'message', role: 'user', msgTime: 1, time: '2026-01-01T00:00:00Z', text: 'hello' }], leafId: 'u1' })
    const ta = await open()
    type(ta, 'half a thought')
    go.emit.dropped([{ name: 'notes.md', kind: 'text', path: '/home/me/notes.md', size: 2048, mimeType: '', data: '', error: '' }])
    await settle()
    ;[...document.querySelectorAll('button')].find((b) => b.textContent === 'branch.edit')!.click()
    await settle()
    expect(document.querySelector('textarea')!.value).toBe('hello')
    expect(document.querySelector('.file-chip')).toBeNull()
    expect(document.querySelector('.editing')?.textContent).toContain('composer.draftKept')
    type(document.querySelector('textarea')!, '')
    ctrlW()
    await settle()
    const note = confirmBox()!.querySelector('.note')!.textContent!
    expect(note).toContain('closeTab.what.text')
    expect(note).toContain('notes.md')
    ;[...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === 'close.quit')!.click()
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    const back = document.querySelector<HTMLButtonElement>('.editing button')!
    back.click()
    await settle()
    expect(document.querySelector('textarea')!.value).toBe('half a thought')
    expect(document.querySelector('.file-chip')?.textContent).toContain('notes.md')
    expect(document.querySelector('.editing')).toBeNull()
  })

  describe('closing the window', () => {
    let quits = 0
    beforeEach(() => {
      quits = 0
      go.overrides.Quit = async () => void quits++
    })
    const button = (label: string) => [...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === label)!

    test('a draft in an idle tab asks first, naming the conversation and what it loses', async () => {
      const ta = await open()
      type(ta, 'half a thought')
      go.emit.close()
      await settle()
      expect(quits).toBe(0)
      expect(confirmBox()?.querySelector('.name')?.textContent).toBe('hello')
      expect(confirmBox()?.textContent).toContain('closeTab.draft')
      expect(document.activeElement?.textContent).toBe('close.back')
      button('close.discard').click()
      await settle()
      expect(quits).toBe(1)
    })

    test('going back neither quits nor touches the draft', async () => {
      const ta = await open()
      type(ta, 'half a thought')
      go.emit.close()
      await settle()
      button('close.back').click()
      await settle()
      expect(confirmBox()).toBeNull()
      expect(quits).toBe(0)
      expect(document.querySelector('textarea')!.value).toBe('half a thought')
    })

    test('with nothing to lose it quits at once', async () => {
      await open()
      go.emit.close()
      await settle()
      expect(confirmBox()).toBeNull()
      expect(quits).toBe(1)
    })

    test('the jobs of every conversation are in one question; confirming cancels them in each, then quits', async () => {
      await openTwo()
      jobsIn['tab-1'] = 2
      jobsIn['tab-2'] = 1
      go.emit.close()
      await settle()
      expect(document.querySelectorAll('dialog[role="alertdialog"]')).toHaveLength(1)
      expect([...confirmBox()!.querySelectorAll('.risks li')].map((l) => l.textContent)).toEqual(['closeTab.jobs 2', 'closeTab.jobs 1'])
      expect(kills()).toEqual([])
      button('close.discard').click()
      await settle()
      expect(kills()).toEqual(['tab-1', 'tab-2'])
      expect(quits).toBe(1)
    })

    test('going back cancels no job', async () => {
      await openTwo()
      jobsIn['tab-2'] = 1
      go.emit.close()
      await settle()
      button('close.back').click()
      await settle()
      expect(kills()).toEqual([])
      expect(quits).toBe(0)
    })

    test('without jobs it quits at once', async () => {
      await openTwo()
      go.emit.close()
      await settle()
      expect(confirmBox()).toBeNull()
      expect(kills()).toEqual([])
      expect(quits).toBe(1)
    })

    test('an omp that does not answer the cancel does not keep pipa open', async () => {
      await openTwo()
      jobsIn['tab-1'] = 1
      jobsIn['tab-2'] = 1
      deaf = 'tab-1'
      go.emit.close()
      await settle()
      vi.useFakeTimers()
      try {
        button('close.discard').click()
        await vi.advanceTimersByTimeAsync(1999)
        expect(kills()).toEqual(['tab-1', 'tab-2'])
        expect(quits).toBe(0)
        await vi.advanceTimersByTimeAsync(1)
        expect(quits).toBe(1)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('background jobs of the tab', () => {
    const button = (label: string) => [...confirmBox()!.querySelectorAll('button')].find((b) => b.textContent === label)!

    test('no reading says so yet: omp is asked, the warning counts them, and confirming cancels them before the tab closes', async () => {
      await openTwo()
      jobsIn['tab-2'] = 3
      let killedFirst = false
      go.overrides.CloseTab = async (id: string) => {
        killedFirst = kills().includes('tab-2')
        closed.push(id)
      }
      ctrlW()
      await settle()
      expect(confirmBox()?.querySelector('.list')?.textContent).toContain('closeTab.jobs 3')
      expect(kills()).toEqual([])
      button('close.quit').click()
      await settle()
      expect(kills()).toEqual(['tab-2'])
      expect(closed).toEqual(['tab-2'])
      expect(killedFirst).toBe(true)
    })

    test('staying cancels nothing', async () => {
      await openTwo()
      jobsIn['tab-2'] = 1
      ctrlW()
      await settle()
      button('closeTab.stay').click()
      await settle()
      expect(kills()).toEqual([])
      expect(closed).toEqual([])
      expect(tabCount()).toBe(2)
    })

    test('none running: it closes at once, with nothing to cancel', async () => {
      await openTwo()
      ctrlW()
      await settle()
      expect(confirmBox()).toBeNull()
      expect(kills()).toEqual([])
      expect(closed).toEqual(['tab-2'])
    })

    test('an omp that answers nothing keeps neither the question nor the tab waiting for long', async () => {
      await openTwo()
      deaf = 'tab-2'
      deafToList = true
      vi.useFakeTimers()
      try {
        ctrlW()
        await vi.advanceTimersByTimeAsync(1499)
        expect(closed).toEqual([])
        await vi.advanceTimersByTimeAsync(1)
        expect(closed).toEqual(['tab-2'])
      } finally {
        vi.useRealTimers()
      }
    })
  })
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

const notice = () => document.querySelector('.toasts [role="status"]')

test('an omp update: the notice follows it, idle tabs start the new omp, a busy one once its reply ends, reopened ones when they show', async () => {
  const reloads: string[] = []
  go.overrides.ReloadTab = async (id: string) => void reloads.push(id)
  go.overrides.Info = async () => ({ ompVersion: '19.8.0' })
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  ;(document.querySelectorAll('.side .item')[1] as HTMLElement).click()
  await settle()
  // /c and /b run omp, /a waits to show; the agent works in /c.
  expect(started.map(([cwd]) => cwd)).toEqual(['/c', '/b'])
  go.emit.frames('tab-1', [{ type: 'agent_start' }])

  go.emit.update({ ...IDLE_UPDATES, running: 'check' })
  go.emit.update({ ...IDLE_UPDATES, running: 'update', target: '19.8.2' })
  await settle()
  expect(notice()?.textContent).toContain('update.updating {"version":"19.8.2"}')
  go.emit.update({ ...IDLE_UPDATES, last: { at: 1, result: 'updated', version: '19.8.2' } })
  await settle()
  expect(notice()?.textContent).toContain('update.updated {"version":"19.8.2"}')
  expect(reloads).toEqual(['tab-2'])

  go.emit.frames('tab-1', [{ type: 'session_settled' }])
  await settle()
  expect(reloads).toEqual(['tab-2', 'tab-1'])
  expect(started).toHaveLength(2)
})

test('a version found earlier is offered; the notice installs it and, when that fails, leads to About', async () => {
  let installs = 0
  go.overrides.InstallOmpUpdate = async () => void installs++
  go.overrides.Info = async () => ({ ompVersion: '19.8.0' })
  go.overrides.StartOmpUpdates = async () => ({ ...IDLE_UPDATES, last: { at: 1, result: 'available', version: '19.8.2' } })
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  expect(notice()?.textContent).toContain('update.available {"version":"19.8.2"}')

  ;[...notice()!.querySelectorAll('button')].find((b) => b.textContent === 'update.install')!.click()
  await settle()
  expect(installs).toBe(1)
  go.emit.update({ ...IDLE_UPDATES, running: 'update', target: '19.8.2' })
  go.emit.update({ ...IDLE_UPDATES, last: { at: 2, result: 'failed', message: 'Update failed: EACCES' } })
  await settle()
  expect(notice()?.textContent).toContain('update.failed {"error":"Update failed: EACCES"}')

  ;[...notice()!.querySelectorAll('button')].find((b) => b.textContent === 'update.details')!.click()
  await settle()
  expect(notice()).toBeNull()
  expect(document.querySelector('#settings-section')?.textContent).toBe('settings.about')
})

test('a new pipa is told about; its page opens in the browser, and closing the notice is kept', async () => {
  const opened: string[] = []
  const dismissed: string[] = []
  const url = 'https://github.com/felipebz/pipa/releases/tag/v9.1.0'
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: { at: 1, result: 'available', version: '9.1.0' }, notice: '9.1.0', url })
  go.overrides.OpenURL = async (u: string) => void opened.push(u)
  go.overrides.DismissPipaUpdate = async (v: string) => void dismissed.push(v)
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  expect(notice()?.textContent).toContain('pipaUpdate.available {"version":"9.1.0"}')
  ;(notice()!.querySelector('.x') as HTMLElement).click()
  await settle()
  expect(notice()).toBeNull()
  expect(dismissed).toEqual(['9.1.0'])

  // At another start, its page: the notice goes, but not for good.
  unmount(app!)
  app = mount(App, { target: document.body })
  await settle()
  ;[...notice()!.querySelectorAll('button')].find((b) => b.textContent === 'pipaUpdate.open')!.click()
  await settle()
  expect(opened).toEqual([url])
  expect(notice()).toBeNull()
  expect(dismissed).toEqual(['9.1.0'])
})

describe('everyone can use it', () => {
  /** Buttons that show a glyph or an icon, no word: each needs a name a screen reader can say. */
  function unnamedIconButtons() {
    return [...document.querySelectorAll('button')]
      .filter((b) => !/[\p{L}\p{N}]/u.test(b.textContent ?? '') && !b.getAttribute('aria-label') && !b.getAttribute('aria-labelledby'))
      .map((b) => b.outerHTML.slice(0, 120))
  }

  test('no icon-only button lacks a name, in the main view, its panels and the settings', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    window.innerWidth = 1600
    window.dispatchEvent(new Event('resize'))
    app = mount(App, { target: document.body })
    await settle()
    expect(document.querySelectorAll('button').length).toBeGreaterThan(10)
    expect(unnamedIconButtons()).toEqual([])
    // The run plays in: subagents, tool cards, the queue's marks.
    go.emit.frames('tab-1', frames('subagents'))
    await settle()
    expect(unnamedIconButtons()).toEqual([])
    for (const hint of ['changes.hint', 'app.subagentsHint', 'btw.hint']) {
      chip(hint).click()
      await settle()
      expect(unnamedIconButtons()).toEqual([])
    }
    document.querySelector<HTMLButtonElement>('.side [aria-label="settings.open"]')!.click()
    await settle()
    expect(document.querySelector('#settings-section')).not.toBeNull()
    expect(unnamedIconButtons()).toEqual([])
    press('Escape')
    await settle()
    window.innerWidth = 1024
    window.dispatchEvent(new Event('resize'))
  })

  test('Ctrl+= and Ctrl+- step the interface size, Ctrl+0 brings it back, and each is kept', async () => {
    const changes: unknown[] = []
    go.overrides.SetPreferences = async (c: object) => {
      changes.push(c)
      return {}
    }
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    app = mount(App, { target: document.body })
    await settle()
    const scale = () => document.documentElement.style.getPropertyValue('--ui-scale')
    expect(scale()).toBe('1')
    press('=', { ctrlKey: true })
    await settle()
    expect(scale()).toBe('1.1')
    press('=', { ctrlKey: true })
    press('=', { ctrlKey: true })
    await settle()
    // 125% is the largest: a third step stays there.
    expect(scale()).toBe('1.25')
    press('-', { ctrlKey: true })
    await settle()
    expect(scale()).toBe('1.1')
    press('0', { ctrlKey: true })
    await settle()
    expect(scale()).toBe('1')
    expect(changes).toEqual([{ uiScale: 110 }, { uiScale: 125 }, { uiScale: 110 }, { uiScale: 100 }])
  })
})

describe("a conversation's own approval mode", () => {
  const own = (mode: string) => (go.overrides.ApprovalMode = async () => ({ profile: 'always-ask', own: mode }))

  test('a tab reopened at a start, and with Ctrl+Shift+T, starts with its own mode', async () => {
    go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha', approval: 'write' }], active: 0, dropped: [] })
    go.overrides.StartupFolders = async () => []
    own('write')
    app = mount(App, { target: document.body })
    await settle()
    expect(started.at(-1)).toEqual(['/a', '/s/a.jsonl', '', 'write'])
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, cancelable: true }))
    await settle()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true, cancelable: true }))
    await settle()
    expect(started.at(-1)).toEqual(['/a', '/s/a.jsonl', '', 'write'])
  })

  test("a fork starts with the mode chosen in the tab it came from; a new conversation with its profile's", async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    go.overrides.Entries = async () => ({ entries: [{ id: 'u1', type: 'message', role: 'user', msgTime: 1, time: '' }], leafId: 'u1' })
    own('write')
    const forked: unknown[][] = []
    go.overrides.ForkTab = async (...args: unknown[]) => {
      forked.push(args)
      return { file: '/s/fork.jsonl', planLost: '', copyPlanLost: '', problem: '' }
    }
    app = mount(App, { target: document.body })
    await settle()
    expect(started.at(-1)).toEqual(['/a', '/s/a.jsonl', '', ''])
    const fork = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'branch.fork')!
    fork.click()
    await settle()
    expect(forked).toEqual([['tab-1', 'u1', 'u1']])
    expect(started.at(-1)).toEqual(['/a', '/s/fork.jsonl', '', 'write'])
    expect(document.querySelector('.note.error')).toBeNull()

    // A new conversation follows the profile: no mode of its own.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
    await settle()
    expect(started.at(-1)).toEqual(['/a', '', '', ''])
  })

  test('a fork that lost plan mode says so in the conversation it is off in', async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    go.overrides.Entries = async () => ({ entries: [{ id: 'u1', type: 'message', role: 'user', msgTime: 1, time: '' }], leafId: 'u1' })
    go.overrides.ForkTab = async () => ({ file: '/s/fork.jsonl', planLost: 'off here', copyPlanLost: 'off there', problem: '' })
    app = mount(App, { target: document.body })
    await settle()
    const said = () => [...document.querySelectorAll('.note.error')].map((e) => e.textContent).join()
    ;[...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'branch.fork')!.click()
    await settle()
    expect(said()).toContain('plan.lost')
    expect(said()).toContain('off there')
    expect(said()).not.toContain('off here')
    ;(document.querySelectorAll('.side .item')[0] as HTMLElement).click()
    await settle()
    expect(said()).toContain('plan.lost')
    expect(said()).toContain('off here')
  })

  test("the chip says the mode is the tab's own, not the profile's", async () => {
    go.overrides.RestoreTabs = async () => ONE
    go.overrides.StartupFolders = async () => []
    own('write')
    app = mount(App, { target: document.body })
    await settle()
    const chip = document.querySelector<HTMLElement>('.head .wrap > .chip')!
    expect(chip.textContent).toContain('approval.own')
    expect(chip.title).toContain('approval.ownHint')
  })
})

test('a tab whose jobs run on is marked in the sidebar; closed, they are cancelled and read no more', async () => {
  go.overrides.RestoreTabs = async () => SAVED
  go.overrides.StartupFolders = async () => []
  app = mount(App, { target: document.body })
  await settle()
  const mark = () => document.querySelectorAll('.side .item .jobs-left')
  const reads = () => go.sent.filter((c) => c === 'prompt {"message":"/jobs"}').length
  vi.useFakeTimers()
  try {
    go.emit.frames('tab-1', [{ type: 'available_commands_update', commands: [{ name: 'jobs' }] }, { type: 'session_settled' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(reads()).toBe(1)
    expect(mark()).toHaveLength(0)
    go.emit.frames('tab-1', [{ type: 'command_output', text: 'Background Jobs\nRunning: 2\n\n```text\n[sh-1] bash (running) — 1m\n  a\n[sh-2] bash (running) — 1m\n  b\n```' }])
    await vi.advanceTimersByTimeAsync(0)
    flushSync()
    expect(mark()).toHaveLength(1)
    expect(mark()[0].closest('.item')?.querySelector('.head-row .ellipsis')?.textContent).toBe('hello')
    ;(mark()[0].closest('.item')!.querySelector('.x[title="sidebar.close"]') as HTMLElement).click()
    await vi.advanceTimersByTimeAsync(0)
    flushSync()
    ;[...document.querySelectorAll<HTMLButtonElement>('dialog[role="alertdialog"] button')].find((b) => b.textContent === 'close.quit')!.click()
    await vi.advanceTimersByTimeAsync(60_000)
    flushSync()
    expect(mark()).toHaveLength(0)
    expect(reads()).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})

describe("the tool approval mode follows omp's config", () => {
  // Two tabs of the "work" profile and one of the default: the first is on show, the others start when shown.
  const TABS = {
    tabs: [
      { cwd: '/a', profile: 'work', session: '/s/a.jsonl', title: 'Alpha' },
      { cwd: '/b', profile: 'work', session: '/s/b.jsonl', title: 'Beta' },
      { cwd: '/c', profile: '', session: '/s/c.jsonl', title: 'Gamma' },
      { cwd: '/d', profile: 'work', session: '/s/d.jsonl', title: 'Delta' },
    ],
    active: 0,
    dropped: [],
  }
  /** the tabs whose mode was read, in order, and the mode omp's config has */
  let reads: string[] = []
  let mode = 'yolo'
  const show = async (n: number) => {
    ;(document.querySelectorAll('.side .item')[n] as HTMLElement).click()
    await settle()
  }
  const modeChip = () => document.querySelector('.head .wrap > .chip')?.textContent?.trim()

  beforeEach(() => {
    reads = []
    mode = 'yolo'
    go.overrides.RestoreTabs = async () => TABS
    go.overrides.StartupFolders = async () => []
    go.overrides.ApprovalMode = async (id: string) => (reads.push(id), { profile: mode, own: '', error: '' })
  })

  test('a write in Settings > omp makes each started tab of the profile read it again, and say the change', async () => {
    go.overrides.OmpConfig = async (_tab: string, _profile: string, scope: string) => ({
      scope,
      entries: [{ id: 'tools.approvalMode', type: 'enum', description: '', value: mode, hasValue: true, redacted: false, options: ['always-ask', 'yolo'], set: false, layer: null }],
    })
    go.overrides.SetOmpConfig = async (_profile: string, _key: string, value: string) => void (mode = value)
    app = mount(App, { target: document.body })
    await settle()
    await show(1)
    await show(2)
    await show(0)
    expect(modeChip()).toBe('approval.mode.yolo')

    reads = []
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
    await settle()
    ;([...document.querySelectorAll('.sections .section')].find((b) => b.textContent?.trim() === 'settings.omp') as HTMLElement).click()
    await settle()
    const select = document.getElementById('omp-tools.approvalMode') as HTMLSelectElement
    select.value = 'always-ask'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    // Alpha and Beta: not Gamma, of another profile, nor Delta, which has no omp yet.
    expect([...reads].sort()).toEqual(['tab-1', 'tab-2'])
    expect(modeChip()).toBe('approval.mode.always-ask')
    expect(document.querySelector('.center')?.textContent).toContain('approval.changedConfig {"from":"approval.mode.yolo","to":"approval.mode.always-ask"}')
    // The settings are the app's, not the test's: closed for the next one.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
    await settle()
  })

  test('changed out of pipa, the tab on show reads it when the window is back, and each tab as it shows', async () => {
    let focused = false
    go.overrides.WindowFocused = async () => focused
    app = mount(App, { target: document.body })
    await settle()
    await show(1)
    await show(0)
    reads = []
    mode = 'write'
    focused = true
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(reads).toEqual(['tab-1'])
    expect(modeChip()).toBe('approval.mode.write')
    await show(1)
    expect(reads).toEqual(['tab-1', 'tab-2'])
    expect(modeChip()).toBe('approval.mode.write')
    expect(document.querySelector('.center')?.textContent).toContain('approval.changedConfig')
  })

  test("omp's limits changed out of pipa: the context meter has them when the window is back, but a reply is not asked midway", async () => {
    let focused = false
    go.overrides.WindowFocused = async () => focused
    app = mount(App, { target: document.body })
    await settle()
    await show(0)
    const mark = () => document.querySelector<HTMLElement>('.meter .mark')?.style.left
    const back = async (state: object) => {
      go.states['tab-1'] = { ...(go.states['tab-1'] as object), contextUsage: { tokens: 1000, contextWindow: 200_000, percent: 1 }, ...state }
      focused = false
      window.dispatchEvent(new Event('focus'))
      await settle()
      focused = true
      window.dispatchEvent(new Event('focus'))
      await settle()
    }
    await back({ compactionBoundaries: { thresholdPercent: 85, speculationPercent: 74 } })
    expect(mark()).toBe('85%')
    await back({ compactionBoundaries: { thresholdPercent: 40, speculationPercent: 35 } })
    expect(mark()).toBe('40%')
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    await settle()
    await back({ compactionBoundaries: null })
    expect(mark()).toBe('40%')
  })

  test('a mode that cannot be read is said in the chip, not the one read before', async () => {
    app = mount(App, { target: document.body })
    await settle()
    expect(modeChip()).toBe('approval.mode.yolo')
    go.overrides.ApprovalMode = async () => ({ profile: '', own: '', error: 'omp config get: Settings config is invalid' })
    go.prompts.length = 0
    const ta = document.querySelector('textarea[data-composer]') as HTMLTextAreaElement
    ta.value = 'go on'
    ta.dispatchEvent(new InputEvent('input', { bubbles: true }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await settle()
    // Sending the message read it again.
    expect(go.prompts.map((p) => p.message)).toEqual(['go on'])
    expect(modeChip()).toBe('approval.unknown')
  })
})

describe('deleting a saved conversation', () => {
  const conv = (n: number, title: string, family?: string[]) => ({ file: `/s/p${n}.jsonl`, cwd: '/p', title, preview: '', modified: new Date(1e12 - n), profile: '', branches: (family?.length ?? 0) + 1, family })
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>('.side .group.scroll .item')].find((e) => e.textContent?.includes(title))!
  const question = (title: string) => row(title).querySelector('.ask span')?.textContent?.trim()
  const answers = (title: string) => [...row(title).querySelectorAll<HTMLButtonElement>('.ask button')]
  const del = async (title: string) => {
    row(title).dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    await settle()
  }
  let deleted: unknown[][] = []

  beforeEach(() => {
    deleted = []
    go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
    go.overrides.StartupFolders = async () => []
    go.overrides.Sessions = async () => [conv(1, 'Parser'), conv(2, 'Docs', ['/s/p2-1.jsonl'])]
    go.overrides.DeleteSessions = async (...args: unknown[]) => void deleted.push(args)
  })

  test('asks with the focus on Cancel, and moves it to the trash with its branches', async () => {
    const asked: string[][] = []
    go.overrides.SessionsTrashable = async (files: string[]) => (asked.push(files), true)
    app = mount(App, { target: document.body })
    await settle()
    await del('Parser')
    expect(question('Parser')).toBe('sidebar.trashOne')
    expect(answers('Parser').map((b) => b.textContent)).toEqual(['sidebar.trash', 'sidebar.cancel'])
    // Enter right after Delete lands on Cancel.
    expect(document.activeElement).toBe(answers('Parser')[1])
    answers('Parser')[1].click()
    await settle()
    expect(question('Parser')).toBeUndefined()
    // Esc leaves too.
    await del('Parser')
    answers('Parser')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(question('Parser')).toBeUndefined()
    expect(deleted).toEqual([])

    await del('Docs')
    expect(question('Docs')).toBe('sidebar.trashBranches {"n":2}')
    expect(asked.at(-1)).toEqual(['/s/p2.jsonl', '/s/p2-1.jsonl'])
    answers('Docs')[0].click()
    await settle()
    expect(deleted).toEqual([[['/s/p2.jsonl', '/s/p2-1.jsonl'], false]])
  })

  test('where the system has no trash, it says the conversation goes for good before it asks', async () => {
    go.overrides.SessionsTrashable = async () => false
    app = mount(App, { target: document.body })
    await settle()
    await del('Parser')
    expect(question('Parser')).toBe('sidebar.deleteOne')
    expect(answers('Parser').map((b) => b.textContent)).toEqual(['sidebar.delete', 'sidebar.cancel'])
    expect(document.activeElement).toBe(answers('Parser')[1])
    answers('Parser')[0].click()
    await settle()
    expect(deleted).toEqual([[['/s/p1.jsonl'], true]])
  })

  test('until the system says where it goes there is nothing to confirm; one that cannot say is asked for the trash', async () => {
    const said = Promise.withResolvers<boolean>()
    go.overrides.SessionsTrashable = () => said.promise
    app = mount(App, { target: document.body })
    await settle()
    await del('Parser')
    expect(answers('Parser')[0].disabled).toBe(true)
    said.reject(new Error('no answer'))
    await settle()
    expect(question('Parser')).toBe('sidebar.trashOne')
    answers('Parser')[0].click()
    await settle()
    expect(deleted).toEqual([[['/s/p1.jsonl'], false]])
  })
})

test('a tab on another machine comes back there, and is saved as it was', async () => {
  const saved = { host: 'box', cwd: '/srv/app', profile: '', session: '/there/a.jsonl', title: 'There', approval: '', panel: '' }
  go.overrides.RestoreTabs = async () => ({ tabs: [saved], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  const open = vi.fn(async (cwd: string, session: string, profile: string, _approval: string, host: string) => {
    const id = `there-${open.mock.calls.length}`
    go.states[id] = { sessionFile: session }
    return { id, host, cwd, profile, state: go.states[id] }
  })
  go.overrides.OpenTab = open
  go.overrides.SaveTabs = vi.fn(async () => {})
  // The same path is a conversation here too: it is another one, and stays in the list.
  go.overrides.Sessions = async () => [{ file: '/there/a.jsonl', cwd: '/srv/app', title: 'Here', modified: new Date().toISOString(), preview: '', profile: '', family: [] }]
  app = mount(App, { target: document.body })
  await settle()
  expect(open).not.toHaveBeenCalled()
  button(document, 'host.connect')!.click()
  await settle()
  expect(open).toHaveBeenCalledWith('/srv/app', '/there/a.jsonl', '', '', 'box', '', false)
  expect(document.querySelector('.head .path')?.textContent).toContain('box:')
  expect(document.querySelector('nav.side')?.textContent).toContain('Here')
  // A new conversation from it is on that machine too.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
  await settle()
  expect(open).toHaveBeenLastCalledWith('/srv/app', '', '', '', 'box', '', false)
  await new Promise((r) => setTimeout(r, 600))
  const tabs = vi.mocked(go.overrides.SaveTabs).mock.lastCall![0].tabs
  expect(tabs[0]).toMatchObject({ host: 'box', cwd: '/srv/app', session: '/there/a.jsonl' })
})

describe('a conversation another omp has open', () => {
  /** the ids omp says are in use */
  let held: string[] = []
  let calls: unknown[][] = []
  /** the file omp opens for the one asked, when it is another */
  let goesTo: Record<string, string> = {}
  let split: (id: string, asked: string) => Promise<unknown>
  const note = () => document.querySelector<HTMLElement>('.split')
  const press = (name: string) => [...note()!.querySelectorAll('button')].find((b) => b.textContent === name || b.title === name)!.click()
  const draft = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
  const write = (text: string) => {
    draft().value = text
    draft().dispatchEvent(new Event('input', { bubbles: true }))
  }
  const id = (file: string) => file.replace('/s/', '').replace('.jsonl', '')
  const at = (...files: string[]) => ({ tabs: files.map((f) => ({ cwd: '/a', profile: '', session: f, title: f })), active: 0, dropped: [] })

  beforeEach(() => {
    held = ['a']
    calls = []
    goesTo = { '/s/a.jsonl': '/s/copy.jsonl' }
    split = async (_, asked) => (held.includes(id(asked)) ? { of: id(asked), session: 'copy' } : { of: '', session: '' })
    go.overrides.StartupFolders = async () => []
    go.overrides.RestoreTabs = async () => at('/s/a.jsonl')
    go.overrides.OpenTab = async (cwd: string, asked: string, profile: string, approval: string) => {
      started.push([cwd, asked, profile, approval])
      const tab = `tab-${started.length}`
      const file = goesTo[asked] ?? asked
      go.states[tab] = { sessionFile: file, sessionId: id(file) }
      return { id: tab, cwd, profile, state: go.states[tab] }
    }
    go.overrides.SessionSplit = async (...a) => (calls.push(['split', ...a]), split(a[0], a[1]))
    go.overrides.CloseTab = async (tab: string) => void calls.push(['close', tab])
    go.overrides.DiscardCopy = async (...a) => void calls.push(['discard', ...a])
  })
  const show = async () => {
    app = mount(App, { target: document.body })
    await settle()
  }

  test('says so until dismissed', async () => {
    await show()
    expect(calls).toEqual([['split', 'tab-1', '/s/a.jsonl']])
    expect(note()?.textContent).toContain('split.elsewhere')
    press('app.dismiss')
    await settle()
    expect(note()).toBeNull()
    // The copy goes on.
    expect(calls).toHaveLength(1)
    expect(sidebarTabs()).toHaveLength(1)
  })

  test('the conversation asked for: omp is not even asked', async () => {
    goesTo = {}
    await show()
    expect(calls).toEqual([])
    expect(note()).toBeNull()
  })

  test('not in use, an omp that cannot say, one that never answers: the conversation opens with no word of it', async () => {
    for (const answer of [async () => ({ of: '', session: '' }), async () => Promise.reject('Unknown command'), () => new Promise(() => {})]) {
      split = answer
      await show()
      expect(document.querySelector('.user')?.textContent).toContain('hello')
      expect(draft().disabled).toBe(false)
      expect(note()).toBeNull()
      expect(document.querySelector('.toast.error')).toBeNull()
      unmount(app!)
      app = null
      document.body.innerHTML = ''
    }
  })

  test('goes away when the tab goes on to another conversation', async () => {
    await show()
    go.states['tab-1'] = { sessionFile: '/s/new.jsonl', sessionId: 'new' }
    go.emit.frames('tab-1', [{ type: 'agent_end', messages: [] }])
    await settle()
    expect(note()).toBeNull()
  })

  test('found as a tab wakes in a copy, not as it wakes on its own file', async () => {
    goesTo = {}
    go.overrides.RestoreTabs = async () => at('/s/a.jsonl', '/s/b.jsonl')
    await show()
    const items = () => [...document.querySelectorAll<HTMLElement>('.side .tabs .item')]
    items()[1].click()
    await settle()
    go.emit.slept('tab-1')
    items()[0].click()
    await settle()
    go.emit.woke('tab-1', go.states['tab-1'], false, false, '')
    await settle()
    expect(note()).toBeNull()
    expect(calls).toEqual([])
    items()[1].click()
    go.emit.slept('tab-1')
    items()[0].click()
    await settle()
    go.states['tab-1'] = { sessionFile: '/s/copy.jsonl', sessionId: 'copy' }
    go.emit.woke('tab-1', go.states['tab-1'], true, false, '')
    await settle()
    expect(calls).toEqual([['split', 'tab-1', '/s/a.jsonl']])
    expect(note()).not.toBeNull()
  })

  test('try again, still in use: it says so, and the tab stays as it is', async () => {
    await show()
    press('split.retry')
    await settle()
    expect(document.querySelector('.toast.warning')?.textContent).toContain('split.still')
    expect(note()).not.toBeNull()
    expect(calls.map((c) => c[0])).toEqual(['split', 'split'])
  })

  test('try again: the copy ends and is discarded before the conversation opens in its place, with the draft', async () => {
    go.overrides.RestoreTabs = async () => at('/s/a.jsonl', '/s/b.jsonl')
    await show()
    write('half a thought')
    await settle()
    held = []
    goesTo = {}
    calls = []
    const open = go.overrides.OpenTab
    go.overrides.OpenTab = async (...a) => (calls.push(['open', a[1]]), open(...a))
    press('split.retry')
    await settle()
    expect(calls).toEqual([['split', 'tab-1', '/s/a.jsonl'], ['close', 'tab-1'], ['discard', '/s/copy.jsonl', '/s/a.jsonl'], ['open', '/s/a.jsonl']])
    expect(note()).toBeNull()
    expect(document.querySelector('[role=alertdialog], .confirm-close')).toBeNull()
    expect(draft().value).toBe('half a thought')
    expect(document.querySelectorAll('.side .tabs .item')).toHaveLength(2)
    expect(document.querySelectorAll('.side .tabs .item')[0].className).toContain('active')
  })

  test('a copy that could not be discarded is told, and the conversation opens', async () => {
    await show()
    held = []
    goesTo = {}
    go.overrides.DiscardCopy = async () => Promise.reject('no trash')
    press('split.retry')
    await settle()
    expect(started).toHaveLength(2)
    expect(document.querySelector('.toast.error')?.textContent).toContain('worktree.copyKept')
  })

  test('a reply under way in the copy: it asks before it closes', async () => {
    await show()
    go.emit.frames('tab-1', [{ type: 'agent_start' }])
    held = []
    calls = []
    press('split.retry')
    await settle()
    expect(document.body.textContent).toContain('closeTab.reply')
    expect(calls.map((c) => c[0])).toEqual(['split'])
  })

  describe('in another tab here', () => {
    beforeEach(async () => {
      // b is a copy of a that its own tab has; a is asked for, and omp makes a copy of b.
      go.overrides.RestoreTabs = async () => at('/s/b.jsonl', '/s/a.jsonl')
      split = async () => ({ of: 'b', session: 'copy' })
      await show()
      document.querySelectorAll<HTMLElement>('.side .tabs .item')[1].click()
      await settle()
      calls = []
    })

    test('it offers to go there, and the copy closes with its draft taken along', async () => {
      expect(note()?.textContent).toContain('split.inTab')
      expect(note()?.textContent).not.toContain('split.retry')
      write('half a thought')
      await settle()
      press('split.go')
      await settle()
      expect(calls).toEqual([['close', 'tab-2'], ['discard', '/s/copy.jsonl', '/s/a.jsonl']])
      expect(sidebarTabs()).toHaveLength(1)
      expect(draft().value).toBe('half a thought')
    })

    test('with a draft in both, the copy stays open with its own', async () => {
      document.querySelectorAll<HTMLElement>('.side .tabs .item')[0].click()
      await settle()
      write('there')
      await settle()
      document.querySelectorAll<HTMLElement>('.side .tabs .item')[1].click()
      await settle()
      write('here')
      await settle()
      press('split.go')
      await settle()
      expect(calls).toEqual([])
      expect(draft().value).toBe('there')
      expect(document.querySelectorAll('.side .tabs .item')).toHaveLength(2)
    })

    test('that tab closed, it offers to try again', async () => {
      go.overrides.CloseTab = async () => {}
      document.querySelectorAll<HTMLElement>('.side .tabs .item')[0].querySelectorAll<HTMLElement>('.x')[1].click()
      await settle()
      expect(note()?.textContent).toContain('split.retry')
    })
  })
})

describe("the agent's messages", () => {
  let notes: string[]
  let withdrawn: string[]
  let bars: number
  let focused: boolean
  const notify = { enabled: true, done: true, waiting: true, error: true, message: true }
  const told = (id: string, message: string) => [
    { type: 'tool_execution_start', toolCallId: id, toolName: 'pipa_notify', args: { message } },
    { type: 'tool_execution_end', toolCallId: id, toolName: 'pipa_notify', result: { content: [{ type: 'text', text: 'ok' }] }, isError: false },
  ]
  const start = { type: 'agent_start' }
  const ends = [{ type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason: 'stop' }] }, { type: 'session_settled' }]
  const asks = { type: 'extension_ui_request', method: 'select', id: 'r1', title: 'Allow tool: bash', options: ['Approve', 'Deny'], approval: {} }
  const bell = () => document.querySelector('.side .item .told')?.getAttribute('aria-label')
  async function open(settings: object = notify) {
    go.overrides.Preferences = async () => ({ reopenTabs: true, notify: settings })
    go.overrides.RestoreTabs = async () => SAVED
    go.overrides.StartupFolders = async () => []
    go.overrides.WindowFocused = async () => focused
    go.overrides.Notify = async (_tab: string, _title: string, body: string) => void notes.push(body)
    go.overrides.Withdraw = async (tab: string) => void withdrawn.push(tab)
    go.overrides.RequestAttention = async () => void bars++
    app = mount(App, { target: document.body })
    await settle()
  }
  const emit = async (...f: unknown[]) => {
    go.emit.frames('tab-1', f)
    await settle()
  }
  beforeEach(() => {
    notes = []
    withdrawn = []
    bars = 0
    focused = false
  })

  test('the end of the reply keeps the message, all in one batch of frames', async () => {
    await open()
    // The first call takes longer: the order holds.
    let slow = true
    go.overrides.WindowFocused = async () => {
      if (slow) await new Promise((r) => setTimeout(r, 5 + Number((slow = false))))
      return false
    }
    go.emit.frames('tab-1', [start, ...told('c1', 'Deploy\nfailed'), ...ends])
    await new Promise((r) => setTimeout(r, 20))
    await settle()
    expect(notes).toEqual(['Deploy failed', 'Deploy failed\nnotify.done'])
    expect(bell()).toContain('Deploy')
    expect(bars).toBe(0)
    // The end of another reply is about that one.
    await emit(start, ...ends)
    expect(notes.at(-1)).toBe('notify.done')
    expect(bell()).toBeUndefined()
  })

  test('a wait takes its place, and a message does not take that of a wait', async () => {
    await open()
    await emit(start, ...told('c1', 'A'), asks)
    expect(notes).toEqual(['A', 'notify.approval {"what":"bash"}'])
    expect(bell()).toBeUndefined()
    await emit(...told('c2', 'B'))
    expect(notes).toHaveLength(2)
    expect(bell()).toBeUndefined()
  })

  test('looking at the tab clears it; looked at already, it shows nowhere else', async () => {
    await open()
    await emit(start, ...told('c1', 'A'))
    expect(bell()).toContain('A')
    focused = true
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(bell()).toBeUndefined()
    expect(withdrawn).toEqual(['tab-1'])
    await emit(...told('c2', 'B'))
    expect(notes).toEqual(['A'])
    expect(bell()).toBeUndefined()
  })

  test('off, it does not notify, nor does the end tell it', async () => {
    await open({ ...notify, message: false })
    await emit(start, ...told('c1', 'A'), ...ends)
    expect(notes).toEqual(['notify.done'])
  })

  test('a long one is cut in the notification, and whole in the conversation', async () => {
    await open()
    const long = 'x'.repeat(300)
    await emit({ type: 'message_end', messageId: 'm1', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'c2', name: 'pipa_notify', arguments: { message: long } }], timestamp: 9 } }, ...told('c2', long))
    expect(notes.at(-1)).toBe('x'.repeat(160) + '…')
    expect(document.querySelector('.notice .text')?.textContent).toBe(long)
  })

  describe('the end of a /tan', () => {
    const DONE = 'notify.tan.done {"work":"look"}'
    const cards = () => [...document.querySelectorAll('.center .tan')].map((c) => [c.querySelector('.vis')!.textContent, c.querySelector('.count')!.textContent])
    const runs = [...tan.frames(tan.dispatched('A', 'look')), tan.output('A'), tan.lifecycle('A', 'started'), tan.progress('A', 'look')]
    const over = [tan.lifecycle('A', 'completed'), ...tan.frames(tan.ended('A', 'look', 'Fine.'))]

    test('is told with what was asked, and the conversation is not said to have ended', async () => {
      await open()
      await emit(...runs)
      expect(cards()).toEqual([['look', 'tan.running']])
      expect(document.querySelector('.center .note.command')).toBeNull()
      await emit(...over)
      expect(notes).toEqual([DONE])
      expect(bell()).toBe(DONE)
      expect(document.querySelector('.side .item.active .sub')?.textContent).not.toContain('phase.done')
      expect(cards()).toEqual([['look', 'tan.done']])
      // Seen, it goes.
      focused = true
      window.dispatchEvent(new Event('focus'))
      await settle()
      expect(bell()).toBeUndefined()
    })

    test('during a reply it is told at once, and stays over the end of the reply', async () => {
      await open()
      await emit(start, tan.output('A'), tan.lifecycle('A', 'started'), tan.progress('A', 'look'), ...tan.says('A', 'Fine.'), tan.lifecycle('A', 'completed'))
      expect(notes).toEqual([DONE])
      expect(cards()).toEqual([['look', 'tan.done']])
      // What it said last shows before omp gives the report.
      document.querySelector<HTMLElement>('.center .tan .head')!.click()
      await settle()
      expect(document.querySelector('.center .tan .said')?.textContent).toContain('Fine.')
      await emit(ends[0], ...tan.frames(tan.dispatched('A', 'look')), ...tan.frames(tan.ended('A', 'look', 'Fine. Whole.')), ends[1])
      expect(notes).toEqual([DONE, `${DONE}\nnotify.done`])
      expect(cards()).toHaveLength(1)
      expect(document.querySelector('.center .tan .said')?.textContent).toContain('Whole.')
    })

    test('after the reply it keeps how the conversation stands; during a wait, only the bell has it', async () => {
      await open()
      await emit(start, ...runs, ...ends, ...over)
      expect(notes).toEqual(['notify.done', `${DONE}\nnotify.done`])
      expect(document.querySelector('.side .item.active .sub')?.textContent).toContain('phase.done')
      await emit(start, asks, tan.lifecycle('B', 'started'), tan.progress('B', 'more'), tan.lifecycle('B', 'failed'))
      expect(notes).toHaveLength(3)
      expect(notes.at(-1)).toContain('notify.approval')
      expect(bell()).toBe(`${DONE}\nnotify.tan.failed {"work":"more"}`)
    })

    test('closing the tab while it runs asks first', async () => {
      await open()
      await emit(...runs)
      const closed = vi.fn(async () => {})
      go.overrides.CloseTab = closed
      document.querySelector<HTMLElement>('.side .tabs .item.active')!.querySelectorAll<HTMLElement>('.x')[1].click()
      await settle()
      expect(closed).not.toHaveBeenCalled()
      expect(document.body.textContent).toContain('closeTab.subagents')
    })
  })

  test('a conversation read again shows the message and notifies nothing', async () => {
    go.overrides.Messages = async () => [
      { role: 'user', content: 'hello', timestamp: 1 },
      { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'pipa_notify', arguments: { message: '<b>Deploy</b> failed' } }], stopReason: 'toolUse', timestamp: 2 },
      { role: 'toolResult', toolCallId: 'c1', toolName: 'pipa_notify', content: [{ type: 'text', text: 'ok' }], isError: false, timestamp: 3 },
    ]
    await open()
    expect(document.querySelector('.notice .text')?.textContent).toBe('<b>Deploy</b> failed')
    expect(document.querySelector('.notice button')).toBeNull()
    expect(notes).toEqual([])
    expect(bell()).toBeUndefined()
  })
})

describe('what is scheduled in a conversation', () => {
  const at = Date.now() + 3_600_000
  const sched = (more: object = {}) => ({ id: 'x1', file: '/s/b.jsonl', prompt: 'Look at the deploy', every: 10, daily: '', next: at, paused: '', due: false, ...more })
  const text = (notifies: boolean) => `## Scheduled Run\n\npipa sent this.${notifies ? ' Call `pipa_notify` only if it is worth it.' : ''}\n\n### Request\n\nLook at the deploy`
  const GOAL = { enabled: true, mode: 'active', goal: { id: 'g', objective: 'Ship', status: 'active', tokensUsed: 1, timeUsedSeconds: 1 } }
  const start = { type: 'agent_start' }
  const says = (t: string) => ({ type: 'message_start', messageId: `u${t.length}`, message: { role: 'user', content: t, timestamp: 7 } })
  const ends = (stopReason = 'stop') => [{ type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason, errorMessage: 'boom' }] }, { type: 'prompt_result', status: 'completed', sessionSettled: true }, { type: 'session_settled' }]
  const notify = { enabled: true, done: true, waiting: true, error: true, message: true }
  let calls: string[]
  let notes: string[]
  let paused: string
  let held: boolean
  const items = () => [...document.querySelectorAll<HTMLElement>('.side .tabs .item')]
  const draft = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
  const names = () => items().map((e) => e.querySelector('.head-row .ellipsis')?.textContent?.trim())
  const clock = (i: number) => items()[i].querySelector('.sched')?.getAttribute('aria-label')
  const ran = () => calls.filter((c) => c.startsWith('run'))
  async function tell(...list: unknown[]) {
    go.emit.schedules(list)
    await settle()
  }
  /** Two reopened tabs, the first on show; woken shows the second a moment, so that it has its omp. */
  async function show(woken: boolean) {
    calls = []
    notes = []
    paused = ''
    held = false
    const o = go.overrides
    o.Preferences = async () => ({ reopenTabs: true, notify })
    o.RestoreTabs = async () => ({ tabs: [{ cwd: '/a', profile: '', session: '/s/a.jsonl', title: 'Alpha' }, { cwd: '/b', profile: 'work', session: '/s/b.jsonl', title: 'Beta', approval: 'write' }], active: 0, dropped: [] })
    o.StartupFolders = async () => []
    o.Schedules = async () => []
    o.RunSchedule = async (tab: string, id: string) => (calls.push(`run ${tab} ${id}`), true)
    o.EndSchedule = async (id: string, how: string) => (calls.push(`end ${id} ${how}`), paused)
    o.SessionHeld = async (file: string) => (calls.push(`held ${file}`), held)
    o.WakeTab = async (tab: string) => void calls.push(`wake ${tab}`)
    o.Notify = async (_tab: string, _title: string, body: string) => void notes.push(body)
    o.WindowFocused = async () => false
    app = mount(App, { target: document.body })
    await settle()
    if (woken) {
      items()[1].click()
      await settle()
      items()[0].click()
      await settle()
    }
  }
  const type = (t: string) => {
    draft().value = t
    draft().dispatchEvent(new InputEvent('input', { bubbles: true }))
  }

  test('runs in the tab that has it without showing it, once, and leaves the composer alone', async () => {
    await show(true)
    type('my draft')
    await tell(sched({ due: true }))
    expect(ran()).toEqual(['run tab-2 x1'])
    // The same news again, and then it moved on.
    await tell(sched({ due: true }))
    await tell(sched())
    expect(ran()).toHaveLength(1)
    expect(draft().value).toBe('my draft')
    expect(items()[0].classList).toContain('active')
    go.emit.frames('tab-2', [start, says(text(true)), ...ends()])
    await settle()
    expect(calls.at(-1)).toBe('end x1 done')
    expect(notes).toEqual([])
    // Its time comes again.
    await tell(sched({ due: true }))
    expect(ran()).toHaveLength(2)
  })

  test('a reopened tab gets its omp behind the one on show, with nothing over it, and the user can open others meanwhile', async () => {
    await show(false)
    let ready = () => {}
    const open = go.overrides.OpenTab as (...a: string[]) => Promise<unknown>
    go.overrides.OpenTab = (async (...a: string[]) => {
      if (a[1] === '/s/b.jsonl') await new Promise<void>((r) => (ready = r))
      return open(...a)
    }) as never
    await tell(sched({ due: true }))
    expect(calls).toEqual(['held /s/b.jsonl'])
    expect(document.querySelector('.opening')).toBeNull()
    // Looked at while it starts: the window waits for that one, and no second omp starts.
    items()[1].click()
    await settle()
    expect(document.querySelector('.opening')).not.toBeNull()
    items()[0].click()
    await settle()
    expect(document.querySelector('.opening')).toBeNull()
    ready()
    await settle()
    expect(started.filter((s) => s[1] === '/s/b.jsonl')).toEqual([['/b', '/s/b.jsonl', 'work', 'write']])
    expect(ran()).toEqual([`run tab-${started.length} x1`])
    expect(items()[0].classList).toContain('active')
    expect(names()).toHaveLength(2)
  })

  test('a tab that sleeps wakes for it, and only for it', async () => {
    await show(true)
    go.emit.slept('tab-2')
    await settle()
    await tell(sched())
    expect(calls).toEqual([])
    await tell(sched({ due: true }))
    expect(calls).toEqual(['held /s/b.jsonl', 'wake tab-2'])
    go.emit.woke('tab-2', go.states['tab-2'], false, false, '')
    await settle()
    expect(ran()).toEqual(['run tab-2 x1'])
    expect(items()[0].classList).toContain('active')
  })

  test('open in another omp, it is not opened: it pauses, and says so once', async () => {
    await show(false)
    held = true
    paused = 'held'
    await tell(sched({ due: true }))
    await tell(sched({ due: true }))
    expect(calls).toEqual(['held /s/b.jsonl', 'end x1 held'])
    expect(started).toHaveLength(1)
    expect(notes).toEqual(['schedule.why.held'])
    await tell(sched({ paused: 'held' }))
    expect(clock(1)).toContain('schedule.paused')
  })

  test.each([
    ['a reply', [start], ends()],
    ['a request', [{ type: 'extension_ui_request', method: 'confirm', id: 'c1', title: 'Sure?' }], [{ type: 'extension_ui_request', method: 'cancel', id: 'c2', targetId: 'c1' }]],
    ['a /tan', [tan.lifecycle('A', 'started'), tan.progress('A', 'look')], [tan.lifecycle('A', 'completed'), ...tan.frames(tan.dispatched('A', 'look')), ...tan.frames(tan.ended('A', 'look', 'Fine.'))]],
    ['a queued message', [{ type: 'queue_update', steering: [], followUp: ['later'] }], [{ type: 'queue_update', steering: [], followUp: [] }]],
    ['a loop', [{ type: 'loop_updated', loop: { state: 'running' } }], [{ type: 'loop_updated', loop: null }]],
    ['a goal', [{ type: 'goal_updated', goal: GOAL.goal, state: GOAL }], [{ type: 'goal_updated', goal: null, state: null }]],
  ])('waits for %s to end', async (what, busy, over) => {
    await show(true)
    const was = go.states['tab-2'] as object
    if (what === 'a goal') go.states['tab-2'] = { ...was, goal: GOAL }
    go.emit.frames('tab-2', busy)
    await settle()
    await tell(sched({ due: true }))
    expect(ran()).toEqual([])
    go.states['tab-2'] = was
    go.emit.frames('tab-2', over)
    await settle()
    expect(ran()).toEqual(['run tab-2 x1'])
  })

  test('the end is quiet unless the agent notified, could not have, or the user joined in', async () => {
    await show(true)
    const turn = async (...frames: unknown[]) => {
      await tell(sched({ due: true }))
      await tell(sched())
      notes = []
      go.emit.frames('tab-2', [start, ...frames, ...ends()])
      await settle()
      return notes
    }
    const told = [
      { type: 'tool_execution_start', toolCallId: 'n1', toolName: 'pipa_notify', args: { message: 'It failed' } },
      { type: 'tool_execution_end', toolCallId: 'n1', toolName: 'pipa_notify', result: { content: [] }, isError: false },
    ]
    expect(await turn(says(text(true)))).toEqual([])
    expect(await turn(says(text(true)), ...told)).toEqual(['It failed', 'It failed\nnotify.done'])
    expect(await turn(says(text(false)))).toEqual(['notify.done'])
    expect(await turn(says(text(true)), says('and the logs?'))).toEqual(['notify.done'])
    expect(await turn(says(text(true)), { type: 'message_start', message: { role: 'custom', customType: 'btw-inject', attribution: 'user', content: 'and this', timestamp: 8 } })).toEqual(['notify.done'])
    // A wait is told as ever; and the next turn, of the user's, ends as any.
    expect(await turn(says(text(true)), { type: 'extension_ui_request', method: 'select', id: 'r1', title: 'Allow tool: bash', options: ['Approve'], approval: {} })).toEqual(['notify.approval {"what":"bash"}'])
  })

  test('a failure is told and counted; the one that pauses it is told last', async () => {
    await show(true)
    paused = 'failures'
    await tell(sched({ due: true }))
    go.emit.frames('tab-2', [start, says(text(true)), ...ends('error')])
    await settle()
    expect(calls.at(-1)).toBe('end x1 failed')
    expect(notes).toEqual(['notify.error {"error":"boom"}', 'schedule.why.failures'])
    // One the user stopped counts for nothing.
    await tell(sched())
    await tell(sched({ due: true }))
    go.emit.frames('tab-2', [start, says(text(true)), ...ends('aborted')])
    await settle()
    expect(calls.at(-1)).toBe('run tab-2 x1')
  })

  test('one omp refuses is told, and the tab is free again', async () => {
    await show(true)
    paused = 'unsent'
    go.overrides.RunSchedule = async () => Promise.reject('no API key')
    await tell(sched({ due: true, every: 0 }))
    expect(calls).toEqual(['end x1 unsent'])
    expect(notes).toEqual(['schedule.why.unsent'])
    items()[1].click()
    await settle()
    expect(document.querySelector('.stop')).toBeNull()
    expect(document.querySelector('.center')?.textContent).toContain('no API key')
  })

  test('one that could not go out just now is tried again, and is no failure', async () => {
    await show(true)
    const later: (() => void)[] = []
    const real = globalThis.setTimeout
    const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => (ms === 5000 && fn.toString().includes('seen') ? later.push(fn) : real(fn, ms))) as never)
    try {
      let there = false
      go.overrides.RunSchedule = async (tab: string) => (calls.push(`run ${tab}`), there)
      await tell(sched({ due: true }))
      expect(calls).toEqual(['run tab-2'])
      expect(later).toHaveLength(1)
      there = true
      later[0]()
      await settle()
      expect(calls).toEqual(['run tab-2', 'run tab-2'])
      expect(notes).toEqual([])
    } finally {
      timers.mockRestore()
    }
  })

  test('late as pipa starts, it goes out once the conversation on show is read', async () => {
    let read = () => {}
    go.overrides.Messages = () => new Promise((r) => (read = () => r([{ role: 'user', content: 'before', timestamp: 1 }])))
    await show(false)
    await tell(sched({ file: '/s/a.jsonl', due: true }))
    expect(ran()).toEqual([])
    read()
    await settle()
    expect(ran()).toEqual(['run tab-1 x1'])
    expect(document.querySelector('.center')?.textContent).toContain('before')
  })

  test('a tab closed as it starts behind, and reopened, waits for that omp to end', async () => {
    await show(false)
    let ready = () => {}
    const open = go.overrides.OpenTab as (...a: string[]) => Promise<unknown>
    go.overrides.OpenTab = (async (...a: string[]) => {
      calls.push(`open ${a[1]}`)
      if (started.length === 1) await new Promise<void>((r) => (ready = r))
      return open(...a)
    }) as never
    go.overrides.CloseTab = async (id: string) => void calls.push(`close ${id}`)
    await tell(sched({ due: true }))
    items()[1].querySelectorAll<HTMLElement>('.x')[1].click()
    await settle()
    ;[...document.querySelectorAll<HTMLElement>('.buttons button')].find((b) => b.textContent !== 'closeTab.stay')!.click()
    await settle()
    expect(names()).toHaveLength(1)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'T', ctrlKey: true, shiftKey: true }))
    await settle()
    expect(names()).toHaveLength(2)
    ready()
    await settle()
    expect(calls.filter((c) => /^(open|close) /.test(c))).toEqual(['open /s/b.jsonl', 'close saved-1', 'close tab-2', 'open /s/b.jsonl'])
  })

  test('the tab it is on is a copy, its note dismissed or not: it pauses', async () => {
    go.overrides.SessionSplit = async () => ({ of: 'orig', session: 'copy' })
    await show(false)
    go.states['tab-1'] = { sessionFile: '/s/copy.jsonl', sessionId: 'copy' }
    go.overrides.OpenTab = async (cwd: string, _: string, profile: string) => ({ id: 'tab-9', cwd, profile, state: (go.states['tab-9'] = { sessionFile: '/s/copy.jsonl', sessionId: 'copy' }) })
    items()[1].click()
    await settle()
    document.querySelector<HTMLElement>('.split .x')!.click()
    await settle()
    expect(document.querySelector('.split')).toBeNull()
    paused = 'held'
    await tell(sched({ due: true }))
    expect(calls).toEqual(['end x1 held'])
    expect(document.querySelector('.center')?.textContent).toContain('schedule.why.held')
  })

  test('the chip has the message and what to do with it; closing the tab says that it stops', async () => {
    await show(true)
    const asked: string[] = []
    for (const m of ['RunScheduleNow', 'PauseSchedule', 'ResumeSchedule', 'CancelSchedule']) go.overrides[m] = async (id: string) => void asked.push(`${m} ${id}`)
    await tell(sched({ file: '/s/a.jsonl' }))
    const chip = () => document.querySelector<HTMLElement>('.sched .chip')
    const press = async (key: string) => {
      chip()!.click()
      await settle()
      expect(document.querySelector('.sched .menu .prompt')?.textContent).toBe('Look at the deploy')
      ;[...document.querySelectorAll<HTMLElement>('.sched .menu button')].find((b) => b.textContent === key)!.click()
      await settle()
      expect(document.querySelector('.sched .menu')).toBeNull()
    }
    await press('schedule.runNow')
    await press('schedule.pause')
    await tell(sched({ file: '/s/a.jsonl', paused: 'user' }))
    expect(chip()!.textContent).toContain('schedule.paused')
    await press('schedule.resume')
    await press('schedule.cancel')
    expect(asked).toEqual(['RunScheduleNow x1', 'PauseSchedule x1', 'ResumeSchedule x1', 'CancelSchedule x1'])

    const close = () => items()[0].querySelectorAll<HTMLElement>('.x')[1].click()
    await tell(sched({ file: '/s/a.jsonl' }))
    close()
    await settle()
    expect(document.querySelector('.note')?.textContent).toContain('closeTab.schedule')
    ;[...document.querySelectorAll<HTMLElement>('dialog button, .buttons button')].find((b) => b.textContent === 'closeTab.stay')!.click()
    await settle()
    // Paused, or gone, it closes at once.
    await tell()
    expect(chip()).toBeNull()
    close()
    await settle()
    expect(names()).toHaveLength(1)
  })

  test('in the conversation, only the message shows, marked; read again too', async () => {
    go.overrides.Messages = async () => [{ role: 'user', content: [{ type: 'text', text: text(true) }], timestamp: 1 }]
    await show(false)
    const user = document.querySelector('.user')!
    expect(user.querySelector('.scheduled')?.textContent).toBe('message.scheduled')
    expect(user.textContent).toContain('Look at the deploy')
    expect(user.textContent).not.toContain('pipa sent this')
  })
})

// @vitest-environment happy-dom
// A conversation on another machine, in the window: opened from the form, back
// after a restart, and stopped by a lost connection.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const emit = { sessions: (_l: unknown) => {}, closed: (_tab: string, _reason: string) => {}, asked: (_q: unknown) => {}, over: (_id: number) => {}, frames: (_tab: string, _frames: unknown[]) => {}, gateway: (_tabs: string[], _up: boolean, _detail: string) => {}, restarted: (_tab: string, _state: unknown, _fresh: boolean) => {} }
  return { overrides, svc, emit }
})
vi.mock('./lib/bridge', async (original) => {
  const off = () => () => {}
  const names = Object.keys(await original<Record<string, unknown>>())
  return {
    ...Object.fromEntries(names.filter((n) => n.startsWith('on')).map((n) => [n, off])),
    svc: go.svc,
    call: async (_tab: string, command: string) => (command === 'get_state' ? { sessionFile: '/r/a.jsonl', fastModeSupported: true, fastModeEnabled: true, fastModeActive: true, slowModeSupported: true, slowModeEnabled: true } : null),
    respond: async () => {},
    onClosed: (fn: (tab: string, reason: string) => void) => {
      go.emit.closed = fn
      return () => {}
    },
    onRestarted: (fn: (tab: string, state: unknown, fresh: boolean) => void) => {
      go.emit.restarted = fn
      return () => {}
    },
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.emit.frames = fn
      return () => {}
    },
    onGateway: (fn: (tabs: string[], up: boolean, detail: string) => void) => {
      go.emit.gateway = fn
      return () => {}
    },
    onSSHQuestion: (asked: (q: unknown) => void, over: (id: number) => void) => {
      go.emit.asked = asked
      go.emit.over = over
      return () => {}
    },
    onHostSessions: (fn: (l: unknown) => void) => {
      go.emit.sessions = fn
      return () => {}
    },
    errorText: (e: unknown) => String(e),
  }
})

import App from './App.svelte'
import { setLocale } from './lib/i18n.svelte'

let app: Record<string, unknown> | null = null
let opened: string[][] = []

beforeEach(() => {
  setLocale('en')
  opened = []
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ home: '/home/me' })
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true } })
  go.overrides.SSHHosts = async () => ['box', 'build']
  go.overrides.OpenTab = async (...args: string[]) => {
    opened.push(args)
    return { id: `tab-${opened.length}`, host: args[4], accounts: args[5], cwd: args[0].replace('~', '/home/there'), profile: args[2], state: { sessionFile: args[1] || '/r/a.jsonl' } }
  }
  // A folder there without conversations: it opens on a new one.
  go.overrides.OpenHostFolder = async (cwd: string, profile: string, host: string, accounts: string) => go.overrides.OpenTab(cwd, '', profile, '', host, accounts, false)
  go.overrides.Messages = async () => [{ role: 'user', content: 'what came before', timestamp: 1 }]
  go.overrides.StartOmpUpdates = async () => ({ disabled: false, running: '', target: '', last: null })
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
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
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!
const page = () => document.body.textContent ?? ''
function type(label: string, value: string) {
  const input = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!.querySelector('input')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
  return input
}

async function openForm() {
  app = mount(App, { target: document.body })
  await settle()
  button('On another machine…').click()
  await settle()
}

test('the form opens a conversation there, in the folder given', async () => {
  await openForm()
  button('Connect').click()
  await settle()
  // Nothing typed: said, and nothing opened.
  expect(document.querySelector('[role=alert]')?.textContent).toContain('ssh config')
  expect(opened).toEqual([])
  button('box').click()
  type('Folder on that machine', 'src/app')
  button('Connect').click()
  await settle()
  expect(document.querySelector('[role=alert]')?.textContent).toContain('starting with')
  type('Folder on that machine', ' ~ ')
  button('Connect').click()
  await settle()
  expect(opened).toEqual([['~', '', '', '', 'box', '', false]])
  expect(document.querySelector('textarea')).toBeTruthy()
})

test('a failed connection says what to do, and the form comes back as it was', async () => {
  go.overrides.OpenTab = async () => {
    throw new Error('host(folder): sh: cd: no such directory')
  }
  await openForm()
  type('Machine', 'me@box')
  type('Folder on that machine', "~/it's here")
  button('Connect').click()
  await settle()
  expect(document.querySelector('.err')?.textContent).toBe("The folder ~/it's here could not be opened on me@box. Check its path and permissions there.\n\nsh: cd: no such directory")
  button('On another machine…').click()
  await settle()
  expect([...document.querySelectorAll<HTMLInputElement>('form input')].map((i) => i.value)).toEqual(['me@box', "~/it's here", ''])
})

test('no login here is offered for a machine without a model', async () => {
  go.overrides.OpenTab = async () => {
    throw new Error('host(model): Error: No default model selected. Use /login')
  }
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  expect(page()).toContain('log in to an account with /login')
  expect(button('Log in to an account')).toBeUndefined()
})

test('a connection in progress can be cancelled, which is no error', async () => {
  let fail = (_: Error) => {}
  go.overrides.OpenTab = () => new Promise((_, reject) => (fail = reject))
  go.overrides.CancelOpen = async () => fail(new Error('host(cancelled): context canceled'))
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  expect(document.querySelector('.opening')?.textContent).toContain('Connecting to box…')
  button('Cancel').click()
  await settle()
  expect(document.querySelector('.opening')).toBeNull()
  expect(document.querySelector('.err')).toBeNull()
})

test('a recent folder there opens there', async () => {
  go.overrides.RecentProjects = async () => [
    { host: 'box', dir: '/srv/app', profile: 'work' },
    { host: '', dir: '/srv/app', profile: '' },
  ]
  app = mount(App, { target: document.body })
  await settle()
  const rows = [...document.querySelectorAll<HTMLButtonElement>('.proj')]
  expect(rows.map((r) => r.querySelector('.ellipsis')?.textContent)).toEqual(['box:/srv/app', '/srv/app'])
  rows[0].click()
  await settle()
  expect(opened).toEqual([['/srv/app', '', 'work', '', 'box', '', false]])
})

test('a tab back on another machine connects only when asked', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [{ host: 'box', cwd: '/srv/app', profile: '', session: '/r/a.jsonl', title: 'Old one' }], active: 0, dropped: [] })
  let refuse = true
  const open = go.overrides.OpenTab
  go.overrides.OpenTab = async (...args: string[]) => {
    if (refuse) throw new Error('host(unreachable): ssh: connect to host box port 22: Connection refused')
    return open(...args)
  }
  app = mount(App, { target: document.body })
  await settle()
  expect(page()).toContain('This conversation is on box.')
  expect(document.querySelector('.away [role=alert]')).toBeNull()
  button('Connect').click()
  await settle()
  expect(document.querySelector('.away [role=alert]')?.textContent).toContain('Could not connect to box.')
  refuse = false
  button('Connect').click()
  await settle()
  expect(opened).toEqual([['/srv/app', '/r/a.jsonl', '', '', 'box', '', false]])
  expect(page()).toContain('what came before')
})

test('a lost connection keeps the conversation, and says omp may be running', async () => {
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  go.emit.closed('tab-1', 'host(lost): Timeout, server box not responding.')
  await settle()
  expect(page()).toContain('The connection to box was lost.')
  expect(page()).toContain('omp may still be running there')
  expect(page()).toContain('Timeout, server box not responding.')
  expect(button('Reopen')).toBeUndefined()
  expect(document.querySelector('textarea')?.disabled).toBe(true)
})

test('what ssh asks shows in its words, one at a time, and only the answer goes back', async () => {
  const answers: unknown[][] = []
  go.overrides.OpenTab = () => new Promise(() => {})
  go.overrides.AnswerSSH = async (...args: unknown[]) => void answers.push(args)
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  const text = "The authenticity of host 'box (10.0.0.2)' can't be established.\nED25519 key fingerprint is SHA256:abc/def.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? "
  go.emit.asked({ id: 1, host: 'box', kind: 'key', text, again: false })
  go.emit.asked({ id: 2, host: 'box', kind: 'password', text: "me@box's password: ", again: true })
  await settle()
  const shown = () => document.querySelector('[role=alertdialog]')!
  expect(shown().querySelector('pre')?.textContent).toBe("The authenticity of host 'box (10.0.0.2)' can't be established.\nED25519 key fingerprint is SHA256:abc/def.")
  // Enter by reflex trusts nobody.
  expect(document.activeElement?.textContent).toBe('Cancel')
  button('Trust and connect').click()
  await settle()
  const input = shown().querySelector('input')!
  expect([input.type, document.activeElement === input]).toEqual(['password', true])
  expect(shown().textContent).toContain('not accepted')
  input.value = 'hunter2'
  shown().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
  await settle()
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
  expect(input.value).toBe('')
  // Cancelled, and taken back by ssh.
  go.emit.asked({ id: 3, host: 'box', kind: 'passphrase', text: "Enter passphrase for key 'k': ", again: false })
  await settle()
  ;[...shown().querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click()
  await settle()
  go.emit.asked({ id: 4, host: 'box', kind: 'secret', text: 'Code: ', again: false })
  await settle()
  go.emit.over(4)
  await settle()
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
  expect(answers).toEqual([
    [1, 'yes', true],
    [2, 'hunter2', true],
    [3, '', false],
  ])
})

const radios = () => [...document.querySelectorAll<HTMLInputElement>('input[type=radio]')]
const chosen = () => radios().find((r) => r.checked)?.value
const LENT = async () => ({ here: true, last: { build: 'here' } })

test('the accounts here are offered where they can be used, and come back as chosen for each machine', async () => {
  await openForm()
  expect(radios()).toEqual([])
  button('Cancel').click()
  await settle()
  go.overrides.HostAccounts = LENT
  button('On another machine…').click()
  await settle()
  expect(radios().map((r) => r.value)).toEqual(['', 'here'])
  expect(chosen()).toBe('')
  expect(page()).not.toContain('no credential goes there')
  type('Machine', 'build')
  expect(chosen()).toBe('here')
  expect(page()).toContain('no credential goes there')
  type('Machine', 'box')
  expect(chosen()).toBe('')
  radios()[1].click()
  flushSync()
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  expect(opened).toEqual([['/srv', '', '', '', 'box', 'here', false]])
  expect(document.querySelector('.head .path')?.textContent).toContain('accounts here')
  // A new conversation from it, too.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true, cancelable: true }))
  await settle()
  expect(opened[1]).toEqual(['/srv', '', '', '', 'box', 'here', false])
})

test('each omp profile here has accounts of its own to choose', async () => {
  go.overrides.HostAccounts = LENT
  go.overrides.Profiles = async () => [{ name: '' }, { name: 'work' }]
  await openForm()
  expect(radios().map((r) => r.value)).toEqual(['', 'here', 'here:work'])
  expect(page()).toContain("This machine's, profile work")
})

async function openLent(accounts: string) {
  go.overrides.HostAccounts = async () => ({ here: true, last: accounts ? { box: accounts } : {} })
  go.overrides.RecentProjects = async () => [{ host: 'box', dir: '/srv/app', profile: '' }]
  go.overrides.SaveTabs = vi.fn(async () => {})
  app = mount(App, { target: document.body })
  await settle()
  document.querySelector<HTMLButtonElement>('.proj')!.click()
  await settle()
}
const failed = (errorMessage: string) => [
  { type: 'message_start', message: { role: 'assistant', content: [], timestamp: 2 } },
  { type: 'message_end', message: { role: 'assistant', content: [], stopReason: 'error', errorMessage, timestamp: 2 } },
]

test('trouble with the accounts here is said to be here, and Fast and Slow are not offered', async () => {
  await openLent('here:work')
  expect(opened).toEqual([['/srv/app', '', '', '', 'box', 'here:work', false]])
  expect(document.querySelector('.bar .fast')).toBeNull()
  expect(document.querySelector('.bar .slow')).toBeNull()
  go.emit.frames('tab-1', failed('401 Your authentication token has expired.'))
  await settle()
  expect(page()).toContain('401 Your authentication token has expired.')
  expect(page()).toContain('the trouble is with the account here, not with box')
  go.emit.frames('tab-1', failed('websocket closed (1006)'))
  await settle()
  expect(page()).toContain('the trouble is not on box')
  go.emit.gateway(['tab-9'], true, '')
  await settle()
  expect(page()).not.toContain('stopped and is back')
  go.emit.gateway(['tab-1'], true, '')
  await settle()
  expect(page()).toContain('stopped and is back')
  go.emit.gateway(['tab-1'], false, 'omp auth-gateway ended: exit status 1')
  await settle()
  expect(page()).toContain('The trouble is here, not on box')
  expect(page()).toContain('omp auth-gateway ended: exit status 1')
  // Saved with its accounts, for the next start.
  await new Promise((r) => setTimeout(r, 600))
  expect(vi.mocked(go.overrides.SaveTabs).mock.lastCall![0]).toMatchObject({ tabs: [{ host: 'box', accounts: 'here:work' }] })
})

test("with the machine's own accounts, its errors stay its own and Fast shows", async () => {
  await openLent('')
  expect(document.querySelector('.bar .fast')).toBeTruthy()
  go.emit.frames('tab-1', failed('401 expired'))
  await settle()
  expect(page()).toContain('401 expired')
  expect(page()).not.toContain('accounts of this machine')
  expect(page()).not.toContain('accounts here')
})

test('a tab back on another machine connects with the accounts it had', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [{ host: 'box', accounts: 'here', cwd: '/srv/app', profile: '', session: '/r/a.jsonl', title: 'Old one' }], active: 0, dropped: [] })
  app = mount(App, { target: document.body })
  await settle()
  button('Connect').click()
  await settle()
  expect(opened).toEqual([['/srv/app', '/r/a.jsonl', '', '', 'box', 'here', false]])
})

test.each([
  ['accounts', 'The trouble is here, not on box'],
  ['noaccounts', 'Log in to one in Settings > Accounts'],
  ['tunnel', 'AllowTcpForwarding'],
  ['exposed', 'GatewayPorts'],
])('%s says what to do', async (reason, text) => {
  go.overrides.HostAccounts = LENT
  go.overrides.OpenTab = async () => {
    throw new Error(`host(${reason}): what ssh said`)
  }
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  radios()[1].click()
  button('Connect').click()
  await settle()
  expect(document.querySelector('.err')?.textContent).toContain(text)
  expect(document.querySelector('.err')?.textContent).toContain('what ssh said')
  // Tried again, the choice is there.
  button('On another machine…').click()
  await settle()
  expect(chosen()).toBe('here')
})

async function dropped(reason = 'host(lost): Timeout, server box not responding.') {
  await openForm()
  type('Machine', 'box')
  type('Folder on that machine', '/srv')
  button('Connect').click()
  await settle()
  const composer = document.querySelector('textarea')!
  composer.value = 'half a thought'
  composer.dispatchEvent(new Event('input', { bubbles: true }))
  go.emit.frames('tab-1', [
    { type: 'agent_start' },
    { type: 'message_start', message: { role: 'user', content: 'go', timestamp: 5 } },
    { type: 'message_end', message: { role: 'user', content: 'go', timestamp: 5 } },
    { type: 'message_start', message: { role: 'assistant', content: [{ type: 'text', text: 'half a rep' }], timestamp: 6 } },
    { type: 'queue_update', steering: ['given to the agent'], followUp: ['never given'] },
  ])
  await settle()
  go.emit.closed('tab-1', reason)
  await settle()
}
const MSG = (role: string, text: string, timestamp: number, more = {}) => ({ role, content: [{ type: 'text', text }], timestamp, ...more })
const ENTRIES = (...of: [string, number, string?][]) => async () => ({ entries: of.map(([role, msgTime, open], i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : '', type: 'message', time: '', role, msgTime, open })), leafId: `e${of.length - 1}` })
const times = (text: string) => page().split(text).length - 1

test('a tab connects again only when asked, keeps the draft and what is on screen, and says what was interrupted', async () => {
  const asked: unknown[][] = []
  let finish = () => {}
  go.overrides.ReconnectTab = (...args) => new Promise<void>((resolve) => (asked.push(args), (finish = resolve)))
  await dropped()
  expect(asked).toEqual([])
  button('Reconnect').click()
  await settle()
  expect(asked).toEqual([['tab-1', '', false]])
  expect(page()).toContain('Connecting to box…')
  expect(page()).toContain('half a rep')
  go.overrides.Messages = async () => [MSG('user', 'go', 5), MSG('user', 'given to the agent', 7)]
  go.overrides.Entries = ENTRIES(['user', 5], ['user', 7], ['assistant', 8, 'cut'])
  go.emit.restarted('tab-1', { sessionFile: '/r/a.jsonl' }, false)
  finish()
  await settle()
  expect(page()).toContain('Connected to box again.')
  expect(page()).toContain('The reply in progress was interrupted')
  expect(button('Try again')).toBeTruthy()
  expect(times('half a rep')).toBe(1)
  expect(button('Reconnect')).toBeUndefined()
  const composer = document.querySelector('textarea')!
  expect(composer.disabled).toBe(false)
  expect(composer.value).toContain('half a thought')
  expect(composer.value).toContain('never given')
  expect(composer.value).not.toContain('given to the agent')
})

test('a reply the omp there stopped as it ended is no reply it finished', async () => {
  go.overrides.ReconnectTab = async () => {
    go.overrides.Messages = async () => [MSG('user', 'go', 5)]
    go.overrides.Entries = ENTRIES(['user', 5], ['assistant', 6, 'aborted'])
    go.emit.restarted('tab-1', { sessionFile: '/r/a.jsonl' }, false)
  }
  await dropped()
  button('Reconnect').click()
  await settle()
  expect(page()).toContain('The reply in progress was interrupted')
  expect(page()).not.toContain('omp finished the reply there')
  expect(button('Try again')).toBeTruthy()
})

test('a reply omp finished there after the connection was lost shows once', async () => {
  go.overrides.ReconnectTab = async () => {
    go.overrides.Messages = async () => [MSG('user', 'go', 5), MSG('assistant', 'half a reply, and the rest', 6, { stopReason: 'stop' })]
    go.overrides.Entries = ENTRIES(['user', 5], ['assistant', 6])
    go.emit.restarted('tab-1', { sessionFile: '/r/a.jsonl' }, false)
  }
  await dropped()
  button('Reconnect').click()
  await settle()
  expect(times('half a rep')).toBe(1)
  expect(page()).toContain('half a reply, and the rest')
  expect(page()).toContain('omp finished the reply there')
  expect(page()).not.toContain('was interrupted')
})

test.each([
  ['other', 'now answers as another machine'],
  ['nocheck', 'cannot look at the processes'],
  ['alive', 'could not be ended'],
])('not sure that the omp before ended (%s): the user decides', async (reason, text) => {
  const asked: unknown[][] = []
  go.overrides.ReconnectTab = async (...args) => {
    asked.push(args)
    if (!args[2]) throw new Error(`host(${reason}): make (12)`)
    go.emit.restarted('tab-1', { sessionFile: '/r/a.jsonl' }, false)
  }
  await dropped()
  expect(button('Open anyway')).toBeUndefined()
  button('Reconnect').click()
  await settle()
  expect(page()).toContain(text)
  expect(page()).toContain('the conversation may split in two')
  button('Try again').click()
  await settle()
  button('Open anyway').click()
  await settle()
  expect(asked.map((a) => a[2])).toEqual([false, false, true])
  expect(page()).toContain('Connected to box again.')
})

test('a reopened tab is as careful, and says what the end of pipa interrupted', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [{ host: 'box', cwd: '/srv/app', profile: '', session: '/r/a.jsonl', title: 'Old one' }], active: 0, dropped: [] })
  go.overrides.Entries = ENTRIES(['user', 1], ['assistant', 2, 'tool'], ['toolResult', 3, 'lost'], ['assistant', 4, 'cut'])
  const open = go.overrides.OpenTab
  go.overrides.OpenTab = async (...args) => {
    if (!args[6]) throw new Error('host(other): remote')
    return open(...args)
  }
  app = mount(App, { target: document.body })
  await settle()
  button('Connect').click()
  await settle()
  expect(page()).toContain('the conversation may split in two')
  expect(button('Try again')).toBeTruthy()
  button('Open anyway').click()
  await settle()
  expect(opened).toEqual([['/srv/app', '/r/a.jsonl', '', '', 'box', '', true]])
  expect(page()).toContain('A command was interrupted')
})
// A folder with conversations: they show once connected, and what is picks
// goes over the same connection.
const listed = (over: Record<string, unknown> = {}) => ({
  id: 7,
  host: 'box',
  dir: '/srv/app',
  more: false,
  error: '',
  sessions: [
    { id: 'n', file: '/r/new.jsonl', title: 'Newest', preview: '', branches: 1, modified: new Date(), model: 'a/m', held: false },
    { id: 'h', file: '/r/held.jsonl', title: 'Busy elsewhere', preview: '', branches: 1, modified: new Date(), model: 'a/m', held: true },
    { id: 'a', file: '/r/a.jsonl', title: '<b>$(x)</b>', preview: '', branches: 1, modified: new Date(), model: 'a/m', held: false },
  ],
  ...over,
})
let picks: unknown[][] = []
let finish: { ok: (r: unknown) => void; fail: (e: string) => void }

/** Opens a folder on box from the form, up to the list l. */
async function openFolderThere(l: unknown = listed()) {
  picks = []
  go.overrides.OpenHostFolder = () => new Promise((ok, fail) => (finish = { ok, fail }))
  go.overrides.CancelOpen = async () => finish.fail('host(cancelled): ')
  go.overrides.ChooseHostSession = async (...args: unknown[]) => void picks.push(args)
  if (!button('On another machine…')) {
    // With a tab open, the way there is a folder's screen.
    go.overrides.PickFolder = async () => '/w'
    go.overrides.Sessions = async () => [{ file: '/s/w.jsonl', cwd: '/w', title: 'here', preview: '', branches: 1, modified: new Date(), model: '' }]
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true }))
    await settle()
  }
  button('On another machine…').click()
  await settle()
  const fields = [...document.querySelectorAll<HTMLInputElement>('form input.field')]
  fields[0].value = 'box'
  fields[1].value = '/srv/app'
  for (const f of fields) f.dispatchEvent(new Event('input', { bubbles: true }))
  button('Connect').click()
  await settle()
  go.emit.sessions(l)
  await settle()
}
const started = (file: string, more: object = {}) => ({ id: 'tab-9', host: 'box', accounts: '', cwd: '/srv/app', profile: '', state: { sessionFile: file }, planLost: '', ...more })
const rows = () => [...document.querySelectorAll<HTMLElement>('.folder .row')]

test('a folder there shows its conversations, and the one chosen opens', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere()
  expect(document.querySelector('.opening')).toBeNull()
  expect(document.querySelector('.folder .path')?.textContent).toBe('box:/srv/app')
  expect(rows().map((r) => r.querySelector('.title')?.textContent)).toEqual(['Newest', 'Busy elsewhere', '<b>$(x)</b>'])
  rows()[0].click()
  await settle()
  expect(picks).toEqual([[7, '/r/new.jsonl', false]])
  expect(document.querySelector('.folder')).toBeNull()
  expect(document.querySelector('.opening')?.textContent).toContain('Newest')
  finish.ok(started('/r/new.jsonl', { planLost: 'Plan mode is disabled.' }))
  await settle()
  expect(document.body.textContent).toContain('what came before')
  expect(document.body.textContent).toContain('Plan mode is disabled.')
})

test('one another omp has open is offered as a copy, never as itself', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere()
  expect(rows()[1].textContent).toContain('open in another omp')
  expect(rows()[1].textContent).toContain('Open a copy')
  expect(rows()[0].textContent).not.toContain('Open a copy')
  rows()[1].click()
  await settle()
  expect(picks).toEqual([[7, '/r/held.jsonl', true]])
  finish.ok(started('/r/copy.jsonl'))
  await settle()
  expect(document.body.textContent).toContain('what came before')
})

test('a new conversation, and one whose tab is here', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere()
  button('New conversation Ctrl T').click()
  await settle()
  expect(picks).toEqual([[7, '', false]])
  finish.ok(started('/r/a.jsonl'))
  await settle()
  expect(document.body.textContent).not.toContain('what came before')

  // It has a tab now: that one shows, and the connection ends.
  await openFolderThere(listed({ id: 8 }))
  expect(rows()[0].textContent).toContain('open')
  rows()[0].click()
  await settle()
  expect(picks).toEqual([])
  expect(document.querySelector('.folder')).toBeNull()
  expect(document.querySelector('.opening')).toBeNull()
})

test('leaving the list ends the connection and says nothing; losing it is said', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere()
  button('Back Esc').click()
  await settle()
  expect(document.querySelector('.folder')).toBeNull()
  expect(document.body.textContent).not.toContain('host(')
  expect(document.body.textContent).not.toContain('Could not connect')
  await openFolderThere()
  finish.fail('host(unreachable): Timeout, server box not responding.')
  await settle()
  expect(document.querySelector('.folder')).toBeNull()
  expect(document.body.textContent).toContain('not responding')
})

test('conversations that cannot be listed leave a new one to start, with why', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere(listed({ sessions: null, error: 'Error: no such module' }))
  expect(document.querySelector('[role=alert]')?.textContent).toContain('could not be listed')
  expect(document.body.textContent).toContain('no such module')
  // It is not known to be empty.
  expect(document.querySelector('.folder .filter')).toBeNull()
  expect(document.activeElement?.textContent).toContain('New conversation')
  button('New conversation Ctrl T').click()
  await settle()
  expect(picks).toEqual([[7, '', false]])
  finish.ok(started('/r/b.jsonl'))
  await settle()
  await openFolderThere(listed({ sessions: null, error: 'timeout' }))
  expect(document.querySelector('[role=alert]')?.textContent).toContain('took too long')
})

test('when the omp before may go on with the chosen one, its tab waits for the user to decide', async () => {
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere()
  rows()[0].click()
  await settle()
  finish.fail('host(alive): make (4312)')
  await settle()
  expect(document.body.textContent).toContain('make (4312)')
  button('Open anyway').click()
  await settle()
  expect(opened.at(-1)).toEqual(['/srv/app', '/r/new.jsonl', '', '', 'box', '', true])
})

test('what only this machine has is not offered for a folder there, and the filter says how far it goes', async () => {
  const search = vi.fn(async () => {})
  go.overrides.SearchSessions = search
  app = mount(App, { target: document.body })
  await settle()
  await openFolderThere(listed({ more: true }))
  search.mockClear()
  expect(document.querySelector('.folder')?.textContent).toContain('Only the 100 most recent conversations are here')
  const folder = document.querySelector<HTMLElement>('.folder')!
  expect([...folder.querySelectorAll('button')].some((b) => b.textContent?.includes('On another machine'))).toBe(false)
  rows()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await settle()
  expect(document.querySelector('[role=menu]')).toBeNull()
  const filter = folder.querySelector<HTMLInputElement>('.filter')!
  filter.value = 'busy'
  filter.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  await new Promise((r) => setTimeout(r, 500))
  expect(rows().map((r) => r.querySelector('.title')?.textContent)).toEqual(['Busy elsewhere'])
  expect(search).not.toHaveBeenCalled()
})

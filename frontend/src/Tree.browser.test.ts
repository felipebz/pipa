// The tree over a real conversation, in a real browser: choosing a point shows it, and only
// the button on its row moves the conversation.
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
  return { overrides, svc, emit, calls, busy: false, omp: null as unknown as FakeSession }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (_tab: string, command: string, params?: Record<string, any>) => {
      go.calls.push({ command, params })
      return command === 'get_state' ? { sessionFile: '/s/a.jsonl', sessionId: 's', isSettled: !go.busy, isStreaming: go.busy } : go.omp.call(command, params)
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

let app: Record<string, unknown> | null = null
const LONG = ' and so on'.repeat(150)

/** Phases 1 to n, with the reply to the third, "way", tried in two ways: the first one is left on another branch. */
let ids: Record<string, string> = {}
function converse(n = 30) {
  ids = {}
  for (let i = 1; i <= n; i++) {
    ids[`ask${i}`] = go.omp.say('user', `Ask ${i}`)
    ids[`reply${i}`] = go.omp.say('assistant', `## Reply ${i}\n\nDone ${i}${LONG}`)
    if (i === 3) {
      ids.other = go.omp.say('user', 'Another way')
      ids.otherReply = go.omp.say('assistant', '## Other reply\n\nLeft behind')
      ids.otherEnd = go.omp.say('user', 'Its next step')
      ids.otherLast = go.omp.say('assistant', 'The end of the other')
      go.omp.leaf = ids.reply3
    }
  }
}
async function start(size: [number, number] = [1500, 800]) {
  await page.viewport(...size)
  app = mount(App, { target: document.body })
  await settle()
}
beforeEach(() => {
  go.omp = new FakeSession()
  go.calls.length = 0
  go.busy = false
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
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const button = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!
const tree = () => document.querySelector<HTMLElement>('dialog .rows')
const scroller = () => document.querySelector<HTMLElement>('.scroller')!
const field = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const msgOf = (text: string) => [...document.querySelectorAll<HTMLElement>('.scroller .msg')].find((m) => m.textContent?.includes(text))
const below = (text: string) => msgOf(text)!.getBoundingClientRect().top - scroller().getBoundingClientRect().top
const row = (text: string) => [...tree()!.querySelectorAll<HTMLElement>('.row')].find((r) => r.querySelector('.text')!.textContent!.startsWith(text))!
const pick = (text: string) => row(text).querySelector<HTMLButtonElement>('.pick')!
const act = (text: string) => row(text).querySelector<HTMLButtonElement>('.act')
const moves = () => go.calls.filter((c) => c.command === 'navigate_tree').map((c) => c.params)
async function openTree() {
  button(document, 'Tree').click()
  await until(() => expect(tree()).not.toBeNull())
}
/** The message is at the top of the chat, the tree gone. */
const shown = (text: string) =>
  until(() => {
    expect(tree()).toBeNull()
    expect(Math.abs(below(text) - 12)).toBeLessThan(2)
  })

test('an old prompt or reply chosen is shown in the chat: nothing moves, the draft stays', async () => {
  converse()
  await start()
  await userEvent.fill(field(), 'my draft')
  for (const text of ['Ask 5', 'Reply 9']) {
    await openTree()
    expect(pick(text === 'Ask 5' ? text : '## Reply 9').title).toContain('Shows it in the chat')
    pick(text === 'Ask 5' ? text : '## Reply 9').click()
    await shown(text)
  }
  expect(moves()).toEqual([])
  expect(msgOf('Done 30')).toBeDefined()
  expect(field().value).toBe('my draft')
})

test('an edit under way stays as it is', async () => {
  converse()
  await start()
  await userEvent.fill(field(), 'my draft')
  await openTree()
  act('Ask 28')!.click()
  await until(() => expect(field().value).toBe('Ask 28'))
  await userEvent.fill(field(), 'Ask 28, edited')
  const before = moves()
  await openTree()
  pick('## Reply 12').click()
  await shown('Reply 12')
  expect(moves()).toEqual(before)
  expect(field().value).toBe('Ask 28, edited')
  button(document.querySelector('.editing')!, 'Go back').click()
  await until(() => expect(field().value).toBe('my draft'))
  expect(msgOf('Done 30')).toBeDefined()
})

test('while the agent replies too; another branch waits, and says why', async () => {
  converse()
  await start()
  go.busy = true
  go.emit.frames('tab-1', [{ type: 'agent_start' }, { type: 'message_start', messageId: 'm1', message: { role: 'assistant', content: [{ type: 'text', text: 'On it' }] } }])
  await settle()
  await openTree()
  expect(pick('Another way').ariaDisabled).toBe('true')
  expect(pick('Another way').title).toContain('Wait for the current work to finish.')
  pick('Another way').click()
  act('Ask 5')!.click()
  await settle()
  expect(tree()).not.toBeNull()
  pick('Ask 5').click()
  await shown('Ask 5')
  expect(moves()).toEqual([])
  expect(msgOf('On it')).toBeDefined()
})

test('one on another branch says so, and shows it at the message, where the branch ends', async () => {
  converse()
  await start()
  await openTree()
  expect(row('Another way').textContent).toContain('other variant')
  expect(row('Ask 5').textContent).not.toContain('other variant')
  expect(pick('Another way').title).toContain('Switches the conversation to this variant')
  // The summary is for the button's moves only.
  document.querySelector<HTMLInputElement>('dialog .sum input')!.click()
  pick('Another way').click()
  await until(() => {
    expect(tree()).toBeNull()
    expect(msgOf('The end of the other')).toBeDefined()
  })
  expect(moves()).toEqual([{ entryId: ids.otherLast, summarize: false }])
  const m = msgOf('Another way')!.getBoundingClientRect()
  const view = scroller().getBoundingClientRect()
  expect(m.top >= view.top && m.bottom <= view.bottom).toBe(true)
  expect(field().value).toBe('')
})

test('a branch that ends at a prompt never answered gives it to the composer, as its arrows in the chat do', async () => {
  converse(3)
  go.omp.say('user', 'Never answered')
  go.omp.leaf = ids.reply3
  go.omp.say('user', 'Going on')
  go.omp.say('assistant', 'Gone on')
  await start()
  await openTree()
  pick('Never answered').click()
  await until(() => expect(tree()).toBeNull())
  expect(field().value).toBe('Never answered')
})

test('compacted, its whole text opens below the row and folds again; the compaction is shown in the chat', async () => {
  converse(20)
  go.omp.compact()
  go.omp.say('user', 'After it')
  for (let i = 0; i < 8; i++) go.omp.say('assistant', `Later ${i}${LONG}`)
  await start()
  await openTree()
  const p = pick('## Reply 7')
  expect(p.ariaExpanded).toBe('false')
  p.click()
  const whole = () => tree()!.querySelector<HTMLElement>('.whole')
  await until(() => expect(whole()?.querySelector('h2')?.textContent).toBe('Reply 7'))
  expect(whole()!.textContent).toContain(LONG.trim())
  expect(row('## Reply 7').nextElementSibling).toBe(whole())
  expect(p.ariaExpanded).toBe('true')
  p.click()
  await until(() => expect(whole()).toBeNull())
  // By the keyboard, the focus stays on the row.
  p.focus()
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await until(() => expect(whole()?.textContent).toContain('Ask 8'))
  expect(document.activeElement).toBe(pick('Ask 8'))
  pick('All of it.').click()
  await until(() => {
    expect(tree()).toBeNull()
    expect(document.querySelector('.scroller .mark')?.textContent).toContain('ompacted')
  })
  const mark = document.querySelector('.scroller .mark')!.getBoundingClientRect()
  expect(mark.top).toBeGreaterThanOrEqual(scroller().getBoundingClientRect().top)
  expect(mark.bottom).toBeLessThan(scroller().getBoundingClientRect().bottom)
  expect(moves()).toEqual([])
})

test('a branch summary, which the chat does not show, opens its text; one that cannot be read says why', async () => {
  converse(3)
  go.omp.summarize('What was tried')
  go.omp.say('user', 'Going on')
  await start()
  await openTree()
  pick('What was tried').click()
  await until(() => expect(tree()!.querySelector('.whole')?.textContent).toContain('What was tried'))
  pick('What was tried').click()
  await until(() => expect(tree()!.querySelector('.whole')).toBeNull())
  go.omp.compact()
  go.overrides.EntryText = async () => Promise.reject('gone')
  unmount(app!)
  await start()
  await openTree()
  pick('Ask 1').click()
  await until(() => expect(tree()!.querySelector('[role=alert]')?.textContent).toContain('gone'))
})

test.each([false, true])('Edit and Continue from here move the conversation, summarizing the path left: %s', async (summarize) => {
  converse()
  await start()
  await openTree()
  // The reply it is at has nowhere to go back to.
  expect(act('## Reply 30')).toBeNull()
  expect([act('Ask 5')!.textContent, act('## Reply 9')!.textContent]).toEqual(['Edit', 'Continue from here'])
  if (summarize) document.querySelector<HTMLInputElement>('dialog .sum input')!.click()
  act('## Reply 9')!.click()
  await until(() => expect(tree()).toBeNull())
  expect(msgOf('Done 9')).toBeDefined()
  expect(msgOf('Ask 10')).toBeUndefined()
  await openTree()
  if (summarize) document.querySelector<HTMLInputElement>('dialog .sum input')!.click()
  act('Ask 5')!.click()
  await until(() => expect(field().value).toBe('Ask 5'))
  expect(tree()).toBeNull()
  expect(moves()).toEqual([
    { entryId: ids.reply9, summarize },
    { entryId: ids.ask5, summarize },
  ])
})

test('the Enter that chose a row, still held, does not open the tree again', async () => {
  converse()
  await start()
  button(document, 'Tree').focus()
  await userEvent.keyboard('{Enter}')
  await until(() => expect(tree()).not.toBeNull())
  await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter>60/}')
  await shown('Reply 29')
  await userEvent.keyboard('{Enter}')
  await until(() => expect(tree()).not.toBeNull())
  expect(moves()).toEqual([])
})

test('in a narrow window the side panel over the chat goes with the tree', async () => {
  converse()
  go.omp.call('set_label', { entryId: ids.reply2, label: 'Two' })
  await start([720, 480])
  // What does not fit in the header is in its menu.
  const header = async (name: string) => {
    const named = (sel: string) => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => b.textContent?.startsWith(name))
    if (!named('.head > .chip')) {
      document.querySelector<HTMLButtonElement>('.head .pop > .chip')!.click()
      await settle()
    }
    ;(named('.head > .chip') ?? named('.head .hmenu .item'))!.click()
  }
  await header('Pinned')
  await until(() => expect(document.querySelector('.side-slot.over')).not.toBeNull())
  await header('Tree')
  await until(() => expect(tree()).not.toBeNull())
  for (const r of tree()!.querySelectorAll('.row')) expect(r.scrollWidth).toBeLessThanOrEqual(r.clientWidth)
  pick('Ask 5').click()
  await shown('Ask 5')
  expect(document.querySelector('.side-slot')).toBeNull()
})

/** omp gives pages of six entries. */
function inPages() {
  go.overrides.Entries = (async (_: string, since: string) => ({ ...go.omp.since(since), paged: true })) as never
  go.overrides.EntryPage = (async (_: string, before: string, want: string[]) => go.omp.page(before, want, 6)) as never
}
const older = () => button(document.querySelector('.scroller')!, 'Load earlier messages')

test('earlier messages load above what is read, which stays where it is', async () => {
  converse(20)
  go.omp.compact()
  for (let i = 0; i < 8; i++) go.omp.say('assistant', `Later ${i}${LONG}`)
  inPages()
  await start()
  scroller().dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }))
  scroller().scrollTop = 0
  await settle()
  const at = below('Later 0')
  older().click()
  await until(() => expect(msgOf('Done 20')).toBeDefined())
  expect(Math.abs(below('Later 0') - at)).toBeLessThan(2)
  // Partway down a page that comes, too.
  scroller().scrollTop = 0
  await settle()
  const first = below('Done 18')
  older().click()
  await until(() => expect(msgOf('Done 17')).toBeDefined())
  expect(Math.abs(below('Done 18') - first)).toBeLessThan(2)
})

test('in a conversation too short to scroll, what loads leaves it in view', async () => {
  converse(12)
  go.omp.compact()
  go.omp.say('assistant', 'All that is left')
  inPages()
  await start()
  older().click()
  await until(() => expect(msgOf('Done 12')).toBeDefined())
  // There is nothing below it to fill the view: the end is as far up as it goes.
  const last = msgOf('All that is left')!.getBoundingClientRect()
  expect(last.bottom).toBeLessThanOrEqual(scroller().getBoundingClientRect().bottom)
  expect(last.top).toBeGreaterThan(scroller().getBoundingClientRect().top)
})

test('the tree loads up to an old message near enough, and shows it; the search says what it leaves out', async () => {
  converse(20)
  go.omp.compact()
  for (let i = 0; i < 8; i++) go.omp.say('assistant', `Later ${i}${LONG}`)
  inPages()
  await start()
  await userEvent.keyboard('{Control>}f{/Control}')
  await until(() => expect(document.querySelector('.search')!.textContent).toContain('Earlier messages are not loaded'))
  await userEvent.keyboard('{Escape}')
  await openTree()
  expect(pick('## Reply 7').title).toContain('Loads the messages up to this one')
  pick('## Reply 7').click()
  await shown('Reply 7')
  expect(moves()).toEqual([])
  expect(msgOf('Ask 1')).toBeDefined()
})

// Conversations mentioned in messages, in a real browser: the chip opens the
// conversation, and what is copied has its address. Selections and the
// clipboard need a page that is laid out.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  /** each tab's get_state */
  const states: Record<string, unknown> = {}
  return { overrides, states, svc: new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) }) }
})
const STATE = { sessionFile: '/s/w/2026_own.jsonl', sessionId: 'own', isSettled: true, continueShortcuts: ['.'] }
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: async (tab: string, command: string) => (command === 'get_state' ? go.states[tab] : null),
    respond: async () => {},
    onFrames: off,
    onClosed: off,
    onSlept: off,
    onWoke: off,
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
import { settle, until } from './test-settle'

const conv = (id: string, title: string, more = {}) => ({ id, title, preview: '', file: `/s/w/2026_${id}.jsonl`, cwd: '/work/proj', profile: '', modified: '2026-01-01T00:00:00Z', branches: 1, size: 1, model: '', ...more })
const mention = (url: string, label: string) => ({ type: 'mention', url, category: 'chat', label })
const LONG = 'Fix the parser and all of its many edge cases'
let app: Record<string, unknown> | null = null
let opened: string[] = []
let saved: unknown[] = []

beforeEach(async () => {
  opened = []
  saved = [conv('own', 'This one'), conv('c1', LONG), conv('c2', 'Docs')]
  for (const k of Object.keys(go.overrides)) delete go.overrides[k]
  go.overrides.Info = async () => ({ locale: 'en' })
  go.overrides.Preferences = async () => ({ reopenTabs: true, notify: { enabled: false, done: false, waiting: false, error: false }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 })
  go.overrides.RestoreTabs = async () => ({ tabs: [{ cwd: '/work/proj', profile: '', session: STATE.sessionFile, title: 'This one' }], active: 0, dropped: [] })
  go.overrides.StartupFolders = async () => []
  go.overrides.Sessions = async () => saved
  go.overrides.CheckPipaUpdate = async () => ({ disabled: false, last: null, notice: '', url: '' })
  go.overrides.StartOmpUpdates = async () => ({ disabled: true, running: '', target: '', last: null })
  go.overrides.OpenTab = async (cwd: string, file: string) => {
    opened.push(file)
    const id = `tab-${opened.length}`
    go.states[id] = { ...STATE, sessionFile: file, sessionId: file }
    return { id, cwd, profile: '', state: go.states[id] }
  }
  go.overrides.Messages = async (id: string) =>
    id === 'tab-1'
      ? [
          { role: 'user', timestamp: 1, content: 'as in session://c1, and (session://gone).\nsecond line', richText: ['as in ', mention('session://c1', 'Fix the parser and all of its m…'), ', and (', mention('session://gone', 'gone'), ').\nsecond line'] },
          { role: 'assistant', timestamp: 2, content: [{ type: 'text', text: 'the reply' }], stopReason: 'stop' },
        ]
      : [{ role: 'user', timestamp: 1, content: 'the other one' }]
  await page.viewport(1300, 700)
  app = mount(App, { target: document.body })
  await settle()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const chips = () => [...document.querySelectorAll<HTMLElement>('.prompt [data-address]')]
/** What Ctrl+C puts on the clipboard, and whether the selection is as it was. */
function copy(from: Node, at: number, to: Node, end: number): string | null {
  const sel = getSelection()!
  sel.setBaseAndExtent(from, at, to, end)
  const data = new DataTransfer()
  const e = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
  const start = from instanceof Element ? from : from.parentElement!
  start.dispatchEvent(e)
  expect([sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset]).toEqual([from, at, to, end])
  return e.defaultPrevented ? data.getData('text/plain') : null
}

test('a mention shows the title the list has, and else what omp called it', async () => {
  expect(chips().map((c) => c.textContent)).toEqual([LONG, 'gone'])
  expect(document.querySelector('.prompt')!.textContent).toBe(`as in ${LONG}, and (gone).\nsecond line`)
})

test('a click or Enter opens the conversation, or shows its tab; one that is gone is said to be', async () => {
  chips()[1].click()
  await until(() => expect(document.querySelector('.toast.error')?.textContent).toContain('no longer exists'))
  expect(opened).toHaveLength(1)
  chips()[0].focus()
  await userEvent.keyboard('{Enter}')
  await until(() => expect(document.querySelector('.prompt')?.textContent).toBe('the other one'))
  expect(opened).toEqual([STATE.sessionFile, '/s/w/2026_c1.jsonl'])
  // Back in the first: the other has its tab now.
  const tabs = () => [...document.querySelectorAll<HTMLElement>('.sidebar-slot .item')]
  tabs()[0].click()
  await until(() => expect(chips()).toHaveLength(2))
  chips()[0].click()
  await until(() => expect(document.querySelector('.prompt')?.textContent).toBe('the other one'))
  expect(opened).toHaveLength(2)
})

test('a copy has the addresses, forwards and backwards, over messages too; a part of a title is copied as it is', async () => {
  const [first, gone] = chips()
  const prompt = document.querySelector('.prompt')!
  const texts = [...prompt.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent)
  const last = texts.at(-1)!
  const all = 'as in session://c1, and (session://gone).\nsecond line'
  expect(copy(texts[0], 0, last, last.textContent!.length)).toBe(all)
  expect(copy(last, last.textContent!.length, texts[0], 0)).toBe(all)
  // Starting or ending within a title takes the mention whole.
  expect(copy(texts[0], 3, first.firstChild!, 4)).toBe('in session://c1')
  expect(copy(first.firstChild!, 4, gone.firstChild!, 4)).toBe('session://c1, and (session://gone')
  expect(copy(first.firstChild!, 0, first.firstChild!, LONG.length)).toBe('session://c1')
  expect(copy(first.firstChild!, 0, first.firstChild!, 3)).toBeNull()
  // Without a mention the browser copies as ever.
  expect(copy(last, 3, last, 6)).toBeNull()
  const reply = [...document.querySelectorAll('.assistant p')][0].firstChild!
  expect(copy(texts[0], 0, reply, 9)).toMatch(new RegExp(`^${all.replace(/[().]/g, '\\$&')}\\s+the reply$`))
})

test('chosen from the list, a conversation is a chip under its title in the text', async () => {
  const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
  ta.focus()
  await userEvent.keyboard('see @chat:')
  await until(() => expect(document.querySelectorAll('[role="listbox"] [role="option"]')).toHaveLength(2))
  const [row] = document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')
  expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  await userEvent.keyboard('fix{Enter}')
  await settle()
  expect(ta.value).toBe(`see ${LONG} `)
  expect(document.querySelector('.mirror mark')!.textContent).toBe(LONG)
})

test('the tabs stay over a long list, and the row chosen is never under them', async () => {
  go.overrides.MentionCandidates = async () => Array.from({ length: 50 }, (_, i) => ({ path: `src/a${i}.ts`, dir: false }))
  const ta = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
  ta.focus()
  await userEvent.keyboard('see @a')
  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')]
  const tabs = () => document.querySelector<HTMLElement>('[role="tablist"]')!.getBoundingClientRect()
  await until(() => expect(rows()).toHaveLength(50))
  const top = tabs().top
  await userEvent.keyboard('{ArrowUp}')
  await until(() => expect(rows()[49].getAttribute('aria-selected')).toBe('true'))
  expect(document.querySelector('[role="listbox"]')!.scrollTop).toBeGreaterThan(0)
  await userEvent.keyboard('{ArrowUp>30/}')
  await settle()
  const row = document.querySelector('[role="option"][aria-selected="true"]')!.getBoundingClientRect()
  expect(tabs().top).toBe(top)
  expect(row.top).toBeGreaterThanOrEqual(tabs().bottom)
  await userEvent.click(document.querySelectorAll('[role="tab"]')[1])
  expect(rows()).toHaveLength(1)
  expect([document.activeElement, ta.value]).toEqual([ta, 'see @a'])
})

// The conversations the agent suggests, in a real browser: their card in the
// conversation, and what its actions open.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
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

const TOOL = 'pipa_suggest_conversation'
const PROMPT = 'In `src/a b.ts`, **parse** drops the <b>last</b> line.\n\nAdd a test for it.'
/** A saved conversation whose agent called the tool, and how pipa answered. */
const suggested = (prompt: string, isError = false) => [
  { role: 'user', content: 'what the tab shows', timestamp: 1 },
  { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: TOOL, arguments: { prompt, title: 'Fix the parser' } }], stopReason: 'toolUse', timestamp: 2 },
  { role: 'toolResult', toolCallId: 'c1', toolName: TOOL, content: [{ type: 'text', text: 'answered' }], isError, timestamp: 3 },
]

let app: Record<string, unknown> | null = null
let opened: unknown[][]
let closed: string[]
/** each /wt sent, and how to end it */
let asked: { tab: string; line: string; moves: () => void; refuses: (why: string) => void }[]
let repo: Record<string, unknown>
let conversation: unknown[]

beforeEach(async () => {
  localStorage.clear()
  setLocale('en')
  opened = []
  closed = []
  asked = []
  conversation = suggested(PROMPT)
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
  o.ApprovalMode = async (id: string) => ({ profile: 'yolo', own: opened[Number(id.slice(4)) - 1][3] })
  o.CloseTab = async (id: string) => void closed.push(id)
  o.Messages = async (id: string) => (id === 'tab-1' ? conversation : [])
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

const offer = (tab: string) => go.emit.frames(tab, [{ type: 'available_commands_update', commands: [{ name: 'wt', source: 'builtin' }] }])
async function show() {
  app = mount(App, { target: document.body })
  await until(() => expect(document.body.textContent).toContain('what the tab shows'))
}
async function start() {
  await show()
  offer('tab-1')
  await settle()
}
const card = () => document.querySelector<HTMLElement>('.suggestion')!
const act = (text: string) => [...card().querySelectorAll('button')].find((b) => b.textContent!.trim() === text)
const labels = () => [...card().querySelectorAll('.acts button')].map((b) => b.textContent!.trim())
const dialog = () => document.querySelector<HTMLElement>('dialog[open]')
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')!
const tabs = () => [...document.querySelectorAll<HTMLElement>('.side .open .item, .side .item')]
/** Every prompt omp got, in any tab. */
let sent: string[]
beforeEach(() => {
  sent = []
  const wt = go.prompt
  go.prompt = (tab, line) => (sent.push(line), wt(tab, line))
})

test('the prompt shows as the text it is, and opens in a tab as this one is, in the composer and not sent', async () => {
  await start()
  expect(card().querySelector('.title')!.textContent).toBe('Fix the parser')
  expect(card().querySelector('.prompt')!.textContent).toBe(PROMPT)
  expect(labels()).toEqual(['Open', 'Open in a worktree…', 'Do it here'])

  await userEvent.click(act('Open')!)
  await until(() => expect(composer().value).toBe(PROMPT))
  expect(opened.at(-1)!.slice(0, 4)).toEqual(['/work/proj', '', 'work', 'write'])
  expect(opened).toHaveLength(2)
  expect(sent).toEqual([])
  expect(closed).toEqual([])
})

test('a card whose tab is open leads to it, and offers to open again once it is closed', async () => {
  await start()
  await userEvent.click(act('Open')!)
  await until(() => expect(composer().value).toBe(PROMPT))
  await userEvent.click(tabs().find((t) => t.textContent!.includes('what the tab shows'))!)
  await until(() => expect(card()).not.toBeNull())
  expect(labels()).toEqual(['Go to the tab'])

  await userEvent.click(act('Go to the tab')!)
  await until(() => expect(composer().value).toBe(PROMPT))
  expect(opened).toHaveLength(2)

  await userEvent.clear(composer())
  await userEvent.keyboard('{Control>}w{/Control}')
  await until(() => expect(closed).toEqual(['tab-2']))
  await until(() => expect(labels()).toEqual(['Open', 'Open in a worktree…', 'Do it here']))
})

test('in a worktree, the prompt is in the composer once the conversation is there', async () => {
  await start()
  await userEvent.click(act('Open in a worktree…')!)
  await until(() => expect(dialog()).not.toBeNull())
  await userEvent.keyboard('{Enter}')
  await until(() => expect(asked).toHaveLength(1))
  expect(opened.at(-1)!.slice(0, 4)).toEqual(['/work/proj', '', 'work', 'write'])
  asked[0].moves()
  await until(() => expect(composer().value).toBe(PROMPT))
  expect(dialog()).toBeNull()
  expect(sent).toEqual(['/wt'])
})

test('a worktree given up opens nothing, and the card still offers it', async () => {
  await start()
  await userEvent.click(act('Open in a worktree…')!)
  await until(() => expect(dialog()).not.toBeNull())
  await userEvent.keyboard('{Escape}')
  await until(() => expect(dialog()).toBeNull())
  expect(opened).toHaveLength(1)
  expect(labels()).toEqual(['Open', 'Open in a worktree…', 'Do it here'])
})

test('no worktree is offered outside a repository', async () => {
  repo = { repo: false, root: '', prefix: '', files: [] }
  await start()
  expect(labels()).toEqual(['Open', 'Do it here'])
})

test('a prompt that starts with ! is a message, not a shell command', async () => {
  conversation = suggested('!important: fix it')
  await start()
  await userEvent.click(act('Open')!)
  await until(() => expect(composer().value).toBe('!important: fix it'))
  await settle()
  expect(document.querySelector('.box.shell')).toBeNull()
})

test('it is a closed card until the user opens it, and search opens it for a match', async () => {
  await start()
  const prompt = card().querySelector<HTMLElement>('.prompt')!
  const closed = card().offsetHeight
  expect(prompt.offsetHeight).toBe(0)
  // As a closed tool with one row under it, whatever the prompt's length.
  expect(closed).toBeLessThan(70)
  await userEvent.click(card().querySelector('.head')!)
  expect(prompt.offsetHeight).toBeGreaterThan(40)
  await userEvent.click(card().querySelector('.head')!)
  expect(card().offsetHeight).toBe(closed)

  await userEvent.keyboard('{Control>}f{/Control}')
  await userEvent.keyboard('drops the')
  await until(() => expect(prompt.offsetHeight).toBeGreaterThan(40))
})

test('done here, the prompt goes to this composer, after what is typed there, also while the agent replies', async () => {
  await start()
  await userEvent.click(act('Do it here')!)
  await until(() => expect(composer().value).toBe(PROMPT))
  expect(document.activeElement).toBe(composer())

  await userEvent.clear(composer())
  await userEvent.type(composer(), 'First this.')
  go.emit.frames('tab-1', [{ type: 'agent_start' }])
  await settle()
  await userEvent.click(act('Do it here')!)
  await until(() => expect(composer().value).toBe(`First this.\n\n${PROMPT}`))
  expect(sent).toEqual([])
  expect(opened).toHaveLength(1)
})

test('a call pipa refused is a failed call like any other', async () => {
  conversation = suggested(PROMPT, true)
  await start()
  expect(card()).toBeNull()
  expect(document.querySelector('.tool.error')!.textContent).toContain('Suggested conversation')
})

test('on another machine the card has no actions', async () => {
  go.overrides.RestoreTabs = async () => ({ tabs: [], active: -1, dropped: [] })
  app = mount(App, { target: document.body })
  await settle()
  const { default: SuggestionCard } = await import('./components/SuggestionCard.svelte')
  const { suggestionOpener } = await import('./lib/suggestions')
  const { conversationLinks } = await import('./lib/markdown')
  const opener = { busy: false, worktreeOffered: () => true, tabOf: () => undefined, open: () => {}, show: () => {}, here: () => {} }
  const at = (host: string) => new Map<symbol, unknown>([[suggestionOpener, opener], [conversationLinks, { tab: () => ({ id: 't', host }) }]])
  const suggestion = { id: 'c1', title: 'T', prompt: 'P' }
  const here = mount(SuggestionCard, { target: document.body, props: { suggestion }, context: at('') })
  expect(labels()).toEqual(['Open', 'Open in a worktree…', 'Do it here'])
  await unmount(here)
  const there = mount(SuggestionCard, { target: document.body, props: { suggestion }, context: at('box') })
  expect(labels()).toEqual([])
  await unmount(there)
})

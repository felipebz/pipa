// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))
// omp: each command answers null, unless a test says otherwise; the Go service too.
const omp = vi.hoisted(() => ({
  prompt: null as null | (() => Promise<unknown>),
  bash: null as null | (() => Promise<unknown>),
  /** the messages of the prompts sent */
  prompts: [] as string[],
  /** every command sent, in order */
  calls: [] as { command: string; params?: Record<string, unknown> }[],
  svc: {} as Record<string, (...args: any[]) => Promise<unknown>>,
  forge: null as null | ((params: { query?: string; state?: string }) => Promise<unknown>),
}))
vi.mock('../lib/bridge', () => ({
  call: async (_tab: string, command: string, params?: { message?: string; query?: string; state?: string }) => {
    omp.calls.push({ command, params })
    if (command === 'prompt') omp.prompts.push(params?.message ?? '')
    if (command === 'bash' && omp.bash) return omp.bash()
    if (command === 'get_forge_items' && omp.forge) return omp.forge(params ?? {})
    return command === 'prompt' && omp.prompt ? omp.prompt() : null
  },
  svc: new Proxy({}, { get: (_, k: string) => async (...args: unknown[]) => (omp.svc[k] ? omp.svc[k](...args) : null) }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))

import Composer from './Composer.svelte'
import { TabState } from '../lib/tab.svelte'
import type { Attachment } from '../lib/images'
import type { SessionSummary } from '../lib/bridge'
import { setConversations } from '../lib/conversations.svelte'
import { forgetForges } from '../lib/forge.svelte'

let app: Record<string, unknown> | null = null
let tab: TabState

beforeEach(() => {
  omp.prompt = null
  omp.bash = null
  omp.prompts = []
  omp.calls = []
  omp.svc = {}
  omp.forge = null
  forgetForges()
  tab = new TabState('tab-1', '/work', {}, '')
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setConversations([])
})

async function show() {
  app = mount(Composer, { target: document.body, props: { tab } })
  flushSync()
  await settle()
  return document.querySelector('textarea')!
}

async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

function key(ta: HTMLTextAreaElement, k: string, init: KeyboardEventInit = {}) {
  ta.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }))
  flushSync()
}

function type(ta: HTMLTextAreaElement, text: string) {
  ta.value = text
  ta.setSelectionRange(text.length, text.length)
  ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
  flushSync()
}

const CHIP = { start: 0, end: 10, token: '^fake/model' }
const DRAFT = '^fake/model check other paths'

test('↑ then ↓ gives back the draft as it was: text, chips and cursor', async () => {
  tab.draft.sent = [{ text: 'an earlier prompt', chips: [] }]
  tab.draft.saved = { text: DRAFT, chips: [CHIP] }
  const ta = await show()
  ta.setSelectionRange(0, 0) // Home
  key(ta, 'ArrowUp')
  await settle()
  expect(ta.value).toBe('an earlier prompt')
  key(ta, 'ArrowDown')
  await settle()
  expect(ta.value).toBe(DRAFT)
  expect(tab.draft.saved.chips).toEqual([CHIP])
  expect([ta.selectionStart, ta.selectionEnd]).toEqual([0, 0])
})

test('↑, editing the message, more ↑ and ↓: the draft comes back, the edit is dropped', async () => {
  tab.draft.sent = [
    { text: 'second', chips: [] },
    { text: 'first', chips: [] },
  ]
  tab.draft.saved = { text: DRAFT, chips: [CHIP] }
  const ta = await show()
  ta.setSelectionRange(0, 0)
  key(ta, 'ArrowUp')
  await settle()
  type(ta, 'second, edited')
  ta.setSelectionRange(0, 0)
  key(ta, 'ArrowUp')
  await settle()
  expect(ta.value).toBe('first')
  key(ta, 'ArrowDown')
  await settle()
  expect(ta.value).toBe('second')
  key(ta, 'ArrowDown')
  await settle()
  expect(ta.value).toBe(DRAFT)
  expect(tab.draft.saved.chips).toEqual([CHIP])
})

test.each(['ArrowDown', 'Escape'])('a recalled message of several lines does not trap the draft: Home and ↑ recall it, Ctrl+End and %s bring the draft back', async (back) => {
  const ta = await show()
  type(ta, 'a\nb')
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('')
  type(ta, 'nao perder')
  ta.setSelectionRange(0, 0) // Home
  key(ta, 'ArrowUp')
  await settle()
  expect(ta.value).toBe('a\nb')
  ta.setSelectionRange(ta.value.length, ta.value.length) // Ctrl+End
  key(ta, back)
  await settle()
  expect(ta.value).toBe('nao perder')
  // Back on the draft, ↓ is the caret's again.
  key(ta, 'ArrowDown')
  await settle()
  expect(ta.value).toBe('nao perder')
})

test('a draft of several lines keeps ↑ and ↓ for the caret', async () => {
  tab.draft.sent = [{ text: 'an earlier prompt', chips: [] }]
  const ta = await show()
  type(ta, 'one\ntwo')
  ta.setSelectionRange(0, 0)
  key(ta, 'ArrowUp')
  await settle()
  expect(ta.value).toBe('one\ntwo')
})

test('a send omp refuses comes back into the empty composer: text, chips and images, not sent again', async () => {
  const image: Attachment = { name: 'a.png', mimeType: 'image/png', data: 'AAAA' } as Attachment
  tab.draft.saved = { text: DRAFT, chips: [CHIP] }
  tab.draft.images = [image]
  let sends = 0
  omp.prompt = async () => {
    sends++
    throw new Error('omp is gone')
  }
  const ta = await show()
  key(ta, 'Enter')
  await settle()
  expect(sends).toBe(1)
  expect(ta.value).toBe(DRAFT)
  expect(tab.draft.saved.chips).toEqual([CHIP])
  expect(tab.draft.images).toEqual([image])
  expect(tab.toasts).toEqual([])
})

test('when something new was typed meanwhile, the refused message waits behind "Restore draft"', async () => {
  let fail!: (e: Error) => void
  omp.prompt = () => new Promise((_, reject) => (fail = reject))
  tab.draft.saved = { text: DRAFT, chips: [CHIP] }
  const ta = await show()
  key(ta, 'Enter')
  await settle()
  type(ta, 'something else')
  fail(new Error('omp is gone'))
  await settle()
  expect(ta.value).toBe('something else')
  const toast = tab.toasts.at(-1)!
  expect(toast.text).toBe('composer.sendFailed')
  toast.action!.run()
  await settle()
  expect(ta.value).toBe(`something else\n\n${DRAFT}`)
  expect(tab.draft.saved.chips).toEqual([{ ...CHIP, start: 16, end: 26 }])
})

test('the keys legend shows only while a reply runs and the composer holds text', async () => {
  const ta = await show()
  const legend = () => document.querySelector('.keys')?.textContent ?? null
  type(ta, 'steer this')
  expect(legend()).toBeNull()
  tab.busy = true
  flushSync()
  expect(legend()).toBe('composer.busyKeys')
  type(ta, '  ')
  expect(legend()).toBeNull()
})

test('a pending request: nothing looks busy, the plan folds, the composer keeps one line with its draft untouched; all comes back once answered', async () => {
  tab.todos = [{ name: 'Work', tasks: [{ content: 'Read the code', status: 'completed' }, { content: 'Write the fix', status: 'in_progress' }] }]
  tab.handle({ type: 'agent_start' })
  tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', status: 'running' } })
  await show()
  expect(document.querySelector('.todos.open')).not.toBeNull()
  expect(document.querySelector('.box.busy')).not.toBeNull()
  const ta = document.querySelector('textarea')!
  type(ta, 'one\ntwo\nthree\nfour\nfive')
  ta.setSelectionRange(5, 5)
  tab.draft.images.push({ name: 'a.png', mimeType: 'image/png', data: 'AAAA' } as any)
  flushSync()

  tab.handle({ type: 'extension_ui_request', id: 'ui-1', method: 'input', title: 'Which branch?' })
  flushSync()
  expect(document.querySelector('.todos.open')).toBeNull()
  expect(document.querySelector('.todos .now')?.textContent).toBe('Write the fix')
  expect(document.querySelector('.box.busy')).toBeNull()
  expect(document.querySelector('.kite.flying')).toBeNull()
  // One line: no bar, no images, no subagents line (the header counts them); the draft says what it holds.
  expect(document.querySelector('.box.waiting')).not.toBeNull()
  expect(document.querySelector('.box .bar')).toBeNull()
  expect(document.querySelector('.thumbs')).toBeNull()
  expect(document.querySelector('.subs')).toBeNull()
  expect(document.querySelector('.draft')?.textContent).toBe('composer.draftKept · composer.draftLines 5 · composer.draftImages 1')
  // The same textarea, its text and caret as they were.
  expect(document.querySelector('textarea')).toBe(ta)
  expect(ta.value).toBe('one\ntwo\nthree\nfour\nfive')
  expect(ta.selectionStart).toBe(5)

  tab.ui = []
  flushSync()
  expect(document.querySelector('.todos.open')).not.toBeNull()
  expect(document.querySelector('.box.busy')).not.toBeNull()
  expect(document.querySelector('.box .bar')).not.toBeNull()
  expect(document.querySelector('.thumbs')).not.toBeNull()
  expect(document.querySelector('.subs .now')?.textContent).toBe('Scout')
  expect(ta.value).toBe('one\ntwo\nthree\nfour\nfive')
})

const inBox = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.box button')].find((b) => b.textContent === text) ?? null
const qchips = () => document.querySelectorAll('.qchip').length
const ask = (id: string) => {
  tab.handle({ type: 'extension_ui_request', id, method: 'input', title: 'Which branch?' })
  flushSync()
}

test('while a request waits, the queue is a count that opens and folds it; each request finds it folded', async () => {
  tab.queue = { steering: ['now one'], followUp: ['later one'] }
  await show()
  // Outside a request the queue shows, with no count.
  expect(qchips()).toBe(2)
  expect(inBox('composer.queuedCount 2')).toBeNull()

  ask('ui-1')
  expect(qchips()).toBe(0)
  const count = inBox('composer.queuedCount 2')!
  expect(count.getAttribute('aria-expanded')).toBe('false')
  count.click()
  flushSync()
  expect(count.getAttribute('aria-expanded')).toBe('true')
  expect(qchips()).toBe(2)
  count.click()
  flushSync()
  expect(qchips()).toBe(0)

  // Left open when the request ends, it is folded again at the next one.
  count.click()
  tab.ui = []
  flushSync()
  expect(qchips()).toBe(2)
  expect(inBox('composer.queuedCount 2')).toBeNull()
  ask('ui-2')
  expect(qchips()).toBe(0)
  expect(inBox('composer.queuedCount 2')!.getAttribute('aria-expanded')).toBe('false')

  tab.handle({ type: 'queue_update', steering: [], followUp: [] })
  flushSync()
  expect(inBox('composer.queuedCount 0')).toBeNull()
  expect(document.querySelector('.box [aria-expanded]')).toBeNull()
})

test('while a request waits on a running reply, Stop reply stops it; there is none when nothing runs', async () => {
  await show()
  ask('ui-1')
  expect(inBox('composer.stopReply')).toBeNull()
  tab.handle({ type: 'agent_start' })
  flushSync()
  const stop = inBox('composer.stopReply')!
  expect(stop.title).toBe('composer.stopHint')
  stop.click()
  await settle()
  expect(omp.calls.map((c) => c.command)).toContain('abort_and_restore_queue')
})

test('the / list keeps the command chosen with the arrows in view, its description on a line of its own', async () => {
  tab.commands = Array.from({ length: 30 }, (_, i) => ({ name: `cmd${String(i).padStart(2, '0')}`, description: `does thing ${i}`, input: { hint: '[a|b]' } }))
  const ta = await show()
  type(ta, '/')
  await settle()
  const rows = () => [...document.querySelectorAll<HTMLElement>('.slash .srow')]
  // Every match is listed (/btw, /new and the 30): the last one is past the edge of its box.
  expect(rows()).toHaveLength(32)
  const first = rows().find((r) => r.querySelector('.syntax')?.textContent === '/cmd00[a|b]')!
  expect(first.querySelector('.desc')?.textContent).toBe('does thing 0')
  const seen: Element[] = []
  const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    seen.push(this)
  })
  key(ta, 'ArrowUp')
  expect(rows()[31].classList.contains('sel')).toBe(true)
  expect(seen.at(-1)).toBe(rows()[31])
  key(ta, 'ArrowDown')
  expect(seen.at(-1)).toBe(rows()[0])
  spy.mockRestore()
})

const CATALOG = [
  { name: 'todo', source: 'builtin', description: 'Manage the todo list', input: { hint: '[edit|copy|start <task>]' } },
  { name: 'mcp', source: 'builtin', description: 'Manage MCP servers', subcommands: [
    { name: 'list', description: 'List the servers' },
    { name: 'add', description: 'Add a server', usage: '<name> [--scope project|user]' },
    { name: 'reload', description: 'Reload the servers' },
  ] },
  { name: 'review-pr', source: 'skill', description: 'Review a pull request (`gh` needed)' },
  { name: 'gh:issue', source: 'mcp_prompt', description: 'Open an issue' },
  { name: 'deploy', source: 'custom', description: 'Ship it' },
  { name: 'lint', source: 'extension', description: 'Lint the tree' },
  { name: 'notes', source: 'file', description: 'Project notes' },
] as const

test('the / list marks where a command comes from when it is not omp\'s own', async () => {
  tab.commands = structuredClone(CATALOG) as any
  const ta = await show()
  type(ta, '/')
  await settle()
  const marks = Object.fromEntries([...document.querySelectorAll('.slash .srow')].map((r) => [r.querySelector('.syntax .mono')?.textContent, r.querySelector('.source')?.textContent ?? '']))
  // Its `code` spans show as code.
  const review = [...document.querySelectorAll('.slash .srow')].find((r) => r.querySelector('.syntax .mono')?.textContent === '/review-pr')!
  expect(review.querySelector('.desc code')?.textContent).toBe('gh')
  expect(review.querySelector('.desc')?.textContent).toBe('Review a pull request (gh needed)')
  expect(marks).toMatchObject({ '/todo': '', '/mcp': '', '/btw': '', '/review-pr': 'slash.source.skill', '/gh:issue': 'slash.source.mcp_prompt', '/deploy': 'slash.source.custom', '/lint': 'slash.source.extension', '/notes': 'slash.source.file' })
})

test('/tan is marked as one that never asks, but in Yolo, where nothing does; a command of that name that is not omp\'s is not', async () => {
  const marked = () => !!document.querySelector('.slash .asks-not')
  tab.commands = [{ name: 'tan', source: 'builtin', description: 'Background work' }]
  const ta = await show()
  type(ta, '/ta')
  await settle()
  expect(marked()).toBe(true)
  for (const [mode, is] of [['always-ask', true], ['write', true], ['yolo', false]] as const) {
    tab.approval.info = { profile: mode, own: null }
    flushSync()
    expect([mode, marked()]).toEqual([mode, is])
  }
  tab.approval.info = { profile: 'yolo', own: 'always-ask' }
  flushSync()
  expect(marked()).toBe(true)
  tab.commands = [{ name: 'tan', source: 'custom', description: 'Mine' }]
  flushSync()
  expect(marked()).toBe(false)
})

test('after "/name ", a command\'s subcommands are listed with their usage; Tab completes one, Enter sends what is typed', async () => {
  tab.commands = structuredClone(CATALOG) as any
  const ta = await show()
  const rows = () => [...document.querySelectorAll('.slash .srow')].map((r) => r.textContent?.replace(/\s+/g, ' ').trim())
  type(ta, '/mc')
  key(ta, 'Enter')
  expect(ta.value).toBe('/mcp ')
  await settle()
  expect(rows()).toEqual(['/mcp list List the servers', '/mcp add<name> [--scope project|user] Add a server', '/mcp reload Reload the servers'])
  type(ta, '/mcp re')
  expect(rows()).toEqual(['/mcp reload Reload the servers'])
  key(ta, 'Tab')
  expect(ta.value).toBe('/mcp reload ')
  expect(document.querySelector('.slash')).toBeNull()
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['/mcp reload'])

  // Only offered, the subcommands do not hold back the command alone: /mcp alone opens the servers screen, which reads the list.
  type(ta, '/mcp ')
  key(ta, 'Enter')
  await settle()
  expect(tab.mcp.open).toBe(true)
  expect(omp.prompts.at(-1)).toBe('/mcp list')
  expect(omp.prompts).not.toContain('/mcp')
})

test('a command\'s input hint shows where its argument goes while the argument is empty', async () => {
  tab.commands = structuredClone(CATALOG) as any
  const ta = await show()
  const hint = () => document.querySelector('.mirror .arg-hint')?.textContent
  type(ta, '/todo')
  expect(hint()).toBeUndefined()
  type(ta, '/todo ')
  expect(hint()).toBe('[edit|copy|start <task>]')
  type(ta, '/todo start')
  expect(hint()).toBeUndefined()
  // An unknown command has none.
  type(ta, '/nope ')
  expect(hint()).toBeUndefined()
})

test('omp\'s magic keywords show under the text as typed, with what each does; not in code, inside a word, after a command omp runs itself, nor when turned off', async () => {
  // jevify is off in the profile's config.
  omp.svc.MagicKeywords = async (profile: string) => (profile === 'keywords' ? { enabled: true, jevify: false } : {})
  tab = new TabState('tab-1', '/work', {}, 'keywords')
  tab.commands = structuredClone(CATALOG) as any
  tab.draft.saved = { text: '^fake/model', chips: [{ start: 0, end: 11, token: '^fake/model' }] }
  const ta = await show()
  const marks = () => [...document.querySelectorAll('.mirror mark, .mirror .magic')].map((m) => `${m.tagName === 'MARK' ? 'chip' : m.className.replace(/\s*svelte-\w+/, '')}:${m.textContent}`)
  const note = () => [...document.querySelectorAll('.magic-note > span')].map((s) => s.textContent)

  // Beside a model chip: both are drawn under the text, where they are.
  type(ta, '^fake/model, ultrathink!')
  expect(marks()).toEqual(['chip:^fake/model', 'magic kw-ultrathink:ultrathink'])
  expect(note()).toEqual(['ultrathink magic.ultrathink'])

  type(ta, 'chillax, then workflowz and jevify; `orchestrate` and ultrathink.ts are not')
  expect(marks()).toEqual(['magic kw-chillax:chillax', 'magic kw-workflow:workflowz'])
  expect(note()).toEqual(['chillax magic.chillax', 'workflowz magic.workflow'])

  // A skill or a prompt file sends its text; a command omp runs itself does not.
  type(ta, '/review-pr ultrathink')
  expect(marks()).toEqual(['magic kw-ultrathink:ultrathink'])
  type(ta, '/todo ultrathink')
  expect(marks()).toEqual([])
  expect(document.querySelector('.magic-note')).toBeNull()
})

const TEXT = { name: 'notes.md', kind: 'text', path: '/home/me/docs/my notes.md', size: 2048, mimeType: '', data: '', error: '' }
const chips = () => [...document.querySelectorAll('.file-chip')].map((c) => [c.querySelector('.fname')?.textContent, c.querySelector('.fsize')?.textContent])

/** Pastes what a clipboard holds into the composer. */
function paste(ta: HTMLTextAreaElement, files: File[], uris = '') {
  const e = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'clipboardData', {
    value: { items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })), files, getData: (type: string) => (type === 'text/uri-list' ? uris : '') },
  })
  ta.dispatchEvent(e)
  return e
}

test('the attach button picks files: a text one is read by the agent; a binary or too large one goes by its path only, marked so; each removable', async () => {
  omp.svc.PickFiles = async () => [
    TEXT,
    { name: 'viewer.zip', kind: 'path', path: '/home/me/viewer.zip', size: 14 << 10, mimeType: '', data: '', error: '' },
    { name: 'dump.log', kind: 'path', path: '/var/log/dump.log', size: 6 << 20, mimeType: '', data: '', error: '' },
  ]
  await show()
  document.querySelector<HTMLButtonElement>('.chip.attach')!.click()
  await settle()
  expect(chips()).toEqual([
    ['notes.md', '2.0 KB'],
    ['viewer.zip', '14 KB'],
    ['dump.log', '6.0 MB'],
  ])
  const all = [...document.querySelectorAll('.file-chip')]
  expect(all.map((c) => c.querySelector('.fkind')?.textContent ?? null)).toEqual([null, 'composer.filePathOnly', 'composer.filePathOnly'])
  expect(all[0].getAttribute('title')).toBe('composer.fileHint {"path":"/home/me/docs/my notes.md"}')
  expect(all[1].getAttribute('title')).toBe('composer.filePathHint {"path":"/home/me/viewer.zip"}')
  expect(tab.toasts).toEqual([])
  document.querySelector<HTMLButtonElement>('.file-chip .frm')!.click()
  flushSync()
  expect(chips().map(([n]) => n)).toEqual(['viewer.zip', 'dump.log'])
})

test('pasting files: copied in a file manager they are read by path; held by the page, a text one goes in the message, a binary or large one is refused', async () => {
  const read: string[][] = []
  omp.svc.ReadFiles = async (uris: string[]) => (read.push(uris), [TEXT])
  const ta = await show()
  const e = paste(ta, [], 'file:///home/me/docs/my%20notes.md\r\n# a comment\r\n')
  await settle()
  expect(e.defaultPrevented).toBe(true)
  expect(read).toEqual([['file:///home/me/docs/my%20notes.md']])
  expect(chips()).toEqual([['notes.md', '2.0 KB']])

  paste(ta, [
    new File(['plain text\n'], 'todo.txt', { type: 'text/plain' }),
    new File([new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 1])], 'tool', { type: '' }),
    new File(['x'.repeat((256 << 10) + 1)], 'huge.txt', { type: 'text/plain' }),
  ])
  await settle()
  expect(chips()).toEqual([
    ['notes.md', '2.0 KB'],
    ['todo.txt', '11 B'],
  ])
  expect(tab.toasts.map((x) => x.text)).toEqual([
    'composer.file.binary {"name":"tool","size":"6 B","limit":"256 KB"}',
    'composer.file.tooLargeInline {"name":"huge.txt","size":"256 KB","limit":"256 KB"}',
  ])
  // Plain text pastes as text.
  expect(paste(ta, []).defaultPrevented).toBe(false)
})

test('sending: a text file with a path goes as an @ mention omp reads, a path-only one as a plain line with its path, one without a path its text in a block', async () => {
  tab.draft.files = [
    { name: 'my notes.md', size: 2048, path: '/home/me/docs/my notes.md' },
    { name: 'viewer.zip', size: 14 << 10, path: '/home/me/viewer.zip', pathOnly: true },
    { name: 'dump.log', size: 6 << 20, path: '/var/log/dump.log', pathOnly: true },
    { name: 'todo.txt', size: 11, text: 'run ```tests```\n' },
  ]
  const ta = await show()
  type(ta, 'look at these')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual([
    'look at these\n\n@"/home/me/docs/my notes.md"\n\nAttached file (path only): /home/me/viewer.zip\nAttached file (path only): /var/log/dump.log\n\ntodo.txt:\n````\nrun ```tests```\n````',
  ])
  expect(omp.prompts[0]).not.toContain('@"/home/me/viewer.zip"')
  expect(omp.prompts[0]).not.toContain('@"/var/log/dump.log"')
  expect(tab.draft.files).toEqual([])
  expect(chips()).toEqual([])
})

test('a follow-up message gets a send-now button only while the agent runs; steering has none', async () => {
  tab.queue = { steering: ['now one'], followUp: ['later one'] }
  tab.busy = false
  await show()
  expect(document.querySelector('.qchip .now')).toBeNull()
  tab.busy = true
  flushSync()
  const buttons = document.querySelectorAll<HTMLButtonElement>('.qchip .now')
  expect(buttons).toHaveLength(1)
  expect(buttons[0].closest('.qchip')!.textContent).toContain('later one')
  expect(buttons[0].title).toBe('composer.sendNow')
})

test('a command omp queued as the prompt it made of it shows as it was typed, and is taken back as omp has it', async () => {
  const prompt = '`/guided-goal`: goal mode.\n\n<rough-goal>\nFix it\n</rough-goal>\n\nInterview the user, then call `goal` with `op: "create"`.'
  tab.queue = { steering: [], followUp: [prompt] }
  await show()
  const chip = document.querySelector<HTMLElement>('.qchip')!
  expect(chip.textContent).toContain('/guided-goal Fix it')
  expect(chip.textContent).not.toContain('Interview')
  chip.querySelector<HTMLButtonElement>('button[title="composer.removeQueued"]')!.click()
  await settle()
  expect(omp.calls.find((c) => c.command === 'remove_queued_message')?.params).toEqual({ message: prompt, queue: 'followUp' })
})

// A text that starts with ! runs as a shell command, as in omp's TUI.
const shells = () => omp.calls.filter((c) => c.command === 'bash').map((c) => c.params)

test('!cmd runs a shell command, !!cmd keeps it out of the context, and neither sends a prompt', async () => {
  const ta = await show()
  type(ta, '!git status')
  key(ta, 'Enter')
  await settle()
  type(ta, '!!ls -la')
  key(ta, 'Enter')
  await settle()
  expect(shells()).toEqual([{ command: 'git status' }, { command: 'ls -la', excludeFromContext: true }])
  expect(omp.prompts).toEqual([])
  expect(ta.value).toBe('')
})

test('a lone ! or !! waits for its command: Enter sends nothing, and Run is off', async () => {
  const ta = await show()
  for (const text of ['!', '!!', '! ']) {
    type(ta, text)
    expect(run()!.disabled).toBe(true)
    key(ta, 'Enter')
    await settle()
    expect(ta.value).toBe(text)
  }
  type(ta, 'run !ls')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['run !ls'])
  expect(shells()).toEqual([])
})

test('a ! that starts with pasted text is part of a message, not a command', async () => {
  const ta = await show()
  const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
  paste.clipboardData = { files: [], items: [], types: ['text/plain'], getData: () => '!not a command' }
  ta.dispatchEvent(paste)
  type(ta, '!not a command')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['!not a command'])
  expect(shells()).toEqual([])
})

const bar = () => document.querySelector('.shell-bar')
const run = () => document.querySelector<HTMLButtonElement>('.shell-bar .run')
const seen = () => [...document.querySelectorAll('.who button')].map((b) => b.getAttribute('aria-pressed'))

test('while the text starts with ! the composer is a shell: its own bar in place of the model, the modes and the context', async () => {
  const ta = await show()
  expect(bar()).toBeNull()
  type(ta, '!ls')
  expect(document.querySelector('.box.shell')).not.toBeNull()
  expect(bar()?.querySelector('.folder')?.textContent).toBe('/work')
  expect(document.querySelector('.bar .model')).toBeNull()
  expect(document.querySelector('.attach')).toBeNull()
  type(ta, 'ls')
  expect(document.querySelector('.box.shell')).toBeNull()
  expect(bar()).toBeNull()
  expect(document.querySelector('.bar .model')).not.toBeNull()
})

test('who sees the output is the number of sigils, and choosing it changes them with the caret in place', async () => {
  const ta = await show()
  type(ta, '!ls -la')
  expect(seen()).toEqual(['true', 'false'])
  ta.setSelectionRange(3, 3)
  document.querySelectorAll<HTMLButtonElement>('.who button')[1].click()
  await settle()
  expect(ta.value).toBe('!!ls -la')
  expect(ta.selectionStart).toBe(4)
  expect(document.activeElement).toBe(ta)
  expect(seen()).toEqual(['false', 'true'])
  run()!.click()
  await settle()
  expect(shells()).toEqual([{ command: 'ls -la', excludeFromContext: true }])
})

test('Run is there while the agent works, beside Stop, and off while another command runs', async () => {
  let finish: (r: unknown) => void = () => {}
  omp.bash = () => new Promise((r) => (finish = r))
  const ta = await show()
  tab.busy = true
  type(ta, '!sleep 5')
  expect(bar()?.querySelector('.stop')).not.toBeNull()
  expect(document.querySelector('.keys')).toBeNull()
  run()!.click()
  await settle()
  type(ta, '!ls')
  expect(run()!.disabled).toBe(true)
  finish({ output: '', exitCode: 0, cancelled: false, truncated: false })
  await settle()
  expect(run()!.disabled).toBe(false)
})

test('with an attachment a text that starts with ! is a message, and the composer looks like it', async () => {
  const ta = await show()
  tab.draft.setAttachments([{ mimeType: 'image/png', data: 'AAAA', name: 'a.png' } as Attachment], [])
  type(ta, '!ls')
  await settle()
  expect(bar()).toBeNull()
  expect(document.querySelector('.box.shell')).toBeNull()
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['!ls'])
  expect(shells()).toEqual([])
})

test('in a shell command @ and ^ list nothing and no magic keyword is marked', async () => {
  const asked: string[] = []
  omp.svc.MentionCandidates = async (_id, q) => (asked.push(q), [{ path: 'src/a.ts', dir: false }])
  const ta = await show()
  for (const text of ['!ssh me @ho', '!git show ^fa', '!echo ultrathink']) {
    type(ta, text)
    await new Promise((r) => setTimeout(r, 80))
    await settle()
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(document.querySelector('.magic')).toBeNull()
  }
  expect(asked).toEqual([])
  expect(omp.calls.filter((c) => c.command === 'get_model_picker')).toEqual([])
  // The same text in a message does ask.
  type(ta, 'see me @ho')
  await new Promise((r) => setTimeout(r, 80))
  expect(asked).toEqual(['ho'])
})

test("a suggestion of an added folder says which, and goes in with its whole path; the tab's own by its path from the folder", async () => {
  const hits = [
    { path: 'src/a.ts', dir: false },
    { root: '/srv/my lib', path: 'src/a.ts', dir: false },
    { root: '/srv/other', path: 'src/a.ts', dir: false },
  ]
  omp.svc.MentionCandidates = async () => hits
  const ta = await show()
  const pick = async (i: number) => {
    type(ta, 'see @a')
    await new Promise((r) => setTimeout(r, 80))
    await settle()
    const rows = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')]
    expect(rows.map((r) => r.querySelector('.from')?.textContent ?? '')).toEqual(['', '/srv/my lib', '/srv/other'])
    rows[i].click()
    await settle()
    return ta.value
  }
  expect(await pick(0)).toBe('see @src/a.ts ')
  expect(await pick(1)).toBe('see @"/srv/my lib/src/a.ts" ')
  expect(await pick(2)).toBe('see @"/srv/other/src/a.ts" ')
})

test('the model picker, asked for by its shortcut, brings the usual bar back while it is open', async () => {
  const ta = await show()
  type(ta, '!ls')
  tab.modelPickerOpen = true
  flushSync()
  expect(bar()).toBeNull()
  expect(document.querySelector('.bar .model')).not.toBeNull()
  tab.modelPickerOpen = false
  flushSync()
  expect(bar()).not.toBeNull()
})

test('a loop waiting for its message, or paused, says that the next one repeats: in the empty composer, and beside what is typed', async () => {
  const ta = await show()
  const keys = () => [...document.querySelectorAll('.keys')].map((k) => k.textContent)
  const loop = (state: string | null) => (tab.handle({ type: 'loop_updated', loop: state && { state } }), flushSync())
  loop('waiting')
  expect(ta.placeholder).toBe('composer.placeholderLoop')
  expect(keys()).toEqual([])
  type(ta, 'fix the tests')
  expect(keys()).toEqual(['composer.loopRepeats'])
  // Neither a shell command nor one omp runs itself reaches the agent.
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'compact', source: 'builtin' }] })
  for (const text of ['!ls', '/compact ']) {
    type(ta, text)
    expect(keys()).toEqual([])
  }
  loop('paused')
  type(ta, 'go on')
  expect(ta.placeholder).toBe('composer.placeholderLoopPaused')
  expect(keys()).toEqual(['composer.loopResumes'])
  // Running, it has its message: one typed now is only sent once.
  loop('running')
  expect(ta.placeholder).toBe('composer.placeholder')
  expect(keys()).toEqual([])
  loop(null)
  expect(ta.placeholder).toBe('composer.placeholder')
})

test('a shell command omp refuses comes back to the composer with the text of omp', async () => {
  omp.bash = async () => {
    throw new Error('shell is not available')
  }
  const ta = await show()
  type(ta, '!ls /tmp')
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('!ls /tmp')
  expect(tab.toasts.map((t) => t.text)).toEqual(['shell is not available'])
})

const conv = (id: string, title: string, more = {}) => ({ id, title, preview: '', file: `/s/w/2026_${id}.jsonl`, cwd: '/work', profile: '', modified: new Date().toISOString(), ...more }) as unknown as SessionSummary
/** A tab whose omp says what one that takes addresses does, among these conversations; another machine's with host. */
function among(list: SessionSummary[], state: Record<string, unknown> = { continueShortcuts: ['.'] }, host = '') {
  setConversations(list)
  tab = new TabState('tab-1', '/work', { sessionId: 'own', sessionFile: '/s/w/2026_own.jsonl', ...state }, '', host)
}
const CONVS = [conv('own', 'a plan of its own'), conv('c1', 'Fix a parser'), conv('c2', 'a second one')]
const suggested = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')]
const texts = () => suggested().map((r) => r.textContent!.replace(/\s+/g, ' ').trim())
async function lookFor(ta: HTMLTextAreaElement, text: string) {
  type(ta, text)
  await new Promise((r) => setTimeout(r, 80))
  await settle()
}

const kinds = () => [...document.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')]
const kind = () => kinds().find((k) => k.getAttribute('aria-selected') === 'true')?.textContent
const none = () => document.querySelector('.slash [role="status"]')?.textContent
const FILES = Array.from({ length: 50 }, (_, i) => ({ path: `src/a${i}.ts`, dir: false }))
const TITLES = ['Fix a parser time.now', 'a second one time.now']

test('the @ list opens on the files, alone or with text; the conversations are a tab away, with how many match once something is typed', async () => {
  omp.svc.MentionCandidates = async () => FILES
  among(CONVS)
  const ta = await show()
  await lookFor(ta, 'see @')
  expect(kinds().map((k) => k.textContent)).toEqual(['composer.tabFiles', 'composer.tabChats'])
  expect([kind(), texts().length]).toEqual(['composer.tabFiles', 50])
  key(ta, 'Tab')
  expect(texts()).toEqual(TITLES)
  await lookFor(ta, 'see @a')
  // Typing on keeps the tab; closing the list does not.
  expect([kind(), texts()]).toEqual(['composer.tabChats 2', TITLES])
  key(ta, 'Escape')
  await settle()
  expect(suggested()).toEqual([])
  await lookFor(ta, 'see')
  await lookFor(ta, 'see @a')
  expect([kind(), texts().length]).toEqual(['composer.tabFiles', 50])
})

test('Tab, Shift+Tab and a click change the tab, and neither the text nor the focus; Enter chooses', async () => {
  omp.svc.MentionCandidates = async () => FILES
  among(CONVS)
  const ta = await show()
  ta.focus()
  await lookFor(ta, 'see @a')
  const left = () => [ta.value, ta.selectionStart, document.activeElement === ta]
  key(ta, 'ArrowDown')
  for (const [go, to] of [
    [() => key(ta, 'Tab'), 'composer.tabChats 2'],
    [() => key(ta, 'Tab'), 'composer.tabFiles'],
    [() => key(ta, 'Tab', { shiftKey: true }), 'composer.tabChats 2'],
    [() => key(ta, 'Tab', { shiftKey: true }), 'composer.tabFiles'],
    [() => (kinds()[1].click(), flushSync()), 'composer.tabChats 2'],
  ] as const) {
    go()
    await settle()
    expect(kind()).toBe(to)
    expect(suggested()[0].getAttribute('aria-selected')).toBe('true')
    expect(left()).toEqual(['see @a', 6, true])
  }
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('see Fix a parser ')
})

test('a tab with nothing says so while the other has something; with nothing in either the list closes', async () => {
  let files: unknown[] = []
  omp.svc.MentionCandidates = async () => files
  among(CONVS)
  const ta = await show()
  await lookFor(ta, 'see @second')
  expect([kind(), texts(), none()]).toEqual(['composer.tabFiles', [], 'composer.noFiles'])
  key(ta, 'ArrowDown')
  key(ta, 'Tab')
  expect([texts(), none()]).toEqual([[TITLES[1]], undefined])
  files = FILES
  await lookFor(ta, 'see @src')
  expect([kind(), texts(), none()]).toEqual(['composer.tabChats 0', [], 'composer.noChats'])
  files = []
  await lookFor(ta, 'see @nothing')
  expect(document.querySelector('.slash')).toBeNull()
})

test('on the conversations the text goes on over spaces, until nothing matches; back on the files it goes in quotes', async () => {
  omp.svc.MentionCandidates = async () => FILES
  among(CONVS)
  const ta = await show()
  await lookFor(ta, 'see @fix a')
  expect(document.querySelector('.slash')).toBeNull()
  await lookFor(ta, 'see @fix')
  key(ta, 'Tab')
  await lookFor(ta, 'see @fix a p')
  expect([kind(), texts()]).toEqual(['composer.tabChats 1', [TITLES[0]]])
  key(ta, 'Tab')
  await settle()
  expect([ta.value, ta.selectionStart, kind(), texts().length]).toEqual(['see @"fix a p"', 13, 'composer.tabFiles', 50])
  // The files cannot match a text with spaces out of quotes: they do not keep the list open.
  await lookFor(ta, 'see @fix')
  key(ta, 'Tab')
  await lookFor(ta, 'see @fix nothing')
  expect(document.querySelector('.slash')).toBeNull()
  await lookFor(ta, 'see @fix')
  key(ta, 'Tab')
  await lookFor(ta, 'see @src/a.ts or @fix a')
  key(ta, 'Enter')
  await settle()
  expect([ta.value, document.querySelector('.slash')]).toEqual(['see @src/a.ts or Fix a parser ', null])
})

test('@chat: opens on the conversations; Tab goes to the files and takes the prefix out; the one chosen is a chip, sent as its address', async () => {
  const asked: string[] = []
  omp.svc.MentionCandidates = async (_id, q) => (asked.push(q), FILES)
  among(CONVS)
  const ta = await show()
  await lookFor(ta, 'as in @chat:')
  expect([kind(), texts()]).toEqual(['composer.tabChats', TITLES])
  await lookFor(ta, 'as in @chat:fix a')
  expect([kind(), texts()]).toEqual(['composer.tabChats 1', [TITLES[0]]])
  key(ta, 'Tab')
  await settle()
  expect([ta.value, ta.selectionStart, kind(), texts().length]).toEqual(['as in @"fix a"', 13, 'composer.tabFiles', 50])
  await new Promise((r) => setTimeout(r, 80))
  await settle()
  key(ta, 'Tab')
  expect([ta.value, texts()]).toEqual(['as in @"fix a"', [TITLES[0]]])
  expect(new Set(asked)).toEqual(new Set(['', 'fix a']))
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('as in Fix a parser ')
  expect([...document.querySelectorAll('.mirror mark')].map((m) => m.textContent)).toEqual(['Fix a parser'])
  type(ta, ta.value + 'then')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['as in session://c1 then'])
})

test('no conversations are offered on another machine, nor by an omp that does not take their addresses', async () => {
  omp.svc.MentionCandidates = async () => [{ path: 'src/a.ts', dir: false }]
  among(CONVS, {})
  let ta = await show()
  await lookFor(ta, 'see @a')
  expect([texts(), kinds()]).toEqual([['src/a.ts'], []])
  key(ta, 'Tab')
  await settle()
  expect(ta.value).toBe('see @src/a.ts ')
  unmount(app!)
  document.body.innerHTML = ''
  among(CONVS, undefined, 'server')
  ta = await show()
  for (const text of ['see @a', '@chat:']) {
    await lookFor(ta, text)
    expect(suggested()).toEqual([])
  }
})

test('the state read again does not move the choice in the list', async () => {
  among(CONVS)
  const ta = await show()
  await lookFor(ta, '@chat:')
  key(ta, 'ArrowDown')
  tab.state = { ...tab.state, messageCount: 9 }
  await settle()
  expect(suggested().map((r) => r.getAttribute('aria-selected'))).toEqual(['false', 'true'])
})

test("a title that starts or goes on like something else is only a name: no command, no shell, no list", async () => {
  omp.svc.MentionCandidates = async () => [{ path: 'src/a.ts', dir: false }]
  for (const title of ['!ls -la', '/compact now', 'mail @ana', 'use ^opus']) {
    among([conv('c1', title)])
    const ta = await show()
    await lookFor(ta, '@chat:')
    key(ta, 'Enter')
    await settle()
    ta.setSelectionRange(title.length, title.length)
    ta.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }))
    await new Promise((r) => setTimeout(r, 80))
    await settle()
    expect(document.querySelector('.slash'), title).toBeNull()
    expect(document.querySelector('.box.shell'), title).toBeNull()
    key(ta, 'Enter')
    await settle()
    expect(omp.prompts.pop(), title).toBe('session://c1')
    unmount(app!)
    app = null
    document.body.innerHTML = ''
  }
})

test('a queued message shows the title, and taken back is a chip again, sent as it was', async () => {
  among(CONVS)
  const ta = await show()
  tab.queue = { steering: [], followUp: ['go on as in session://c1, please'] }
  await settle()
  expect(document.querySelector('.qchip')!.textContent).toContain('go on as in Fix a parser, please')
  tab.draft.restore(['go on as in session://c1, please'], [], false)
  await settle()
  expect(ta.value).toBe('go on as in Fix a parser, please')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['go on as in session://c1, please'])
})

const REFS = { repo: true, uncommitted: 2, staged: 0, base: 'main', branches: ['feature/x', 'main'], commits: [{ sha: 'abc1234', title: 'Fix the parser' }] }

test('in a repository Git is a third tab, read once as the list opens and not at each key', async () => {
  let read = 0
  omp.svc.GitRefs = async () => (read++, REFS)
  omp.svc.MentionCandidates = async () => FILES
  among(CONVS)
  const ta = await show()
  expect(read).toBe(0)
  await lookFor(ta, 'see @')
  expect(kinds().map((k) => k.textContent)).toEqual(['composer.tabFiles', 'composer.tabChats', 'composer.tabGit'])
  key(ta, 'Tab', { shiftKey: true })
  expect(texts()).toEqual(['git.uncommitted composer.draftFiles 2', 'git.since {"base":"main"}', 'feature/x', 'main', 'abc1234 Fix the parser'])
  for (const text of ['see @t', 'see @the', 'see @the parser']) await lookFor(ta, text)
  expect([kind(), texts(), read]).toEqual(['composer.tabGit 1', ['abc1234 Fix the parser'], 1])
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('see abc1234 Fix the parser ')
  await lookFor(ta, ta.value + 'on @git:feat')
  expect([kind(), read]).toEqual(['composer.tabGit 1', 2])
  key(ta, 'Enter')
  await settle()
  await lookFor(ta, ta.value + 'with @git:unc')
  key(ta, 'Enter')
  await settle()
  expect(ta.value).toBe('see abc1234 Fix the parser on feature/x with git.uncommitted ')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['see git://commit/abc1234 on git://branch/feature/x with git://diff'])
})

test('Git is no tab outside a repository, where @git: is a path', async () => {
  const asked: string[] = []
  omp.svc.GitRefs = async () => ({ repo: false })
  omp.svc.MentionCandidates = async (_id, q) => (asked.push(q), FILES)
  among(CONVS)
  const ta = await show()
  await lookFor(ta, 'see @')
  expect(kinds()).toHaveLength(2)
  await lookFor(ta, 'see @git:x')
  expect([asked.at(-1), kind()]).toEqual(['git:x', 'composer.tabFiles'])
})

test('the files do not wait for git; its tab says it is reading until it comes', async () => {
  let come = (_: unknown) => {}
  omp.svc.GitRefs = () => new Promise((r) => (come = r))
  omp.svc.MentionCandidates = async () => FILES
  among(CONVS)
  tab.changes.inRepo = true
  const ta = await show()
  await lookFor(ta, 'see @')
  expect(texts()).toHaveLength(50)
  key(ta, 'Tab', { shiftKey: true })
  expect([texts(), none()]).toEqual([[], 'composer.readingGit'])
  come(REFS)
  await settle()
  expect(texts()).toHaveLength(5)
  // Leaving @git: for the conversations takes the prefix out, spaces and all.
  await lookFor(ta, 'see @git:the parser')
  key(ta, 'Tab', { shiftKey: true })
  await settle()
  expect([ta.value, kind()]).toEqual(['see @the parser', 'composer.tabChats 0'])
})

test('a queued message that mentions git shows it by name, and taken back is a chip again', async () => {
  among([])
  const ta = await show()
  tab.queue = { steering: [], followUp: ['read git://branch/feature/x, now'] }
  await settle()
  expect(document.querySelector('.qchip')!.textContent).toContain('read feature/x, now')
  tab.draft.restore(['read git://branch/feature/x, now (git://diff)'], [], false)
  await settle()
  expect(ta.value).toBe('read feature/x, now (git.uncommitted)')
  key(ta, 'Enter')
  await settle()
  expect(omp.prompts).toEqual(['read git://branch/feature/x, now (git://diff)'])
})

const item = (kind: string, number: number, title: string, more = {}) => ({ kind, number, title, state: 'open', isDraft: false, author: 'ana', updatedAt: '2026-01-01T00:00:00Z', url: `https://github.com/o/r/${kind}/${number}`, ...more })
const ITEMS = [item('pr', 1234, 'Speed up <b>startup</b>', { isDraft: true }), item('issue', 7, 'Crash on save')]
const GIT_ROWS = ['git.uncommitted composer.draftFiles 2', 'git.since {"base":"main"}', 'feature/x', 'main', 'abc1234 Fix the parser']
const ITEM_ROWS = ['#1234 Speed up <b>startup</b> forge.draft', '#7 Crash on save']
const note = () => document.querySelector('.slash .forge')?.textContent
const chosen = () => suggested().findIndex((r) => r.getAttribute('aria-selected') === 'true')
/** the queries omp was asked the forge with */
const forgeAsked = () => omp.calls.filter((c) => c.command === 'get_forge_items').map((c) => c.params)
const forgeFails = (code: string, message: string) => async () => {
  throw new Error(`omprpc: get_forge_items failed (${code}): ${message}`)
}
/** Past the pause a search waits for. */
const pause = async () => {
  await new Promise((r) => setTimeout(r, 450))
  await settle()
}
/** A repository with the Git tab open. */
async function gitTab(text = 'see @') {
  omp.svc.GitRefs = async () => REFS
  among([])
  const ta = await show()
  await lookFor(ta, text)
  if (kind() && !kind()!.startsWith('composer.tabGit')) key(ta, 'Tab', { shiftKey: true })
  await settle()
  return ta
}

describe('pull requests and issues in the Git tab', () => {
  test('are asked for as the tab opens, and come under the rest, the chosen row still chosen', async () => {
    let come = (_: unknown) => {}
    omp.forge = () => new Promise((r) => (come = r))
    omp.svc.GitRefs = async () => REFS
    omp.svc.MentionCandidates = async () => FILES
    among([])
    const ta = await show()
    await lookFor(ta, 'see @')
    expect(forgeAsked()).toEqual([])
    key(ta, 'Tab', { shiftKey: true })
    await settle()
    expect([texts(), note(), forgeAsked()]).toEqual([GIT_ROWS, 'forge.looking', [{}]])
    key(ta, 'ArrowUp')
    expect(chosen()).toBe(4)
    come({ forge: 'github', repo: 'o/r', items: ITEMS })
    await settle()
    expect([texts(), note(), chosen()]).toEqual([[...GIT_ROWS, ...ITEM_ROWS], undefined, 4])
    expect(document.querySelector('.slash b')).toBeNull()
  })

  test('what is typed filters those there at once, and the list is kept; the one chosen is a chip sent as its address', async () => {
    omp.forge = async () => ({ forge: 'github', repo: 'o/r', items: ITEMS })
    const ta = await gitTab()
    await lookFor(ta, 'see @start')
    expect(texts()).toEqual([ITEM_ROWS[0]])
    await lookFor(ta, 'see @12')
    expect(texts()).toContain(ITEM_ROWS[0])
    key(ta, 'Enter')
    await settle()
    expect(ta.value).toMatch(/^see (abc1234 Fix the parser|#1234) $/)
    await lookFor(ta, '')
    await lookFor(ta, 'see @git:#1234')
    key(ta, 'Enter')
    await settle()
    await lookFor(ta, ta.value + 'and @git:crash')
    key(ta, 'Enter')
    await settle()
    expect(ta.value).toBe('see #1234 and #7 ')
    key(ta, 'Enter')
    await settle()
    expect(omp.prompts).toEqual(['see pr://1234 and issue://7'])
    expect(forgeAsked()).toEqual([{}])
  })

  test('with nothing for it the forge is searched, once the typing pauses; then the list closes if it has nothing either', async () => {
    omp.forge = async ({ query }) => ({ forge: 'github', repo: 'o/r', items: !query ? ITEMS : query === 'memory leak' ? [item('pr', 90, 'Free what the cache holds')] : [] })
    const ta = await gitTab()
    for (const text of ['see @mem', 'see @memory', 'see @memory leak']) await lookFor(ta, text)
    expect([texts(), note(), forgeAsked()]).toEqual([[], 'forge.looking', [{}]])
    await pause()
    expect([texts(), forgeAsked()]).toEqual([['#90 Free what the cache holds'], [{}, { query: 'memory leak' }]])
    await lookFor(ta, 'see @memory leaks here')
    await pause()
    expect(document.querySelector('.slash')).toBeNull()
  })

  test('a number finds one that is not of the list, closed too, and only that one', async () => {
    omp.forge = async ({ query, state }) => ({ forge: 'github', repo: 'o/r', items: !query ? ITEMS : state === 'all' ? [item('issue', 400, 'As in 123'), item('pr', 123, 'The old one', { state: 'merged' })] : [] })
    const ta = await gitTab()
    await lookFor(ta, 'see @123')
    expect(texts().at(-1)).toBe(ITEM_ROWS[0])
    await pause()
    expect(texts().slice(-2)).toEqual([ITEM_ROWS[0], '#123 The old one forge.merged'])
    expect(forgeAsked().at(-1)).toEqual({ query: '123', state: 'all' })
  })

  test('an answer to an earlier search that comes after the later one changes nothing', async () => {
    const come: Record<string, (v: unknown) => void> = {}
    omp.forge = ({ query }) => (query ? new Promise((r) => (come[query] = r)) : Promise.resolve({ items: ITEMS }))
    const ta = await gitTab()
    await lookFor(ta, 'see @first')
    await pause()
    await lookFor(ta, 'see @second')
    await pause()
    come.second({ items: [item('pr', 2, 'Two')] })
    await settle()
    expect(texts()).toEqual(['#2 Two'])
    come.first({ items: [item('pr', 1, 'One')] })
    await settle()
    expect(texts()).toEqual(['#2 Two'])
  })

  test.each([
    ['cli_missing', 'GitHub CLI (gh) is not installed. Install it from https://cli.github.com/.', 'forge.missing'],
    ['signed_out', 'GitHub CLI is not authenticated. Run `gh auth login`.', 'forge.signedOut'],
    ['signed_out', 'GitLab CLI is not authenticated. Run `glab auth login`.', undefined],
    ['cli_missing', 'Neither GitHub CLI (gh) nor GitLab CLI (glab) is installed.', undefined],
    ['no_repository', 'The session directory has no Git repository with a remote.', undefined],
  ])('%s: the rest of the tab is as ever, with a line for what is missing', async (code, message, says) => {
    omp.forge = forgeFails(code, message)
    const ta = await gitTab()
    expect([texts(), note()]).toEqual([GIT_ROWS, says])
    await lookFor(ta, 'see @nothing')
    await pause()
    expect([document.querySelector('.slash'), forgeAsked()]).toEqual([null, [{}]])
  })

  test('of a repository on GitLab nothing is listed, searched for or said, a number either', async () => {
    omp.forge = async () => ({ forge: 'gitlab', repo: 'gitlab.com/o/r', items: [item('mr', 3, 'Merge me'), item('issue', 7, 'Crash on save')] })
    const ta = await gitTab()
    expect([texts(), note()]).toEqual([GIT_ROWS, undefined])
    for (const query of ['git:7', 'git:#123', 'git:crash']) {
      await lookFor(ta, `see @${query}`)
      await pause()
      expect([document.querySelector('.slash'), forgeAsked()]).toEqual([null, [{}]])
    }
  })

  test.each([
    ['GitLab', async () => ({ forge: 'gitlab', repo: 'gitlab.com/o/r', items: [item('issue', 7, 'Crash on save')] })],
    ['GitLab without glab', forgeFails('cli_missing', 'GitLab CLI (glab) is not installed.')],
  ])('on another machine, of a repository on %s the @ opens no list', async (_, forge) => {
    omp.forge = forge
    among([], undefined, 'box')
    const ta = await show()
    for (const text of ['see @', 'see @7']) {
      await lookFor(ta, text)
      await pause()
      expect([document.querySelector('.slash'), forgeAsked()]).toEqual([null, [{}]])
    }
  })

  test('a tab that sleeps is not woken for the list: what came before shows, and it is asked for once awake', async () => {
    omp.forge = async () => ({ items: ITEMS })
    omp.svc.GitRefs = async () => REFS
    among([])
    tab.asleep = true
    const ta = await show()
    await lookFor(ta, 'see @git:')
    expect([texts(), note(), forgeAsked()]).toEqual([GIT_ROWS, undefined, []])
    tab.asleep = false
    await settle()
    expect([texts(), forgeAsked()]).toEqual([[...GIT_ROWS, ...ITEM_ROWS], [{}]])
    tab.asleep = true
    await lookFor(ta, 'see @git:crash')
    expect(texts()).toEqual([ITEM_ROWS[1]])
    await lookFor(ta, 'see @git:elsewhere')
    await pause()
    expect(forgeAsked()).toEqual([{}])
  })

  test('with an omp that has no such command the tab is as it was, and it is not asked again', async () => {
    omp.forge = async () => {
      throw new Error('omprpc: get_forge_items failed: Unknown command: get_forge_items')
    }
    const ta = await gitTab()
    expect([texts(), note()]).toEqual([GIT_ROWS, undefined])
    await lookFor(ta, 'see @fix')
    await pause()
    expect([texts(), forgeAsked()]).toEqual([['abc1234 Fix the parser'], [{}]])
  })

  test('on another machine its omp lists them, in the only tab; a path typed there is not searched for', async () => {
    const asked: string[] = []
    omp.svc.GitRefs = async () => (asked.push('refs'), REFS)
    omp.svc.MentionCandidates = async () => (asked.push('files'), FILES)
    omp.forge = async () => ({ items: ITEMS })
    among(CONVS, undefined, 'box')
    const ta = await show()
    await lookFor(ta, 'see @')
    expect([kinds().length, texts(), asked]).toEqual([1, ITEM_ROWS, []])
    await lookFor(ta, 'see @src/a.ts')
    await pause()
    expect([document.querySelector('.slash'), forgeAsked()]).toEqual([null, [{}]])
    await lookFor(ta, 'see @crash')
    key(ta, 'Tab')
    await settle()
    expect(ta.value).toBe('see #7 ')
  })

  test('on another machine without gh the line names it, and only while nothing is typed after the @', async () => {
    omp.forge = forgeFails('cli_missing', 'GitHub CLI (gh) is not installed.')
    among([], undefined, 'box')
    const ta = await show()
    await lookFor(ta, 'see @')
    expect(note()).toBe('forge.missingOn {"host":"box"}')
    await lookFor(ta, 'see @src')
    expect(document.querySelector('.slash')).toBeNull()
  })
})

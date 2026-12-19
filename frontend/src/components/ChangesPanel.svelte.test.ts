// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// FileDiff answers when the test says: each call waits for its file's diff.
const go = vi.hoisted(() => {
  const pending = new Map<string, (d: { text: string; binary: boolean; tooLarge: boolean }) => void>()
  /** each patch copied, as the files it holds */
  const copies: string[][] = []
  const svc = {
    FileDiff: (_tab: string, path: string) => new Promise((resolve) => pending.set(path, resolve)),
    ExistingFiles: async () => [],
    CopyPatch: async (_tab: string, paths: string[]) => void copies.push(paths),
  }
  return { pending, copies, svc }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import ChangesPanel from './ChangesPanel.svelte'
import { newTranscript } from '../lib/transcript'
import type { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  go.pending.clear()
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

const file = (path: string) => ({ path, status: 'modified', staged: false, unstaged: true, binary: false, stamp: '1', added: 1, deleted: 1 })
const unified = (path: string, before: string, after: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${before}\n+${after}\n`

test('a file chosen next shows nothing of the one before, until its own diff is read', async () => {
  const files = [file('a.go'), file('b.py')]
  const tab = {
    id: 'tab-1',
    cwd: '/w',
    changes: { repo: true, root: '/w', files },
    shownChanges: files,
    touched: new Set<string>(),
    toolWritten: new Map<string, string>(),
    replyWritten: new Set<string>(),
    duringChanges: [],
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    changesTouchedOnly: false,
    toast: vi.fn(),
    view: { changesFile: null },
  } as unknown as TabState
  app = mount(ChangesPanel, { target: document.body, props: { tab, onClose: () => {} } })
  flushSync()
  const pick = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))!.click()
  const view = () => document.querySelector('.view')!

  pick('a.go')
  await settle()
  go.pending.get('a.go')!({ text: unified('a.go', 'func old() {}', 'func run() {}'), binary: false, tooLarge: false })
  await settle()
  expect(view().querySelector('.diff')?.textContent).toContain('func run() {}')
  expect(view().querySelector('.diff .hljs-keyword')?.textContent).toBe('func')

  pick('b.py')
  await settle()
  // b.py's diff is still on its way: a.go's is not shown under b.py's name.
  expect(view().querySelector('header')?.textContent).toContain('b.py')
  expect(view().querySelector('.diff')).toBeNull()
  expect(view().querySelector('.loading')).not.toBeNull()

  go.pending.get('b.py')!({ text: unified('b.py', 'x = 1', 'def run(): pass'), binary: false, tooLarge: false })
  await settle()
  expect(view().querySelector('.diff')?.textContent).toContain('def run(): pass')
  expect(view().querySelector('.diff')?.textContent).not.toContain('func')
  expect(view().querySelector('.diff .hljs-keyword')?.textContent).toBe('def')
})

test('the file and its diff open come back with the tab', async () => {
  const files = [file('a.go'), file('b.py')]
  const tab = {
    id: 'tab-1',
    cwd: '/w',
    changes: { repo: true, root: '/w', files },
    shownChanges: files,
    touched: new Set<string>(),
    toolWritten: new Map<string, string>(),
    replyWritten: new Set<string>(),
    duringChanges: [],
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    changesTouchedOnly: false,
    toast: vi.fn(),
    view: { changesFile: null },
  } as unknown as TabState
  app = mount(ChangesPanel, { target: document.body, props: { tab, onClose: () => {} } })
  flushSync()
  ;[...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes('b.py'))!.click()
  flushSync()
  go.pending.get('b.py')!({ text: unified('b.py', 'x = 1', 'x = 2'), binary: false, tooLarge: false })
  await settle()
  // Another tab shows, then this one again: a new panel on the same tab.
  unmount(app)
  app = mount(ChangesPanel, { target: document.body, props: { tab, onClose: () => {} } })
  await settle()
  go.pending.get('b.py')?.({ text: unified('b.py', 'x = 1', 'x = 2'), binary: false, tooLarge: false })
  await settle()
  expect(document.querySelector('.file.on')?.textContent).toContain('b.py')
  expect(document.querySelector('.diff')?.textContent).toContain('x = 2')
})

function noRepoTab(changes: object) {
  return {
    id: 'tab-1',
    cwd: '/w',
    changes,
    shownChanges: [],
    touched: new Set<string>(),
    toolWritten: new Map<string, string>(),
    replyWritten: new Set<string>(),
    duringChanges: [],
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    changesTouchedOnly: false,
    toast: vi.fn(),
    readChanges: vi.fn(async () => {}),
    view: { changesFile: null },
  } as unknown as TabState
}

test('git unavailable and no repository say different things; the first offers its error and a retry', async () => {
  const broken = noRepoTab({ repo: false, root: '', prefix: '', files: [], gitError: 'exec: "git": executable file not found in $PATH' })
  app = mount(ChangesPanel, { target: document.body, props: { tab: broken, onClose: () => {} } })
  flushSync()
  const note = document.querySelector('.git-error')!
  expect(note.textContent).toContain('changes.noGit')
  expect(note.textContent).not.toContain('changes.noRepo')
  expect(note.querySelector('details pre')?.textContent).toBe('exec: "git": executable file not found in $PATH')
  note.querySelector<HTMLButtonElement>('.link')!.click()
  expect(broken.readChanges).toHaveBeenCalledOnce()
  unmount(app)

  app = mount(ChangesPanel, { target: document.body, props: { tab: noRepoTab({ repo: false, root: '', prefix: '', files: [] }), onClose: () => {} } })
  flushSync()
  expect(document.querySelector('.git-error')).toBeNull()
  expect(document.querySelector('.note')?.textContent).toBe('changes.noRepo')
})

test('with the filter on: a file named by a write and one changed during a bash run are listed, the bash one with its command; one changed outside any tool stays apart, and is copied only when chosen', async () => {
  go.copies.length = 0
  const files = [file('gen.go'), file('notes.md')]
  const tab = $state({
    id: 'tab-1',
    cwd: '/w',
    changes: { repo: true, root: '/w', files: [...files, file('user.txt')] },
    shownChanges: files,
    duringChanges: [file('user.txt')],
    touched: new Set(['notes.md']),
    toolWritten: new Map([['gen.go', 'go generate ./...']]),
    replyWritten: new Set(['user.txt']),
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    changesTouchedOnly: true,
    changesShowDuring: false,
    changesCopyDuring: false,
    toast: vi.fn(),
    view: { changesFile: null },
  })
  app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
  flushSync()
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))
  const copy = () => document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!
  const include = () => document.querySelector<HTMLInputElement>('.others-group input[type="checkbox"]')!

  expect(row('notes.md')?.querySelector('.agent')).not.toBeNull()
  expect(row('gen.go')?.querySelector('.by-tool')?.getAttribute('title')).toBe('changes.byTool {"tool":"go generate ./..."}')
  // Outside any tool: not listed, only counted under the list.
  expect(row('user.txt')).toBeUndefined()
  const others = document.querySelector<HTMLButtonElement>('.others')!
  expect(others.textContent).toContain('changes.others 1')
  expect(copy().textContent?.trim()).toBe('changes.copyListed 2')

  // Shown, it stands apart with its hollow mark, and the patch still leaves it out.
  others.click()
  flushSync()
  expect(document.querySelector('.others-group')?.contains(row('user.txt')!)).toBe(true)
  expect(row('user.txt')?.querySelector('.during')).not.toBeNull()
  expect(include().checked).toBe(false)
  expect(copy().textContent?.trim()).toBe('changes.copyListed 2')
  // Chosen, the button counts it; left out again, it does not.
  include().click()
  flushSync()
  expect(copy().textContent?.trim()).toBe('changes.copyListed 3')
  include().click()
  flushSync()
  copy().click()
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md'])

  include().click()
  flushSync()
  copy().click()
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md', 'user.txt'])
})

test('the count beside the title is what the patch copies; the legend says what the marks mean; a file changed during a run or the reply says so beside its name and when reverting', async () => {
  go.copies.length = 0
  const files = [file('gen.go'), file('notes.md')]
  const tab = $state({
    id: 'tab-1',
    cwd: '/w',
    changes: { repo: true, root: '/w', files: [...files, file('user.txt')] },
    shownChanges: files,
    duringChanges: [file('user.txt')],
    touched: new Set(['notes.md']),
    toolWritten: new Map([['gen.go', 'go generate ./...']]),
    replyWritten: new Set(['user.txt']),
    transcript: newTranscript(),
    subagents: { byId: {} },
    working: false,
    blocked: false,
    changesTouchedOnly: true,
    changesShowDuring: false,
    changesCopyDuring: false,
    toast: vi.fn(),
    view: { changesFile: null },
  })
  app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
  flushSync()
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))!
  const count = () => document.querySelector('.side header .small')?.textContent
  const label = () => document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!.textContent?.trim()
  const others = () => document.querySelector<HTMLButtonElement>('.others')!
  const include = () => document.querySelector<HTMLInputElement>('.others-group input[type="checkbox"]')!
  const click = (e: HTMLElement) => (e.click(), flushSync())

  expect([count(), label()]).toEqual(['2', 'changes.copyListed 2'])
  click(others())
  click(include())
  expect([count(), label()]).toEqual(['3', 'changes.copyListed 3'])
  // Folded away, the others leave the patch, and the count with them.
  click(others())
  expect([count(), label()]).toEqual(['2', 'changes.copyListed 2'])
  click(others())
  expect([count(), label()]).toEqual(['3', 'changes.copyListed 3'])
  // What the button copies is what the count said.
  click(document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!)
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md', 'user.txt'])

  // Each mark, with what it means in words, without hovering.
  const legend = [...document.querySelectorAll('.legend > span')].map((s) => s.textContent?.trim())
  expect(legend).toEqual(['● changes.legendTouched', '◐ changes.legendTool', '◌ changes.legendDuring'])

  const origin = () => document.querySelector('.view .origin')?.textContent?.trim()
  const revertNote = () => {
    click(document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.revert"]')!)
    const note = document.querySelector('.confirm .confirm-note')?.textContent?.trim()
    click([...document.querySelectorAll<HTMLButtonElement>('.confirm .btn')].find((b) => b.textContent === 'changes.cancel')!)
    return note
  }
  click(row('gen.go'))
  expect(origin()).toBe('changes.byTool {"tool":"go generate ./..."}')
  expect(revertNote()).toBe('changes.revertNoteTool {"tool":"go generate ./..."}')
  click(row('user.txt'))
  expect(origin()).toBe('changes.duringShort')
  expect(revertNote()).toBe('changes.revertNoteDuring')
  // Named by a tool call: nothing to warn about.
  click(row('notes.md'))
  expect(origin()).toBeUndefined()
  expect(revertNote()).toBeUndefined()
})

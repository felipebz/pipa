// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// FileDiff answers when the test says: each call waits for its file's diff.
const go = vi.hoisted(() => {
  const pending = new Map<string, (d: { text: string; binary: boolean; tooLarge: boolean }) => void>()
  const svc = {
    FileDiff: (_tab: string, path: string) => new Promise((resolve) => pending.set(path, resolve)),
    ExistingFiles: async () => [],
  }
  return { pending, svc }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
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
    agentWritten: new Set<string>(),
    transcript: newTranscript(),
    subagents: {},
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
    agentWritten: new Set<string>(),
    transcript: newTranscript(),
    subagents: {},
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
    agentWritten: new Set<string>(),
    transcript: newTranscript(),
    subagents: {},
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

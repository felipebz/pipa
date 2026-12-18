// @vitest-environment happy-dom
// Files shown in a conversation open in the editor at their line.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  const calls: unknown[][] = []
  const state = { existing: [] as string[], editorFails: false }
  const svc = {
    OpenInEditor: async (...a: unknown[]) => {
      calls.push(['OpenInEditor', ...a])
      if (state.editorFails) throw new Error('code: not found')
    },
    OpenPath: async (...a: unknown[]) => void calls.push(['OpenPath', ...a]),
    ExistingFiles: async (base: string, paths: string[]) => {
      calls.push(['ExistingFiles', base, paths])
      return paths.filter((p) => state.existing.includes(p))
    },
  }
  return { calls, state, svc }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, call: vi.fn(), errorText: (e: Error) => e.message }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import ToolCard from './ToolCard.svelte'
import Markdown from './Markdown.svelte'
import { conversationLinks } from '../lib/markdown'
import { conversationFiles } from '../lib/open'
import type { ToolRun } from '../lib/transcript'

let app: Record<string, unknown> | null = null
let failures: string[] = []
beforeEach(() => {
  go.calls.length = 0
  go.state.existing = []
  go.state.editorFails = false
  failures = []
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function show(component: any, props: Record<string, unknown>) {
  const links = conversationFiles(() => '/w', (m) => failures.push(m))
  app = mount(component, { target: document.body, props, context: new Map([[conversationLinks, links]]) })
  await settle()
}
async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
const el = (sel: string) => document.querySelector(sel) as HTMLElement
const opened = () => go.calls.filter((c) => c[0] !== 'ExistingFiles')
function run(name: string, args: object, text: string, details?: object): ToolRun {
  return { id: name, name, args, status: 'done', result: { content: [{ type: 'text', text }], details } }
}
function click(e: HTMLElement, init: MouseEventInit = {}) {
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }))
}

test('a read opens where it starts reading; Ctrl+click shows the file instead', async () => {
  await show(ToolCard, { run: run('read', { path: 'src/a.go:50-60' }, 'package a') })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([['OpenInEditor', '/w', 'src/a.go', 50, 0]])
  // The card did not open or close: the click was the file's.
  expect(el('.body')).toBeNull()
  go.calls.length = 0
  click(el('.head .file-link'), { ctrlKey: true })
  await settle()
  expect(opened()).toEqual([['OpenPath', '/w', 'src/a.go']])
})

test('an edit opens at its first change, and each diff line at its place in the new file', async () => {
  await show(ToolCard, { run: run('edit', { input: '@@:open src/a.go\n' }, 'ok', { diff: ' 2|a\n-3|old\n+3|new\n 4|b' }) })
  click(el('.head .file-link'))
  const numbers = [...document.querySelectorAll<HTMLElement>('.diff .ln.open')]
  expect(numbers.map((n) => n.textContent)).toEqual(['2', '3', '3', '4'])
  click(numbers[1])
  click(numbers[3])
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', '/w', 'src/a.go', 3, 0],
    ['OpenInEditor', '/w', 'src/a.go', 3, 0],
    ['OpenInEditor', '/w', 'src/a.go', 4, 0],
  ])
})

test('a grep line opens at its line, from the folder grep ran in', async () => {
  await show(ToolCard, { run: run('grep', { pattern: 'A' }, '# src/\n## a.go\n*4|func A()\n...\n 9|  A()', { cwd: '/w/sub' }) })
  click(el('.head'))
  await settle()
  const lines = [...document.querySelectorAll<HTMLElement>('.listing button.lines')]
  click(lines[1])
  click(el('.listing .path'))
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', '/w/sub', 'src/a.go', 9, 0],
    ['OpenInEditor', '/w/sub', 'src/a.go', 4, 0],
  ])
})

test('a compiler error in shell output opens there, once the file is found', async () => {
  go.state.existing = ['./cmd/main.go']
  await show(ToolCard, { run: run('bash', { command: 'go build ./...' }, './cmd/main.go:12:5: undefined: foo\nvendor/x.go:3:1: gone') })
  click(el('.head'))
  await settle()
  const refs = [...document.querySelectorAll<HTMLElement>('.out .ref')]
  expect(refs.map((r) => r.textContent)).toEqual(['./cmd/main.go:12:5'])
  expect([...document.querySelectorAll('.out')].at(-1)!.textContent).toContain('vendor/x.go:3:1: gone')
  click(refs[0])
  await settle()
  expect(opened()).toEqual([['OpenInEditor', '/w', './cmd/main.go', 12, 5]])
})

test('inline code naming a file of the conversation opens it; other code stays text', async () => {
  go.state.existing = ['src/a.go']
  await show(Markdown, { text: 'See `src/a.go:12`, `nope.go` and `npm`.' })
  const named = [...document.querySelectorAll<HTMLElement>('code.file-ref')]
  expect(named.map((c) => c.textContent)).toEqual(['src/a.go:12'])
  // npm is not a file name: only the two candidates were asked about.
  expect(go.calls.find((c) => c[0] === 'ExistingFiles')).toEqual(['ExistingFiles', '/w', ['src/a.go', 'nope.go']])
  click(named[0])
  await settle()
  expect(opened()).toEqual([['OpenInEditor', '/w', 'src/a.go', 12, 0]])
})

test('when the editor fails, the failure shows and the file shows in its folder', async () => {
  go.state.editorFails = true
  await show(ToolCard, { run: run('write', { path: 'b.go', content: 'package b' }, 'ok') })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', '/w', 'b.go', 1, 0],
    ['OpenPath', '/w', 'b.go'],
  ])
  expect(failures).toEqual(['editor.failed {"error":"code: not found"}'])
})

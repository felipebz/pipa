// @vitest-environment happy-dom
// Files shown in a conversation open in the editor at their line.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  const calls: unknown[][] = []
  const state = { existing: [] as string[], editorFails: false }
  const edit = (method: string) => async (...a: unknown[]) => {
    calls.push([method, ...a])
    if (state.editorFails) throw new Error('code: not found')
  }
  const svc = {
    OpenInEditor: edit('OpenInEditor'),
    OpenLink: edit('OpenLink'),
    OpenPath: async (...a: unknown[]) => void calls.push(['OpenPath', ...a]),
    OpenURL: async (...a: unknown[]) => void calls.push(['OpenURL', ...a]),
    // existing are whole paths; one ending in / is a folder. An address is read as resolveLink does (links.go).
    ExistingFiles: async (_tab: string, bases: string[], paths: string[]) => {
      calls.push(['ExistingFiles', bases, paths])
      const at = (path: string) => (state.existing.includes(path) ? { path, dir: false } : state.existing.includes(`${path}/`) ? { path, dir: true } : null)
      const out: Record<string, { base: string; path: string; dir: boolean }> = {}
      for (const p of paths) {
        const name = decodeURIComponent(p.replace(/[?#].*/, '').replace(/^file:\/\/(\/(?=[A-Z]:))?/, ''))
        for (const base of /^(\/|[A-Z]:[\\/])/.test(name) ? [''] : bases) {
          const found = at(base ? `${base}/${name.replace(/^\.\//, '')}` : name)
          if (!found) continue
          out[p] = { base, ...found }
          break
        }
      }
      return out
    },
    ReadImage: async (...a: unknown[]) => (calls.push(['ReadImage', ...a]), { mimeType: 'image/png', data: 'AAAA' }),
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
/** the machine the conversation runs on, '' for this one */
let host = ''
/** the folders added to the conversation */
let dirs = $state<string[]>([])
beforeEach(() => {
  dirs = []
  host = ''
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
  const links = conversationFiles(() => ({ id: 'tab-1', host }), () => '/w', () => dirs, (m) => failures.push(m))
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
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', 'src/a.go', 50, 0]])
  // The card did not open or close: the click was the file's.
  expect(el('.body')).toBeNull()
  go.calls.length = 0
  click(el('.head .file-link'), { ctrlKey: true })
  await settle()
  expect(opened()).toEqual([['OpenPath', 'tab-1', '/w', 'src/a.go']])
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
    ['OpenInEditor', 'tab-1', '/w', 'src/a.go', 3, 0],
    ['OpenInEditor', 'tab-1', '/w', 'src/a.go', 3, 0],
    ['OpenInEditor', 'tab-1', '/w', 'src/a.go', 4, 0],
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
    ['OpenInEditor', 'tab-1', '/w/sub', 'src/a.go', 9, 0],
    ['OpenInEditor', 'tab-1', '/w/sub', 'src/a.go', 4, 0],
  ])
})

test('a compiler error in shell output opens there, once the file is found', async () => {
  go.state.existing = ['/w/cmd/main.go']
  await show(ToolCard, { run: run('bash', { command: 'go build ./...' }, './cmd/main.go:12:5: undefined: foo\nvendor/x.go:3:1: gone') })
  click(el('.head'))
  await settle()
  const refs = [...document.querySelectorAll<HTMLElement>('.out .ref')]
  expect(refs.map((r) => r.textContent)).toEqual(['./cmd/main.go:12:5'])
  expect([...document.querySelectorAll('.out')].at(-1)!.textContent).toContain('vendor/x.go:3:1: gone')
  click(refs[0])
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', './cmd/main.go', 12, 5]])
})

test('inline code naming a file of the conversation opens it; other code stays text', async () => {
  go.state.existing = ['/w/src/a.go']
  await show(Markdown, { text: 'See `src/a.go:12`, `nope.go` and `npm`.' })
  const named = [...document.querySelectorAll<HTMLElement>('code.file-ref')]
  expect(named.map((c) => c.textContent)).toEqual(['src/a.go:12'])
  // npm is not a file name: only the two candidates were asked about.
  expect(go.calls.find((c) => c[0] === 'ExistingFiles')).toEqual(['ExistingFiles', ['/w'], ['src/a.go', 'nope.go']])
  click(named[0])
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', 'src/a.go', 12, 0]])
})

test('when the editor fails, the failure shows and the file shows in its folder', async () => {
  go.state.editorFails = true
  await show(ToolCard, { run: run('write', { path: 'b.go', content: 'package b' }, 'ok') })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', 'tab-1', '/w', 'b.go', 0, 0],
    ['OpenPath', 'tab-1', '/w', 'b.go'],
  ])
  expect(failures).toEqual(['editor.failed {"error":"code: not found"}'])
})

test.each([
  ['a read of the whole file', run('read', { path: 'src/a.go' }, 'package a')],
  ['a read of its last lines', run('read', { path: 'src/a.go:-60' }, 'package a')],
  ['a write', run('write', { path: 'src/a.go', content: 'package a' }, 'ok')],
  ['an edit that says no line', run('edit', { input: '@@:open src/a.go\n' }, 'ok')],
])('%s opens the file with no line', async (_, call) => {
  await show(ToolCard, { run: call })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', 'src/a.go', 0, 0]])
})

test('a page a read fetched opens in the browser, and its lines are no links', async () => {
  const page = { kind: 'url', url: 'https://example.com/a.txt' }
  await show(ToolCard, { run: { ...run('read', { path: 'https://example.com/a.txt:10-11' }, '10:one\n11:two', page), id: 'page' } })
  const link = el('.head .file-link')
  expect(link.title).toBe('browser.openHint')
  click(link)
  // Ctrl+click has no folder to show: the page opens all the same.
  click(link, { ctrlKey: true })
  click(el('.head'))
  await settle()
  expect(opened()).toEqual([
    ['OpenURL', 'https://example.com/a.txt'],
    ['OpenURL', 'https://example.com/a.txt'],
  ])
  expect([...document.querySelectorAll('.diff .ln')].map((n) => n.textContent)).toEqual(['10', '11'])
  expect(document.querySelector('.diff .ln.open')).toBeNull()
})

test('a read of a page still running opens the address of the call', async () => {
  await show(ToolCard, { run: { id: 'r', name: 'read', args: { path: 'http://localhost:5173/' }, status: 'running' } })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([['OpenURL', 'http://localhost:5173/']])
})

test("one of omp's own places opens the file behind it, at the line", async () => {
  await show(ToolCard, { run: { ...run('read', { path: 'skill://demo:6-7' }, '6:# Demo\n7:', { resolvedPath: '/skills/demo/SKILL.md' }), id: 'skill' } })
  expect(el('.head .file-link').title).toBe('viewer.openHint')
  click(el('.head .file-link'))
  click(el('.head'))
  await settle()
  click([...document.querySelectorAll<HTMLElement>('.diff .ln.open')][1])
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', 'tab-1', '/w', '/skills/demo/SKILL.md', 6, 0],
    ['OpenInEditor', 'tab-1', '/w', '/skills/demo/SKILL.md', 7, 0],
  ])
})

test("an edit of one of omp's own places opens the file its result names", async () => {
  await show(ToolCard, { run: run('edit', { input: '@@:open local://plan.md\n' }, 'ok', { diff: ' 2|a\n+3|new', path: '/s/local/plan.md' }) })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', '/s/local/plan.md', 3, 0]])
})

test.each([
  ['read', run('read', { path: 'issue://12' }, '1:Title\n2:Body', { contentType: 'text/markdown' }), 'issue://12'],
  ['write', { ...run('write', { path: 'local://a.md', content: 'a' }, 'refused'), status: 'error' as const }, 'local://a.md'],
  ['edit', { ...run('edit', { input: '@@:open local://a.md\n@@:find\nold\n@@:rep\nnew\n' }, 'refused'), status: 'error' as const }, 'local://a.md'],
])("one of omp's own places with no file known is plain text: %s", async (tool, call, address) => {
  await show(ToolCard, { run: { ...call, id: `no file: ${tool}` } })
  if (!el('.body')) click(el('.head'))
  await settle()
  expect(el('.body')).not.toBeNull()
  expect(el('.head .sum').textContent!.trim()).toBe(address)
  expect(document.querySelector('.head .file-link')).toBeNull()
  expect(document.querySelector('.ln.open')).toBeNull()
})

test('a file omp found elsewhere opens there, from the card and from its lines', async () => {
  const text = "[Path 'sheets/a.txt' not found; resolved to 'web/out/sheets/a.txt' via suffix match]\n[web/out/sheets/a.txt#65AA]\n5:one\n6:two\n7:three\n8:four"
  const source = { type: 'path', value: '/w/web/out/sheets/a.txt' }
  await show(ToolCard, { run: { ...run('read', { path: 'sheets/a.txt:5-8' }, text, { meta: { source } }), id: 'elsewhere' } })
  click(el('.head .file-link'))
  click(el('.head'))
  await settle()
  const numbers = [...document.querySelectorAll<HTMLElement>('.diff .ln.open')]
  expect(numbers.map((n) => n.textContent)).toEqual(['5', '6', '7', '8'])
  click(numbers[2])
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', 'tab-1', '/w', '/w/web/out/sheets/a.txt', 5, 0],
    ['OpenInEditor', 'tab-1', '/w', '/w/web/out/sheets/a.txt', 7, 0],
  ])
})

test('a Windows path is a file', async () => {
  await show(ToolCard, { run: run('read', { path: 'C:\\src\\a.go:50-60' }, 'package a') })
  click(el('.head .file-link'))
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/w', 'C:\\src\\a.go', 50, 0]])
})

const code = () => [...document.querySelectorAll<HTMLElement>('code.file-ref')].map((c) => [c.textContent, c.title.split('\n')[0]])

test('a path is looked for in the folder, then in those added to the conversation, in order; its hint is the file it opens', async () => {
  dirs = ['/lib', '/other']
  go.state.existing = ['/w/both.go', '/lib/both.go', '/lib/src/only.go', '/lib/twice.go', '/other/twice.go', '/lib/docs/']
  await show(Markdown, { text: 'See `both.go`, `src/only.go:3`, `twice.go`, `docs/`, `none.go`, [the docs](docs), [it](src/only.go "Only") and [web](https://x.dev).' })
  expect(code()).toEqual([
    ['both.go', '/w/both.go'],
    ['src/only.go:3', '/lib/src/only.go'],
    ['twice.go', '/lib/twice.go'],
  ])
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a')]
  expect(links.map((a) => a.title)).toEqual(['/lib/docs', 'Only\n/lib/src/only.go', ''])
  for (const c of document.querySelectorAll<HTMLElement>('code.file-ref')) click(c)
  click(links[0])
  click(links[1])
  await settle()
  expect(opened()).toEqual([
    ['OpenInEditor', 'tab-1', '/w', 'both.go', 0, 0],
    ['OpenInEditor', 'tab-1', '/lib', 'src/only.go', 3, 0],
    ['OpenInEditor', 'tab-1', '/lib', 'twice.go', 0, 0],
    ['OpenLink', 'tab-1', '/lib', 'docs', 0, 0],
    ['OpenLink', 'tab-1', '/lib', 'src/only.go', 0, 0],
  ])
})

test.each([
  ['src/app.go:42', '/w/src/app.go', 'src/app.go', 42, 0],
  ['app.go:42', '/w/app.go', './app.go', 42, 0],
  ['src/app.go:42:5', '/w/src/app.go', 'src/app.go', 42, 5],
  ['src/app.go:42-50', '/w/src/app.go', 'src/app.go', 42, 0],
  ['app.go:42-50', '/w/app.go', './app.go', 42, 0],
  ['src/app.go(42)', '/w/src/app.go', 'src/app.go', 42, 0],
  ['src/app.go(42,5)', '/w/src/app.go', 'src/app.go', 42, 5],
  ['src/app.go#L42', '/w/src/app.go', 'src/app.go', 42, 0],
  ['src/app.go#L42C5', '/w/src/app.go', 'src/app.go', 42, 5],
  ['src/app.go#L42-L50', '/w/src/app.go', 'src/app.go', 42, 0],
  ['my%20src/app.go:42', '/w/my src/app.go', 'my src/app.go', 42, 0],
  ['<my src/app.go#L42>', '/w/my src/app.go', 'my src/app.go', 42, 0],
  ['/abs/app.go:42', '/abs/app.go', '/abs/app.go', 42, 0],
  ['file:///abs/my%20src/app.go:42', '/abs/my src/app.go', 'file:///abs/my src/app.go', 42, 0],
  [String.raw`C:\src\App.cs:42`, 'C:/src/App.cs', 'C:/src/App.cs', 42, 0],
  [String.raw`<C:\my src\App.cs(42,5)>`, 'C:/my src/App.cs', 'C:/my src/App.cs', 42, 5],
  ['C:/my%20src/App.cs#L42C5', 'C:/my src/App.cs', 'C:/my src/App.cs', 42, 5],
  ['file:///C:/src/App.cs#L42', 'C:/src/App.cs', 'file:///C:/src/App.cs', 42, 0],
])('a link to a file opens it at its line: %s', async (href, file, opens, line, col) => {
  go.state.existing = [file]
  await show(Markdown, { text: `See [it](${href}).` })
  expect(el('a').title).toBe(file)
  click(el('a'))
  await settle()
  expect(opened()).toEqual([['OpenLink', 'tab-1', '/w', opens, line, col]])
  go.calls.length = 0
  click(el('a'), { ctrlKey: true })
  await settle()
  expect(opened()).toEqual([['OpenPath', 'tab-1', '/w', opens]])
})

test.each([
  ['app.go:42', '/w/app.go:42', './app.go:42'],
  ['src/app.go#L42', '/w/src/app.go#L42', 'src/app.go%23L42'],
  ['docs%20(2024)', '/w/docs (2024)/', 'docs (2024)'],
  ['a%20b.go', '/w/a%20b.go', 'a%2520b.go'],
])('a file or folder with that very name comes first: %s', async (href, file, opens) => {
  go.state.existing = ['/w/app.go', '/w/src/app.go', '/w/docs', '/w/a b.go', file]
  await show(Markdown, { text: `See [it](${href}).` })
  expect(el('a').title).toBe(file.replace(/\/$/, ''))
  click(el('a'))
  await settle()
  expect(opened()).toEqual([['OpenLink', 'tab-1', '/w', opens, 0, 0]])
})

test('a link to a file of an added folder keeps its line', async () => {
  dirs = ['/lib']
  go.state.existing = ['/lib/src/only.go']
  await show(Markdown, { text: '[it](src/only.go#L7)' })
  expect(el('a').title).toBe('/lib/src/only.go')
  click(el('a'))
  await settle()
  expect(opened()).toEqual([['OpenLink', 'tab-1', '/lib', 'src/only.go', 7, 0]])
})

test('a link to a file not there yet is looked for again at the click, and says what fails', async () => {
  await show(Markdown, { text: '[it](src/new.go:7)' })
  expect(el('a').title).toBe('')
  go.state.editorFails = true
  click(el('a'))
  await settle()
  expect(opened()).toEqual([
    ['OpenLink', 'tab-1', '/w', 'src/new.go', 7, 0],
    ['OpenPath', 'tab-1', '/w', 'src/new.go'],
  ])
  expect(failures).toEqual(['message.linkFailed {"error":"code: not found"}'])
})

test('adding or removing a folder looks for the paths again: a link comes with it and goes with it', async () => {
  go.state.existing = ['/lib/a.go', '/lib/b.md', '/other/a.go']
  await show(Markdown, { text: 'See `a.go` and [b](b.md).' })
  const link = () => el('a').title
  expect([code(), link()]).toEqual([[], ''])
  dirs = ['/lib']
  await settle()
  expect([code(), link()]).toEqual([[['a.go', '/lib/a.go']], '/lib/b.md'])
  dirs = ['/other']
  await settle()
  expect([code(), link()]).toEqual([[['a.go', '/other/a.go']], ''])
  dirs = []
  await settle()
  expect([code(), link()]).toEqual([[], ''])
  // Not there any more, it is what it was: text.
  click(el('code'))
  await settle()
  expect(opened()).toEqual([])
})

test('an image and a file named in output are found in an added folder too', async () => {
  dirs = ['/lib']
  go.state.existing = ['/lib/shot.png', '/lib/x_test.go']
  await show(Markdown, { text: '![a shot](shot.png)' })
  expect(go.calls.filter((c) => c[0] === 'ReadImage')).toEqual([['ReadImage', 'tab-1', '/lib', 'shot.png']])
  unmount(app!)
  await show(ToolCard, { run: { ...run('bash', { command: 'go test' }, 'x_test.go:7: no'), id: 'another' } })
  click(el('.head'))
  await settle()
  expect(el('.out .ref').title.split('\n')[0]).toBe('/lib/x_test.go')
  go.calls.length = 0
  click(el('.out .ref'))
  await settle()
  expect(opened()).toEqual([['OpenInEditor', 'tab-1', '/lib', 'x_test.go', 7, 0]])
})

// The same paths exist here: in a conversation on another machine they are other files.
describe('a conversation on another machine', () => {
  beforeEach(() => {
    host = 'box'
    go.state.existing = ['src/a.go', '/abs/app.go', 'shot.png']
  })
  const elsewhere = 'host.files {"host":"box"}'

  test.each(['src/a.go:3', '/abs/app.go', 'file:///abs/app.go', 'shot.png'])('a link to a file opens nothing here, and says why: %s', async (href) => {
    await show(Markdown, { text: `[it](${href})` })
    for (const ctrlKey of [false, true]) {
      document.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey }))
      await settle()
    }
    expect(go.calls).toEqual([])
    expect(failures).toEqual([elsewhere, elsewhere])
  })

  test('a web page opens as ever', async () => {
    await show(Markdown, { text: '[it](https://example.com/a)' })
    document.querySelector('a')!.click()
    await settle()
    expect(go.calls).toEqual([['OpenURL', 'https://example.com/a']])
    expect(failures).toEqual([])
  })

  test('code and output that name files stay text, and an image says where it is', async () => {
    await show(Markdown, { text: 'See `src/a.go`.\n\n<img src="shot.png">' })
    expect(document.querySelector('code.file-ref')).toBeNull()
    expect(document.body.textContent).toContain('message.imageOnHost')
    expect(go.calls).toEqual([])
  })

  test("a tool's file is no link; the page it read is", async () => {
    await show(ToolCard, { run: { id: 'c1', name: 'read', args: { path: 'src/a.go' }, status: 'done' } })
    expect(document.querySelector('.file-link')).toBeNull()
    unmount(app!)
    await show(ToolCard, { run: { id: 'c2', name: 'read', args: { path: 'https://example.com/a' }, status: 'done' } })
    document.querySelector<HTMLButtonElement>('.file-link')!.click()
    await settle()
    expect(go.calls).toEqual([['OpenURL', 'https://example.com/a']])
  })

  test('a running command says its output comes at the end, until it does; one here does not', async () => {
    const run = (over = {}) => ({ run: { id: 'c1', name: 'bash', args: { command: 'make' }, status: 'running', ...over } })
    await show(ToolCard, run())
    expect(document.body.textContent).toContain('tool.outputAtEnd')
    unmount(app!)
    await show(ToolCard, run({ status: 'done', result: { content: [{ type: 'text', text: 'built' }] } }))
    expect(document.body.textContent).not.toContain('tool.outputAtEnd')
    unmount(app!)
    host = ''
    await show(ToolCard, run())
    expect(document.body.textContent).not.toContain('tool.outputAtEnd')
  })
})

// @vitest-environment happy-dom
// The files omp keeps under local://, from the text that names them to what opens.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  return { calls: [] as unknown[][], old: false, asked: [] as unknown[][], answer: null as null | (() => Promise<unknown>) }
})
const ROOT = '/h/s/local'
/** As omp answers them (modes/local-file-editor.ts). */
const files: Record<string, string> = { 'local://PLAN.md': `${ROOT}/PLAN.md`, 'local://3.log': `${ROOT}/3.log`, 'local://a%20b#1.md': `${ROOT}/a b#1.md`, 'local://shot.png': `${ROOT}/shot.png`, 'local://run.sh': `${ROOT}/run.sh` }
vi.mock('../lib/bridge', () => {
  const said = (method: string) => async (...a: unknown[]) => void go.calls.push([method, ...a])
  return {
    svc: {
      ExistingFiles: async (_tab: string, [base]: string[], targets: string[]) =>
        Object.fromEntries(targets.flatMap((t) => (t.startsWith(`${ROOT}/`) ? [[t, { base, path: decodeURIComponent(t), dir: false }]] : []))),
      OpenInEditor: said('OpenInEditor'),
      OpenLink: said('OpenLink'),
      OpenPath: said('OpenPath'),
      ReadText: async (...a: unknown[]) => (go.calls.push(['ReadText', ...a]), 'one\ntwo\nthree'),
      ReadImage: async (...a: unknown[]) => (go.calls.push(['ReadImage', ...a]), { error: '', mimeType: 'image/png', data: 'AAAA' }),
    },
    call: async (id: string, command: string, params?: { target: string }) => {
      go.asked.push([id, command, ...(params ? [params.target] : [])])
      if (go.old) throw new Error(`Unknown command: ${command}`)
      if (command === 'get_local_files') return { files: [] }
      await go.answer?.()
      if (params!.target.includes('..')) throw new Error('Path traversal (..) is not allowed in local:// URLs')
      if (!files[params!.target]) throw new Error(`Local file not found: ${params!.target}`)
      return { path: files[params!.target] }
    },
    errorText: (e: Error) => e.message,
  }
})
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import Markdown from './Markdown.svelte'
import ToolCard from './ToolCard.svelte'
import { LocalFiles, findLocals, localAddress } from '../lib/localFiles.svelte'
import { conversationLinks } from '../lib/markdown'
import { conversationFiles } from '../lib/open'
import { viewer } from '../lib/viewer.svelte'

const mounted: Record<string, unknown>[] = []
let failures: string[] = []
let host = ''
let locals: LocalFiles
beforeEach(() => {
  go.calls.length = 0
  go.asked.length = 0
  go.old = false
  go.answer = null
  failures = []
  host = ''
  locals = new LocalFiles({ id: 'tab-1', ready: async () => true })
})
afterEach(() => {
  viewer.close()
  for (const app of mounted.splice(0)) unmount(app)
  document.body.innerHTML = ''
})
async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
async function show(component: any, props: Record<string, unknown>) {
  const links = conversationFiles(() => ({ id: 'tab-1', host, locals }), () => '/w', () => [], (m) => failures.push(m))
  mounted.push(mount(component, { target: document.body, props, context: new Map([[conversationLinks, links]]) }))
  await settle()
}
const all = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)]
async function click(e: HTMLElement, init: MouseEventInit = {}) {
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
  await settle()
}
const asked = () => go.asked.filter(([, c]) => c === 'resolve_local_file').map(([, , target]) => target)
const output = (name: string, args: object, text: string, details?: object) => ({ run: { id: name + text.length, name, args, status: 'done', result: { content: [{ type: 'text', text }], details } } })

test('a link and inline code open in pipa, at the line named; nothing is resolved before the click', async () => {
  await show(Markdown, { text: '[the plan](local://PLAN.md) and `local://PLAN.md:2-3`' })
  expect(go.asked).toEqual([['tab-1', 'get_local_files']])
  await click(all('a')[0])
  expect(viewer.file).toMatchObject({ path: `${ROOT}/PLAN.md` })
  await click(all('code')[0])
  expect(viewer.file).toMatchObject({ path: `${ROOT}/PLAN.md`, line: 2 })
  expect(asked()).toEqual(['local://PLAN.md', 'local://PLAN.md'])
  expect(failures).toEqual([])
})

test('the other types and Ctrl+click go on as with any file, by the path omp gives', async () => {
  await show(Markdown, { text: '`local://3.log:120-180` [log](local://3.log:120) [plan](local://PLAN.md) [sh](local://run.sh) [odd](local://a%20b#1.md)' })
  await click(all('code')[0])
  await click(all('a')[0])
  await click(all('a')[1], { ctrlKey: true })
  await click(all('a')[2])
  await click(all('a')[3], { ctrlKey: true })
  expect(go.calls).toEqual([
    ['OpenInEditor', 'tab-1', '/w', `${ROOT}/3.log`, 120, 0],
    ['OpenLink', 'tab-1', '/w', `${ROOT}/3.log`, 120, 0],
    ['OpenPath', 'tab-1', '/w', `${ROOT}/PLAN.md`],
    ['OpenLink', 'tab-1', '/w', `${ROOT}/run.sh`, 0, 0],
    ['OpenPath', 'tab-1', '/w', `${ROOT}/a b%231.md`],
  ])
})

test('a code block, a folder and a pattern stay text', async () => {
  await show(Markdown, { text: '```\nlocal://PLAN.md\n```\n\n`local://` `local://<name>.md` `local://*.log` `see local://PLAN.md`' })
  expect(all('[data-local], .file-ref')).toEqual([])
  await click(all('pre code')[0])
  expect(go.asked.filter(([, c]) => c !== 'get_local_files')).toEqual([])
})

test('a file that is gone, and one omp refuses, say so', async () => {
  await show(Markdown, { text: '`local://old.md:3` [up](local://../x.md)' })
  await click(all('code')[0])
  await click(all('a')[0])
  expect(failures).toEqual(['message.localGone {"file":"local://old.md"}', 'message.linkFailed {"error":"Path traversal (..) is not allowed in local:// URLs"}'])
  expect([viewer.file, go.calls]).toEqual([null, []])
})

test('with an omp that does not say where they are, they are text, until another omp serves the tab', async () => {
  go.old = true
  await show(Markdown, { text: '[plan](local://PLAN.md) `local://PLAN.md`' })
  await show(ToolCard, output('bash', { command: 'make' }, 'x\n[cut: local://3.log]'))
  await click(all('.head')[0])
  const clickable = () => all('a[href], code.file-ref, button.ref').length
  expect(clickable()).toBe(0)
  await click(all('.md a')[0])
  expect([asked(), failures]).toEqual([[], []])
  expect(go.asked).toHaveLength(1)
  go.old = false
  locals.started()
  await settle()
  expect(clickable()).toBe(3)
})

test('on another machine a link says where the file is, and the rest is text', async () => {
  host = 'server'
  await show(Markdown, { text: '[plan](local://PLAN.md) `local://PLAN.md`' })
  expect(all('code.file-ref')).toEqual([])
  await click(all('a')[0])
  expect([go.asked, failures]).toEqual([[], ['host.files {"host":"server"}']])
})

test('outside a conversation they are text', async () => {
  mounted.push(mount(Markdown, { target: document.body, props: { text: '[plan](local://PLAN.md) `local://PLAN.md`' } }))
  await settle()
  expect(all('a[href], .file-ref')).toEqual([])
})

test('what is asked for while omp answers opens in its place', async () => {
  let answer = () => {}
  go.answer = () => new Promise<void>((r) => (answer = r))
  await show(Markdown, { text: '`local://PLAN.md` `local://shot.png`' })
  await click(all('code')[0])
  const first = answer
  await click(all('code')[1])
  answer()
  await settle()
  first()
  await settle()
  expect(viewer.file).toMatchObject({ path: `${ROOT}/shot.png` })
})

test.each([
  ['bash', { command: 'make' }, 'a\n[cut: local://3.log]', undefined],
  ['read', { path: 'a.ts' }, '[a.ts#12AB]\n1:let a\n2:let b\n[cut: local://3.log]', undefined],
  ['read', { path: 'a.ts' }, 'let a\n[cut: local://3.log]', undefined],
  ['web_thing', { q: 'x' }, 'a\n[cut: local://3.log]', undefined],
  ['eval', { language: 'py', code: 'x' }, 'x', { cells: [{ code: 'x', language: 'python', output: 'a\n[cut: local://3.log]', status: 'complete' }] }],
])('where a card of %s says what it cut, that opens', async (name, args, text, details) => {
  await show(ToolCard, output(name, args, text, details))
  if (!document.querySelector('.body')) await click(all('.head')[0])
  expect(all('button.ref').map((b) => b.textContent)).toEqual(['local://3.log'])
  expect(document.body.textContent).toContain('[cut: local://3.log]')
  await click(all('button.ref')[0])
  expect(go.calls).toEqual([['OpenInEditor', 'tab-1', '/w', `${ROOT}/3.log`, 0, 0]])
})

test('the addresses in a text', () => {
  expect(findLocals('[cut: local://3.log] … read local://3.log:10-20], see local://a/b.md. xlocal://no local://').map((f) => f.local)).toEqual(['local://3.log', 'local://3.log:10-20', 'local://a/b.md'])
  expect(['local://my plan.md', 'LOCAL://a.md', 'local://a/', 'local:a.md', 'x local://a.md'].map(localAddress)).toEqual(['local://my plan.md', 'LOCAL://a.md', undefined, undefined, undefined])
})

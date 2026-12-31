// @vitest-environment happy-dom
// From a click in the conversation to the viewer, and what its buttons and links do.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  const calls: unknown[][] = []
  const disk = new Map<string, string>()
  const said = (method: string) => async (...a: unknown[]) => void calls.push([method, ...a])
  /** An address as resolveLink reads it (links.go). */
  const resolve = (base: string, address: string) => {
    const name = decodeURIComponent(address.replace(/[?#].*/, ''))
    if (/^(\/|[A-Z]:)/.test(name)) return name
    const parts = `${base}/${name}`.split(/[\\/]/)
    const out: string[] = []
    for (const p of parts) p === '..' ? out.pop() : p !== '.' && out.push(p)
    return out.join('/')
  }
  const svc = {
    ExistingFiles: async (_tab: string, bases: string[], targets: string[]) => {
      const out: Record<string, unknown> = {}
      for (const t of targets) for (const base of [...bases].reverse()) if (disk.has(resolve(base, t))) out[t] = { base, path: resolve(base, t), dir: false }
      return out
    },
    ReadText: async (_tab: string, t: string) => disk.get(resolve('', t))!,
    ReadImage: async (_tab: string, base: string, t: string) => (disk.has(resolve(base, t)) ? { error: '', mimeType: 'image/png', data: btoa(resolve(base, t)) } : { error: 'unreadable' }),
    OpenInEditor: said('OpenInEditor'),
    OpenLink: said('OpenLink'),
    OpenPath: said('OpenPath'),
    OpenURL: said('OpenURL'),
    ShowInFolder: said('ShowInFolder'),
  }
  return { calls, disk, svc }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, call: vi.fn(), errorText: (e: Error) => e.message }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import FileViewerHost from './FileViewerHost.test.svelte'
import Markdown from './Markdown.svelte'
import ToolCard from './ToolCard.svelte'
import { conversationLinks } from '../lib/markdown'
import { conversationFiles } from '../lib/open'
import { cardText } from '../lib/tools'
import { applyEvent, fromHistory, newTranscript, type ToolRun } from '../lib/transcript'
import { viewer } from '../lib/viewer.svelte'

const mounted: Record<string, unknown>[] = []
beforeEach(() => {
  go.calls.length = 0
  go.disk.clear()
  HTMLImageElement.prototype.decode = async () => {}
})
afterEach(() => {
  viewer.close()
  flushSync()
  for (const app of mounted.splice(0)) unmount(app)
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
/** Shows a part of the conversation in /w, with the window's viewer beside it. */
async function show(component: any, props: Record<string, unknown>) {
  const chat = document.body.appendChild(document.createElement('div'))
  chat.id = 'chat'
  mounted.push(mount(component, { target: chat, props, context: new Map([[conversationLinks, conversationFiles(() => ({ id: 'tab-1', host: '' }), () => '/w', () => ['/lib'], (m) => void go.calls.push(['fail', m]))]]) }))
  mounted.push(mount(FileViewerHost, { target: document.body }))
  await settle()
}
const el = (sel: string) => document.querySelector<HTMLElement>(sel)!
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog .bar button')].find((b) => b.textContent === label || b.title === label)!
async function click(e: HTMLElement, init: MouseEventInit = {}) {
  e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
  await settle()
}
const read = (path: string, details?: object, content: object[] = [{ type: 'text', text: 'x' }]): ToolRun => ({ id: path, name: 'read', args: { path }, status: 'done', result: { content, details } }) as ToolRun

test('a link and inline code open the viewer; Ctrl+click and other types go on as they did', async () => {
  go.disk.set('/w/docs/a.md', '# A').set('/lib/n.txt', 'one\ntwo').set('/w/app.go', 'x')
  await show(Markdown, { text: '[a](docs/a.md), `n.txt:2`, [go](app.go:3)' })
  const [a, code, link] = [el('#chat a'), el('#chat code'), document.querySelectorAll<HTMLElement>('#chat a')[1]]
  expect(code.title).toBe('/lib/n.txt\nviewer.openHint')
  await click(a)
  expect([el('dialog h2').textContent, el('dialog h2').title, el('dialog .md').textContent!.trim()]).toEqual(['a.md', '/w/docs/a.md', 'A'])
  await click(button('viewer.close'))
  expect(el('dialog')).toBeNull()
  await click(code)
  expect([el('dialog h2').title, el('dialog .marked').textContent]).toEqual(['/lib/n.txt', 'two'])
  await click(button('viewer.close'))
  expect(go.calls).toEqual([])
  await click(a, { ctrlKey: true })
  await click(code, { ctrlKey: true })
  await click(link)
  expect(el('dialog')).toBeNull()
  expect(go.calls).toEqual([
    ['OpenPath', 'tab-1', '/w', 'docs/a.md'],
    ['OpenPath', 'tab-1', '/lib', 'n.txt'],
    ['OpenLink', 'tab-1', '/w', './app.go', 3, 0],
  ])
})

test('so do a file a command printed, at its line, and one a search found, from the folder it ran in', async () => {
  go.disk.set('/w/n.txt', 'one\ntwo').set('/w/sub/a.md', 'a\nb\nc').set('/w/a.md', 'wrong')
  await show(ToolCard, { run: { id: 'sh', name: 'bash', args: { command: 'lint' }, status: 'done', result: { content: [{ type: 'text', text: 'n.txt:2: a word' }] } } })
  await click(el('.head'))
  await click(el('.out .ref'))
  expect([el('dialog h2').title, el('dialog .marked').textContent]).toEqual(['/w/n.txt', 'two'])
  await click(button('viewer.close'))
  unmount(mounted.shift()!)
  el('#chat').remove()
  await show(ToolCard, { run: { id: 'gr', name: 'grep', args: { pattern: 'c' }, status: 'done', result: { content: [{ type: 'text', text: '# a.md\n*3|c' }], details: { cwd: '/w/sub' } } } })
  await click(el('.head'))
  await click(el('.listing button.lines'))
  expect([el('dialog h2').title, el('dialog .marked').textContent]).toEqual(['/w/sub/a.md', 'c'])
  expect(go.calls).toEqual([])
})

test('relative links and images start from the folder of the file, and a link shows its file in the same viewer', async () => {
  go.disk.set('/w/docs/a.md', '![s](img/s.png) [b](sub/b.md#top) [code](../app.go:7) [web](https://example.com/)').set('/w/docs/img/s.png', '-').set('/w/docs/sub/b.md', '[up](../c.txt)').set('/w/docs/c.txt', 'c').set('/w/app.go', 'x')
  // Files of the same names where the conversation is: not the ones meant.
  go.disk.set('/w/sub/b.md', 'wrong').set('/w/img/s.png', '-').set('/w/c.txt', 'wrong')
  await show(Markdown, { text: '[a](docs/a.md)' })
  await click(el('#chat a'))
  expect(el('dialog img').getAttribute('src')).toBe(`data:image/png;base64,${btoa('/w/docs/img/s.png')}`)
  const links = () => [...document.querySelectorAll<HTMLElement>('dialog .md a')]
  const [b, code, web] = links()
  await click(code)
  await click(web)
  expect(go.calls).toEqual([
    ['OpenLink', 'tab-1', '/w/docs', '../app.go', 7, 0],
    ['OpenURL', 'https://example.com/'],
  ])
  await click(b)
  expect(document.querySelectorAll('dialog')).toHaveLength(1)
  expect(el('dialog h2').title).toBe('/w/docs/sub/b.md')
  await click(links()[0])
  expect([el('dialog h2').title, el('dialog .source').textContent!.trim()]).toEqual(['/w/docs/c.txt', 'c'])
})

test('the same on Windows', async () => {
  go.disk.set('C:/my docs/a.md', '[b](sub/b.txt)').set('C:/my docs/sub/b.txt', 'b')
  await show(Markdown, { text: String.raw`[a](<C:\my docs\a.md>)` })
  await click(el('#chat a'))
  expect(el('dialog h2').title).toBe('C:/my docs/a.md')
  await click(el('dialog .md a'))
  expect(el('dialog h2').title).toBe('C:/my docs/sub/b.txt')
})

test('a link that leads nowhere says so in the viewer, which stays', async () => {
  go.disk.set('/w/a.md', '[b](none.md)')
  const failing = vi.spyOn(go.svc, 'OpenLink').mockRejectedValueOnce(new Error('not found: /w/none.md'))
  await show(Markdown, { text: '[a](a.md)' })
  await click(el('#chat a'))
  await click(el('dialog .md a'))
  expect(el('dialog [role="alert"]').textContent).toBe('message.linkFailed {"error":"not found: /w/none.md"}')
  expect(el('dialog h2').title).toBe('/w/a.md')
  expect(go.calls.filter((c) => c[0] === 'fail')).toEqual([])
  failing.mockRestore()
})

test('the buttons: source and rendered, the editor at the line, the folder', async () => {
  go.disk.set('/w/C#/a.md', '# A\n\ntext\n')
  await show(ToolCard, { run: read('/w/C#/a.md:3-9') })
  await click(el('.head .file-link'))
  expect(el('dialog .marked').textContent).toBe('text\n')
  await click(button('viewer.rendered'))
  expect(el('dialog .md').textContent).toContain('text')
  await click(button('viewer.source'))
  expect(el('dialog .source')).not.toBeNull()
  await click(button('plan.openEditor'))
  await click(button('export.show'))
  // The editor takes an address, the folder a path.
  expect(go.calls).toEqual([
    ['OpenInEditor', 'tab-1', '/w', '/w/C%23/a.md', 3, 0],
    ['ShowInFolder', 'tab-1', '/w/C#/a.md'],
  ])
})

test('an image has no editor button, an SVG does; neither turns to source', async () => {
  go.disk.set('/w/a.png', '-').set('/w/b.svg', '-')
  await show(Markdown, { text: '[a](a.png) [b](b.svg)' })
  const [a, b] = document.querySelectorAll<HTMLElement>('#chat a')
  await click(a)
  expect([...document.querySelectorAll('dialog .bar button')].map((x) => x.textContent)).toEqual(['export.show', '✕'])
  await click(button('viewer.close'))
  await click(b)
  expect([...document.querySelectorAll('dialog .bar button')].map((x) => x.textContent)).toEqual(['plan.openEditor', 'export.show', '✕'])
})

test('the image a read returned shows once its file is gone, and says so', async () => {
  const image = { type: 'image', mimeType: 'image/webp', data: 'AAAA' }
  await show(ToolCard, { run: read('shots/a.png', { meta: { source: { type: 'path', value: '/w/out/shots/a.png' } } }, [image]) })
  await click(el('.head .file-link'))
  expect(el('dialog img').getAttribute('src')).toBe('data:image/webp;base64,AAAA')
  expect(el('dialog .note').textContent).toBe('viewer.gone')
  expect(el('dialog h2').title).toBe('/w/out/shots/a.png')
  expect(button('export.show').disabled).toBe(true)
  await click(button('viewer.close'))
  // Another card's file that is gone opens nothing here.
  unmount(mounted.shift()!)
  el('#chat').remove()
  await show(Markdown, { text: '[a](out/shots/a.png)' })
  await click(el('#chat a'))
  expect(el('dialog')).toBeNull()
  expect(go.calls).toEqual([['OpenLink', 'tab-1', '/w', 'out/shots/a.png', 0, 0]])
})

test('an empty file says it is empty', async () => {
  go.disk.set('/w/a.txt', '')
  await show(Markdown, { text: '[a](a.txt)' })
  await click(el('#chat a'))
  expect(el('dialog .body').textContent!.trim()).toBe('viewer.empty')
})

const evalRun = (more: object) => ({ id: 'ev', name: 'eval', args: { code: 'x' }, status: 'done', ...more }) as ToolRun
const madeOf = (mediaPaths: string[], content: object[] = [{ type: 'text', text: 'ok' }]) => ({ content, details: { mediaPaths } })
const made = () => [...document.querySelectorAll<HTMLButtonElement>('#chat .media button')]

test("an eval's media files show in its closed card by name: an SVG opens in the viewer, the rest in its app", async () => {
  go.disk.set('/tmp/a drawing 100%#1.svg', '-')
  await show(ToolCard, { run: evalRun({ result: madeOf(['/tmp/a voice 50%.mp3', '/tmp/a drawing 100%#1.svg', 'C:\\out dir\\m.obj']) }) })
  expect(document.querySelector('#chat .body')).toBeNull()
  expect(made().map((b) => [b.textContent, b.title])).toEqual([
    ['a voice 50%.mp3', '/tmp/a voice 50%.mp3'],
    ['a drawing 100%#1.svg', '/tmp/a drawing 100%#1.svg'],
    ['m.obj', 'C:\\out dir\\m.obj'],
  ])
  await click(made()[1])
  expect([el('dialog h2').title, go.calls]).toEqual(['/tmp/a drawing 100%#1.svg', []])
  await click(button('viewer.close'))
  await click(made()[0])
  await click(made()[2])
  await click(made()[1], { ctrlKey: true })
  expect(el('dialog')).toBeNull()
  expect(go.calls).toEqual([
    ['OpenPath', 'tab-1', '/w', '/tmp/a voice 50%25.mp3'],
    ['OpenPath', 'tab-1', '/w', 'C:\\out dir\\m.obj'],
    ['OpenPath', 'tab-1', '/w', '/tmp/a drawing 100%25%231.svg'],
  ])
})

test('one that is gone says so on the click', async () => {
  const { OpenPath } = go.svc
  go.svc.OpenPath = async () => Promise.reject(new Error('no such file'))
  await show(ToolCard, { run: evalRun({ result: madeOf(['/tmp/a.mp3', '/tmp/a.svg']) }) })
  await click(made()[0])
  await click(made()[1])
  go.svc.OpenPath = OpenPath
  expect(go.calls).toEqual(Array(2).fill(['fail', 'message.linkFailed {"error":"no such file"}']))
})

test('they come as the eval makes them, once each, and the image its result has stays one', async () => {
  const t = newTranscript()
  const event = (type: string, more: object) => applyEvent(t, { type, toolCallId: 'ev', toolName: 'eval', ...more })
  const image = { type: 'image', mimeType: 'image/png', data: 'AAAA' }
  event('tool_execution_start', { args: { code: 'x' } })
  const at = async () => {
    for (const app of mounted.splice(0)) unmount(app)
    document.body.innerHTML = ''
    await show(ToolCard, { run: t.tools.ev })
    return [made().map((b) => b.textContent), document.querySelectorAll('#chat .shot').length]
  }
  expect(await at()).toEqual([[], 0])
  event('tool_execution_update', { partialResult: madeOf(['/tmp/a.mp3']) })
  expect(await at()).toEqual([['a.mp3'], 0])
  event('tool_execution_update', { partialResult: madeOf(['/tmp/a.mp3', '/tmp/b.mp4']) })
  expect(await at()).toEqual([['a.mp3', 'b.mp4'], 0])
  event('tool_execution_end', { result: madeOf(['/tmp/a.mp3', '/tmp/b.mp4'], [image]) })
  expect(await at()).toEqual([['a.mp3', 'b.mp4'], 1])
  // Opened again, the conversation has the same.
  const call = { role: 'assistant', content: [{ type: 'toolCall', id: 'ev', name: 'eval', arguments: { code: 'x' } }] }
  const again = fromHistory([call, { role: 'toolResult', toolCallId: 'ev', toolName: 'eval', ...madeOf(['/tmp/a.mp3', '/tmp/b.mp4'], [image]) }])
  t.tools.ev = again.tools.ev
  expect(await at()).toEqual([['a.mp3', 'b.mp4'], 1])
  // Search counts the names the card shows.
  expect(cardText(t.tools.ev)).toContain('a.mp3 b.mp4')
})

test('on another machine they are only named', async () => {
  const chat = document.body.appendChild(document.createElement('div'))
  chat.id = 'chat'
  const links = conversationFiles(() => ({ id: 'tab-1', host: 'server' }), () => '/w', () => [], () => {})
  mounted.push(mount(ToolCard, { target: chat, props: { run: evalRun({ result: madeOf(['/tmp/a.mp3']) }) }, context: new Map([[conversationLinks, links]]) }))
  await settle()
  expect([made()[0].textContent, made()[0].disabled]).toEqual(['a.mp3', true])
  await click(made()[0])
  expect(go.calls).toEqual([])
})

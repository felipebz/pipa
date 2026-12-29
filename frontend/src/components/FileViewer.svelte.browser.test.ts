// The viewer in a real browser: what needs real heights, focus and selection.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

const disk = vi.hoisted(() => new Map<string, string>())
vi.mock('../lib/bridge', () => ({
  call: vi.fn(async () => ({})),
  errorText: String,
  svc: {
    ExistingFiles: async (_tab: string, _: string[], targets: string[]) => Object.fromEntries(targets.filter((t) => disk.has(t)).map((t) => [t, { base: '/w', path: `/w/${t}`, dir: false }])),
    ReadText: async (_tab: string, t: string) => disk.get(t.slice('/w/'.length)),
    ReadImage: async (_tab: string, _: string, t: string) => ({ error: '', mimeType: 'image/svg+xml', data: btoa(disk.get(t)!) }),
  },
}))

import FileViewerHost from './FileViewerHost.test.svelte'
import { viewer } from '../lib/viewer.svelte'

let app: Record<string, unknown> | null = null
let link: HTMLButtonElement
beforeEach(() => {
  disk.clear()
  link = document.body.appendChild(document.createElement('button'))
  link.textContent = 'a.md'
  app = mount(FileViewerHost, { target: document.body })
})
afterEach(async () => {
  viewer.close()
  await tick()
  if (app) await unmount(app)
  app = null
  document.body.innerHTML = ''
})

const frames = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r))
}
async function open(address: string, line?: number) {
  link.focus()
  const otherwise = vi.fn()
  await viewer.open({ tab: { id: 'tab-1', host: '' }, base: '/w', address, line, otherwise })
  await tick()
  await frames()
  expect(otherwise).not.toHaveBeenCalled()
}
const el = (sel: string) => document.querySelector<HTMLElement>(sel)!
function inside(a: Element, b: Element) {
  const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()]
  return x.width > 0 && x.height > 0 && x.top >= y.top - 1 && x.bottom <= y.bottom + 1 && x.left >= y.left - 1 && x.right <= y.right + 1
}
const lines = (n: number, line = (i: number) => `line ${i}`) => Array.from({ length: n }, (_, i) => line(i + 1)).join('\n')

test('Esc closes it and the focus goes back to the link; Tab stays in it; the keys scroll it', async () => {
  await page.viewport(1000, 700)
  disk.set('a.txt', lines(5000, (i) => (i % 3 ? `line ${i}` : `line ${i} ${'and more words '.repeat(20)}`)))
  await open('a.txt')
  const body = el('dialog .body')
  expect(document.activeElement).toBe(body)
  await userEvent.keyboard('{End}')
  await vi.waitFor(() => expect(inside([...document.querySelectorAll('dialog .row')].at(-1)!, body)).toBe(true))
  expect([...document.querySelectorAll('dialog .row')].at(-1)!.textContent).toBe('line 5000')
  await userEvent.keyboard('{Home}')
  await vi.waitFor(() => expect(body.scrollTop).toBe(0))
  for (let i = 0; i < 6; i++) {
    await userEvent.keyboard('{Tab}')
    expect(el('dialog').contains(document.activeElement)).toBe(true)
  }
  await userEvent.keyboard('{Escape}')
  await tick()
  expect(document.querySelector('dialog')).toBeNull()
  expect(document.activeElement).toBe(link)
})

test.each([1, 42, 777, 5000])('a text opens with line %i in sight and marked, long lines above it wrapped, and each line has its number', async (line) => {
  await page.viewport(720, 480)
  disk.set('a.txt', lines(5000, (i) => (i % 3 ? `line ${i}` : `line ${i} ${'and more words '.repeat(20)}`)))
  await open('a.txt', line)
  const marked = el('dialog .marked')
  expect(marked.textContent!.startsWith(`line ${line}`)).toBe(true)
  await vi.waitFor(() => expect(inside(marked, el('dialog .body'))).toBe(true))
  expect(document.querySelectorAll('dialog .marked')).toHaveLength(1)
  // Long lines wrap: nothing to scroll sideways.
  expect(el('dialog .body').scrollWidth).toBe(el('dialog .body').clientWidth)
  // The number drawn, in the chunk it opens at and in those that came near since.
  await vi.waitFor(() => expect(document.querySelectorAll('dialog .chunk:has(.row)').length).toBeGreaterThan(line === 777 ? 1 : 0))
  const wrong = [...document.querySelectorAll('dialog .row')].filter((row) => getComputedStyle(row, '::before').content !== `"${row.textContent!.split(/\s/)[1]}"`)
  expect(wrong.map((row) => row.textContent)).toEqual([])
})

test('a chunk is as tall with its numbers as without them', async () => {
  await page.viewport(720, 480)
  disk.set('a.txt', lines(1200, (i) => (i % 5 ? (i % 7 ? `line ${i}` : '') : `line ${i} ${'and more words '.repeat(12)}`)))
  await open('a.txt')
  const chunk = document.querySelectorAll<HTMLElement>('dialog .chunk')[2]
  chunk.style.contentVisibility = 'visible'
  expect(chunk.querySelector('.row')).toBeNull()
  const plain = chunk.getBoundingClientRect().height
  chunk.scrollIntoView()
  await vi.waitFor(() => expect(chunk.querySelector('.row')).not.toBeNull())
  expect(chunk.getBoundingClientRect().height).toBeCloseTo(plain, 0)
})

const MB5 = 5 << 20
test.each([
  ['a log', () => lines(55_000, (i) => `2026-01-01 12:00:00 INFO worker ${i} did a thing that takes about a hundred characters to say here ${i}`).slice(0, MB5)],
  ['one line', () => 'word and '.repeat(MB5 / 9)],
  ['one line without a space', () => 'x'.repeat(MB5)],
])('5 MB open at once and copy whole: %s', async (_, make) => {
  await page.viewport(720, 480)
  const text = make()
  disk.set('a.txt', text)
  const t0 = performance.now()
  await open('a.txt')
  expect(performance.now() - t0).toBeLessThan(2000)
  // Only what is near the view has an element per line.
  expect(document.querySelectorAll('dialog .row').length).toBeLessThan(2000)
  const t1 = performance.now()
  el('dialog .body').scrollTop = 1e9
  await frames()
  expect(performance.now() - t1).toBeLessThan(2000)
  await userEvent.keyboard('{Control>}a{/Control}')
  const data = new DataTransfer()
  el('dialog .source').dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
  // Not toBe: a difference in 5 MB takes minutes to print.
  expect(data.getData('text/plain') === text).toBe(true)
})

test('everything fits in a window of 720x480, whatever the name', async () => {
  await page.viewport(720, 480)
  const name = `${'a-long-name-'.repeat(12)}.md`
  disk.set(name, `# Title\n\n${'words '.repeat(400)}`)
  await open(name)
  const win = el('dialog .window')
  expect(inside(win, document.documentElement)).toBe(true)
  for (const b of document.querySelectorAll('dialog .bar button')) expect(inside(b, el('dialog .bar'))).toBe(true)
  expect(el('dialog h2').getBoundingClientRect().width).toBeGreaterThan(80)
  expect(el('dialog .body').clientHeight).toBeGreaterThan(300)
})

test.each([
  ['wide', 4000, 500],
  ['tall', 500, 4000],
  ['small', 40, 30],
])('an image is fitted to the window: %s', async (_, w, h) => {
  await page.viewport(720, 480)
  disk.set('a.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}"/></svg>`)
  await open('a.svg')
  const img = el('dialog img')
  expect(inside(img, el('dialog .body'))).toBe(true)
  const r = img.getBoundingClientRect()
  expect(r.width / r.height).toBeCloseTo(w / h, 1)
  // Never enlarged; as large as it fits otherwise.
  const [boxW, boxH] = [el('dialog .body').clientWidth - 24, el('dialog .body').clientHeight - 24]
  expect(r.width).toBeCloseTo(Math.min(w, boxW, (boxH * w) / h), 0)
})

test('another file takes its place, from its start and with the focus', async () => {
  await page.viewport(1000, 700)
  disk.set('a.md', `${'text\n\n'.repeat(200)}`).set('b.md', `# B\n\n${'text\n\n'.repeat(200)}`)
  await open('a.md')
  el('dialog .body').scrollTop = 2000
  await viewer.open({ tab: { id: 'tab-1', host: '' }, base: '/w', address: 'b.md', otherwise: () => {} })
  await tick()
  await frames()
  expect(document.querySelectorAll('dialog')).toHaveLength(1)
  expect(el('dialog h2').textContent).toBe('b.md')
  expect(el('dialog .body').scrollTop).toBe(0)
  expect(document.activeElement).toBe(el('dialog .body'))
  await userEvent.keyboard('{Escape}')
  await tick()
  expect(document.activeElement).toBe(link)
})

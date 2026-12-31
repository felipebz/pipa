// The cards of the files a command changed, in a conversation recorded with omp 19.9.1.
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: { HideThinking: async () => false }, errorText: String }))

import MessageList from './MessageList.svelte'
import SearchBar from './SearchBar.svelte'
import recorded from '../lib/__fixtures__/changedFiles.json'
import { LazyList } from '../lib/lazy.svelte'
import { conversationLinks } from '../lib/markdown'
import { findMatches, fold, rangesIn } from '../lib/search'
import { applyEvent, newTranscript, type Transcript } from '../lib/transcript'

let apps: Record<string, unknown>[] = []
afterEach(() => {
  for (const a of apps) unmount(a)
  apps = []
  document.body.innerHTML = ''
})

const open = vi.fn()
const context = new Map<unknown, unknown>([[conversationLinks, { tab: () => ({ id: 't', host: '' }), cwd: () => '/work/proj', open, existing: async () => new Map() }]])
async function settle() {
  await tick()
  flushSync()
}
async function show(query?: string) {
  const t: Transcript = newTranscript()
  for (const e of recorded.live) applyEvent(t, e)
  const messages = t.messages.filter((m) => m.role !== 'toolResult')
  const root = document.createElement('div')
  root.style.cssText = 'height:500px;width:800px;overflow-y:auto;position:relative'
  document.body.append(root)
  const lazy = new LazyList()
  for (const m of messages) lazy.shown.add(m.key)
  apps.push(mount(MessageList, { target: root, props: { messages, transcript: t, lazy, root }, context }))
  if (query) apps.push(mount(SearchBar, { target: document.body, props: { messages, tools: t.tools, lazy, root, claims: () => true, request: { query, seq: 1 } }, context }))
  await settle()
  return { t, messages, root }
}
const cards = () => [...document.querySelectorAll<HTMLElement>('.tool')]
const card = (text: string) => cards().find((c) => c.querySelector(':scope > .head')?.textContent?.includes(text))!
const head = (c: HTMLElement) => c.querySelector<HTMLElement>(':scope > .head')!

test('below the card of the command, closed too: the edit with its counts, its file to open and its diff; the file deleted opens nothing', async () => {
  await show()
  const command = card("sed -i 's/dois")
  expect([head(command).getAttribute('aria-expanded'), head(card('a.txt')).getAttribute('aria-expanded')]).toEqual(['false', 'false'])
  const edit = command.nextElementSibling as HTMLElement
  expect([edit.querySelector('.name')!.textContent, edit.querySelector('.sum')!.textContent!.trim(), edit.querySelector('.add')!.textContent, edit.querySelector('.del')!.textContent]).toEqual(['Edit', 'a.txt', '+1', '−1'])
  edit.querySelector<HTMLElement>('.file-link')!.click()
  expect(open.mock.calls[0].slice(0, 2)).toEqual(['/work/proj/a.txt', { line: 2 }])
  head(edit).click()
  await settle()
  expect([...edit.querySelectorAll('.dl.a, .dl.d')].map((l) => l.querySelector('.tx')!.textContent)).toEqual(['dois', 'DOIS'])
  const of = (file: string) => cards().find((c) => c.querySelector(':scope > .head .sum')?.textContent?.trim() === file)!
  const gone = of('del.txt')
  expect([gone.querySelector('.file-link'), head(gone).textContent]).toEqual([null, expect.stringContaining('deleted')])
  const big = of('big.txt')
  head(big).click()
  await settle()
  expect(big.querySelector('.body')!.textContent!.trim()).toBe('The diff is too large to show.')
})

test('many files are one line, which opens their cards, with how many more there were', async () => {
  await show()
  const many = card('32 files changed')
  expect([head(many).querySelector('.add')!.textContent, many.querySelectorAll('.tool').length]).toEqual(['+32', 0])
  expect(many.nextElementSibling!.textContent).toBe('8 more files changed')
  head(many).click()
  await settle()
  expect([...many.querySelectorAll('.changed .sum')].map((s) => s.textContent!.trim())).toEqual(Array.from({ length: 32 }, (_, i) => `m${i + 1}.txt`))
})

test('search counts what the page has, the list open or not', async () => {
  const { t, messages, root } = await show()
  const counts = (q: string) => {
    const at = findMatches(messages, q, t.tools, '/work/proj')
    return messages.map((m) => [at.filter((x) => x.key === m.key).length, rangesIn(root.querySelector(`.msg[data-key="${m.key}"]`)!, fold(q)).length])
  }
  const same = () => {
    for (const q of ['a.txt', 'm7.txt', 'write', 'new.txt', 'files changed', 'work/proj', 'deleted', 'n1', 'changeddone', 'changed done']) for (const [text, page] of counts(q)) expect([q, page]).toEqual([q, text])
  }
  expect(findMatches(messages, 'm7.txt', t.tools, '/work/proj')).toHaveLength(1)
  same()
  head(card('32 files changed')).click()
  await settle()
  same()
})

test('a match in the closed list opens it, and marks the file', async () => {
  await show('m27.txt')
  await vi.waitFor(() => expect(document.querySelector('.search-box.current:not(.whole)')).not.toBeNull(), 3000)
  const mark = document.querySelector('.search-box.current')!.getBoundingClientRect()
  const file = [...card('32 files changed').querySelectorAll('.tool .sum')].find((s) => s.textContent!.trim() === 'm27.txt')!.getBoundingClientRect()
  expect(Math.abs(mark.top - file.top)).toBeLessThan(12)
})

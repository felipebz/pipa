// Ctrl+F over a conversation in a real browser: a match in what is closed opens it, for as long
// as the search is there; one at the top is never under the bar; what is counted is what shows.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'

const go = vi.hoisted(() => ({ history: [] as unknown[] }))
vi.mock('./lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: (_, k) => async () => (k === 'Messages' ? go.history : null) }),
  errorText: String,
}))

import Chat from './components/Chat.svelte'
import { TabState } from './lib/tab.svelte'
import { setLocale } from './lib/i18n.svelte'
import { findMatches, fold, rangesIn } from './lib/search'
import { settle, until } from './test-settle'

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(() => page.viewport(965, 625))
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)]
const user = (text: string, timestamp: number) => ({ role: 'user', content: text, timestamp })
const reply = (text: string, timestamp: number, ...more: unknown[]) => ({ role: 'assistant', content: [{ type: 'text', text }, ...more], stopReason: 'stop', timestamp })
const filler = (n: number, from = 100) => Array.from({ length: n }, (_, i) => [user(`Step ${i}`, from + i * 2), reply(`Checked step ${i}. `.repeat(40), from + 1 + i * 2)]).flat()

async function open(history: unknown[]) {
  go.history = history
  tab = new TabState('tab-1', '/work', {}, '')
  await tab.loadHistory()
  const host = document.createElement('div')
  host.className = 'center'
  host.style.cssText = 'position:relative;display:flex;flex-direction:column;height:100vh'
  document.body.append(host)
  app = mount(Chat, { target: host, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } })
  await settle()
}
/** Opens the bar and types, until what is found shows: by default, the match marked. */
async function find(query: string, shows: () => unknown = () => onWord(query)) {
  if (!document.querySelector('.search')) await userEvent.keyboard('{Control>}f{/Control}')
  await settle()
  await userEvent.fill(q('.search input'), query)
  await until(shows)
}
async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle(5)
}
const marks = () => all('.search-box.current')
/** The current mark is on a word of the page that is there to be seen, and not under the bar. */
function onWord(word: string, inside?: string) {
  expect(q('.search-box.whole'), 'the message is not outlined instead').toBeNull()
  const at = marks()[0]?.getBoundingClientRect()
  expect(at, 'a mark').toBeTruthy()
  const view = q('.scroller').getBoundingClientRect()
  expect(at.top >= view.top && at.bottom <= view.bottom, 'in view').toBe(true)
  const hit = document.elementsFromPoint(at.left + at.width / 2, at.top + at.height / 2)
  expect(hit.some((e) => e.closest('.search')), 'not under the bar').toBe(false)
  const text = hit.find((e) => e.closest('.msg'))!
  const range = rangesIn(text.closest('.msg')!, fold(word)).find((r) => {
    const b = r.getBoundingClientRect()
    return Math.abs(b.top - at.top) < 2 && Math.abs(b.left - at.left) < 2
  })
  expect(range, `on "${word}"`).toBeTruthy()
  if (inside) expect(range!.startContainer.parentElement!.closest(inside), inside).not.toBeNull()
}

describe('a match in something closed', () => {
  const NESTED = `The plan.

::::tabs
:::tab Linux
Run the needle on Linux.
:::
:::tab Windows
Run the needle on Windows.

${'More about it. '.repeat(20)}
:::
::::

:::::details The small print
Read first: needle in the fold.

::::tabs
:::tab One
Nothing here.
:::
:::tab Two
The deep needle.
:::
::::
:::::

After it all, the needle again.`
  const tabsOf = (i: number) => all('[data-tabs]')[i].querySelectorAll<HTMLElement>(':scope > .tablist > [role="tab"]')
  const picked = (i: number) => [...tabsOf(i)].findIndex((x) => x.getAttribute('aria-selected') === 'true')
  const details = () => q<HTMLDetailsElement>('details.fold')
  const state = () => [picked(0), details().open, picked(1)]

  test('opens it, one inside the other too, and goes back to what it was as the search goes on or closes', async () => {
    await open([user('Go', 1), reply(NESTED, 2)])
    await find('needle')
    expect(q('.count').textContent!.trim()).toBe('1 of 5')
    const seen: unknown[] = []
    for (const inside of ['.tabpanel', '.tabpanel', 'details.fold', 'details.fold .tabpanel', '.md']) {
      await until(() => onWord('needle', inside))
      seen.push(state())
      await press('{Enter}')
    }
    expect(seen).toEqual([
      [0, false, 0],
      [1, false, 0],
      [0, true, 0],
      [0, true, 1],
      [0, false, 0],
    ])
    await press('{Shift>}{Enter}{/Shift}')
    await press('{Shift>}{Enter}{/Shift}')
    await until(() => onWord('needle', 'details.fold .tabpanel'))
    expect(state()).toEqual([0, true, 1])
    await press('{Escape}')
    expect(state()).toEqual([0, false, 0])
    expect(all('.search-box')).toEqual([])
  })

  test('stays as the user leaves it, when they touched it meanwhile', async () => {
    await open([user('Go', 1), reply(NESTED, 2)])
    await userEvent.click(tabsOf(0)[1])
    await find('on linux')
    expect(picked(0)).toBe(0)
    onWord('on linux')
    // Not touched: back to the tab picked before.
    await press('{Escape}')
    expect(picked(0)).toBe(1)

    // The same search again marks the reply, and leaves the tab as it is.
    await find('on linux', () => expect(marks()).not.toEqual([]))
    await userEvent.click(tabsOf(0)[0])
    await press('{Escape}')
    q('.search input')?.focus()
    await press('{Escape}')
    expect(picked(0)).toBe(0)

    await find('deep')
    expect(state()).toEqual([0, true, 1])
    // Closed and opened again: theirs. The tab in it, not.
    await userEvent.click(q('details.fold > summary'))
    await userEvent.click(q('details.fold > summary'))
    await userEvent.click(q('.search input'))
    await press('{Escape}')
    expect(state()).toEqual([0, true, 0])
  })

  test('closed as it goes to a match, it leaves no mark and nothing open', async () => {
    await open([user('Go', 1), reply(NESTED, 2)])
    await find('needle')
    await userEvent.keyboard('{Enter}{Enter}{Enter}{Escape}')
    await settle(20)
    expect(all('.search-box')).toEqual([])
    expect(state()).toEqual([0, false, 0])
  })

  test('closing the search leaves what is read where it is, though a block above closes', async () => {
    await open([user('Go', 1), reply(`:::details More\n${'A long needle-free line.\n\n'.repeat(30)}The needle.\n:::`, 2), ...filler(8)])
    await find('the needle')
    onWord('the needle')
    const scroller = q('.scroller')
    scroller.scrollTop += 900
    await settle()
    const view = scroller.getBoundingClientRect()
    const first = all('.msg').find((m) => m.getBoundingClientRect().top > view.top)!
    const top = first.getBoundingClientRect().top
    await press('{Escape}')
    expect(details().open).toBe(false)
    expect(Math.abs(first.getBoundingClientRect().top - top)).toBeLessThan(2)
  })
})

describe('the bar over the first messages', () => {
  const LONG = [user('Look at the cluster now', 1), reply('It is healthy.', 2), ...filler(20)]
  const top = () => all('.msg')[0].getBoundingClientRect().top

  test.each([
    ['a long conversation', LONG],
    ['one that fits in the window', LONG.slice(0, 2)],
  ])('%s: the match in the first message is clear of the bar', async (_name, history) => {
    await open(history)
    await find('cluster')
    onWord('cluster')
    // With all of it in the window, there is no end to go to.
    if (history !== LONG) await until(() => expect(document.querySelector('.jump')).toBeNull())
  })

  test.each([
    ['at the top of a long conversation', LONG, 0],
    ['in the middle', LONG, 700],
    ['in one that fits', LONG.slice(0, 2), 0],
  ])('opening and closing it moves nothing, %s', async (_name, history, at) => {
    await open(history)
    const scroller = q('.scroller')
    scroller.scrollTop = at
    await settle()
    const before = top()
    await press('{Control>}f{/Control}')
    expect(top()).toBe(before)
    await press('{Escape}')
    expect(top()).toBe(before)

    // Closed on the match it made room for: that stays put too, and the room goes once it is out of sight.
    await find('cluster')
    const found = top()
    await press('{Escape}')
    expect(top()).toBe(found)
    if (history === LONG) {
      scroller.scrollTop = 300
      await settle()
      scroller.scrollTop = 0
      await settle()
      expect(scroller.firstElementChild!.getBoundingClientRect().top).toBe(scroller.getBoundingClientRect().top)
    }
  })

  test('from a search across conversations, the bar opens at the message, clear of it, first or far from the view', async () => {
    const far = [...filler(30, 1000), user('Where is the cluster', 5000), reply(':::details Notes\nThe cluster is in the fold.\n:::', 5001), ...filler(40, 6000)]
    await open([...LONG.slice(0, 2), ...far])
    tab.find = { query: 'cluster', role: 'user', timestamp: 1, seq: 1 }
    await until(() => onWord('cluster'))
    expect(q('.count').textContent!.trim()).toBe('1 of 3')
    tab.find = { query: 'cluster', role: 'assistant', timestamp: 5001, seq: 2 }
    await until(() => onWord('cluster', 'details'))
    expect(q('.count').textContent!.trim()).toBe('3 of 3')
    await userEvent.click(q('.search input'))
    await press('{Enter}')
    await until(() => onWord('cluster'))
    expect(q('.count').textContent!.trim()).toBe('1 of 3')
  })
})

test('search counts in each message what the page shows of it', async () => {
  const call = (id: string, name: string, args: unknown) => ({ type: 'toolCall', id, name, arguments: args })
  const result = (id: string, toolName: string, text: string, details?: unknown, isError = false) => ({ role: 'toolResult', toolCallId: id, toolName, content: [{ type: 'text', text }], details, isError, timestamp: 3 })
  await open([
    reply(
      'Word: answered, interrupted, updated, files, more commands.',
      2,
      call('a1', 'ask', { html: '<form></form>' }),
      call('a2', 'ask', { html: '<form></form>' }),
      call('b1', 'bash', { command: 'make build && make test && echo ok' }),
      call('b2', 'bash', { command: "cat <<'E'\nword\nE" }),
      call('e1', 'edit', { input: '*** Update File: src/one.go\n@@\n-a\n+b\n*** Update File: src/two.go\n@@\n-a\n+b' }),
      call('t1', 'todo', { op: 'view' }),
      call('f1', 'find', { query: 'where it is' }),
      call('g1', 'grep', { pattern: 'word', path: 'src' }),
      call('v1', 'eval', { language: 'py', title: 'Count words', code: 'x=1' }),
      call('k1', 'task', { tasks: [{ name: 'One', task: 'word' }] }),
      { type: 'text', text: 'Then: answered, interrupted, updated, files, +1, more commands.' },
    ),
    result('a1', 'ask', 'User answers:', { answers: [{}] }),
    result('a2', 'ask', 'Ask input was cancelled', undefined, true),
    result('b1', 'bash', 'ok word'),
    result('b2', 'bash', 'word'),
    result('e1', 'edit', 'done'),
    result('t1', 'todo', 'word', { phases: [{ name: 'P', tasks: [{ content: 'word', status: 'completed' }, { content: 'x', status: 'pending' }] }] }),
    result('f1', 'find', 'word', { hits: [], files: [] }),
    result('g1', 'grep', 'word'),
    reply(':::note\nThe note.\n:::\n\n:::details\nThe details.\n:::\n\n:::tabs\n:::tab\nTab in a tab.\n:::\n:::tab Second tab\nIts tab.\n:::\n:::\n\n> [!TIP]\n> A tip.\n\n![a tip](https://ex.com/tip.png)', 20),
    { role: 'custom', customType: 'advisor', content: 'advisor concern raw', display: true, details: { notes: [{ note: 'A **concern** of the advisor', severity: 'concern' }] }, timestamp: 21 },
    { role: 'custom', customType: 'x', content: 'a hidden notice', display: false, timestamp: 22 },
    { role: 'custom', customType: 'x', content: 'a shown notice', display: true, timestamp: 23 },
  ])
  const messages = tab.transcript.messages.filter((m) => m.role !== 'toolResult')
  const bad: string[] = []
  for (const word of ['answered', 'interrupted', 'updated', 'files', '+1', 'more commands', 'word', 'make', 'note', 'details', 'tab', 'tip', 'concern', 'advisor', 'notice', 'agent', 'one'])
    for (const m of messages) {
      const el = q(`.msg[data-key="${CSS.escape(m.key)}"]`)
      const counted = findMatches([m], word, tab.transcript.tools).length
      const page = rangesIn(el, fold(word)).length
      if (counted !== page) bad.push(`"${word}" in ${m.role} ${m.key}: ${counted} counted, ${page} on the page`)
    }
  expect(bad).toEqual([])
  expect(findMatches(messages, 'answered', tab.transcript.tools)).toHaveLength(3)

  // The one after the card is marked on its own word, not on the next.
  await find('answered')
  for (const el of ['.md', '.tool', '.md']) {
    await until(() => onWord('answered', el))
    await press('{Enter}')
  }
})

test.each(['en', 'pt-BR'] as const)('in %s, nothing found says where it looked, inside the bar, down to the narrowest panel', async (locale) => {
  setLocale(locale)
  for (const width of [240, 965]) {
    await page.viewport(width, 480)
    await open([user('Hello', 1), reply('Fine.', 2, { type: 'thinking', thinking: 'a secret' })])
    await find('Fine')
    const input = q('.search input').getBoundingClientRect()
    expect(document.querySelector('.none')).toBeNull()
    await find('secret', () => expect(document.querySelector('.search .none')).not.toBeNull())
    const none = q('.none')
    expect(none.textContent).toBe(locale === 'en' ? 'Nothing found in the messages' : 'Nada encontrado nas mensagens')
    expect(none.title).toMatch(locale === 'en' ? /Tool output/ : /ferramentas/)
    expect(none.scrollWidth).toBeLessThanOrEqual(none.clientWidth)
    const bar = q('.search').getBoundingClientRect()
    expect(bar.left).toBeGreaterThanOrEqual(0)
    expect(none.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar.bottom)
    // The field stays where it was typed in.
    expect(q('.search input').getBoundingClientRect().toJSON()).toEqual(input.toJSON())
    unmount(app!)
    app = null
    document.body.innerHTML = ''
  }
})

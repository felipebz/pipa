// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: (key: string) => key.startsWith('context.mode.shake.'),
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: {}, errorText: String }))

import ContextMenu from './ContextMenu.svelte'
import type { TabState } from '../lib/tab.svelte'
import { contextReport, type ContextReport } from '../lib/context'
import { breakdown } from '../lib/__fixtures__/contextBreakdown'
import type { ContextState } from '../lib/context.svelte'
import type { UsageState } from '../lib/usage.svelte'

/** The tab as the context menu reads it: a field it starts reading fails the check here. */
type MenuTab = Pick<TabState, 'state' | 'commands' | 'sideRequest'> & {
  context: Pick<ContextState, 'report' | 'block' | 'show' | 'command' | 'clear'>
  usage: Pick<UsageState, 'available'>
}

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const COMMANDS = [
  { name: 'compact', subcommands: [{ name: 'remote', description: 'Summarize via the server, then locally', usage: '[focus]' }] },
  { name: 'shake', subcommands: [{ name: 'elide', description: 'Strip tool results + large blocks (default)' }, { name: 'images', description: 'Strip image blocks' }, { name: 'thinking', description: 'Drop all thinking blocks' }] },
  { name: 'handoff', subcommands: [] },
]

const closed = vi.fn()

function show(hasUsage: boolean, report: ContextReport | null = null) {
  const tab: MenuTab = {
    state: { contextUsage: { tokens: 3000, contextWindow: 100000, percent: 3 } },
    commands: COMMANDS,
    usage: { available: () => hasUsage },
    sideRequest: null,
    context: { report, block: null, show: vi.fn(() => closed), command: vi.fn(), clear: vi.fn() },
  }
  app = mount(ContextMenu, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
  flushSync()
  return tab
}

const lines = () =>
  [...document.querySelectorAll('.action .act')].map((a) => [a.querySelector('.name')?.textContent, a.querySelector('.desc')?.textContent, a.querySelector('.cmd')?.textContent ?? ''])

test('one line per action: its known name, what it does and its command; nothing said twice', () => {
  show(false)
  expect(lines()).toEqual([
    ['context.compact', 'context.compactHint', '/compact'],
    ['context.shake', 'context.shakeHint', '/shake'],
    ['context.handoff', 'context.handoffHint', '/handoff'],
    ['context.clear…', 'context.clearHint', ''],
  ])
  // No other button says what an action's line already says.
  const others = [...document.querySelectorAll('.ctxmenu button:not(.act)')].map((b) => b.textContent?.trim())
  for (const [name] of lines()) expect(others).not.toContain(name)
  expect(document.querySelector('.apart')).toBeNull()
})

test("the shake modes show only after its ▾, one per line; a click on the line runs the default", () => {
  const tab = show(false)
  expect(document.querySelector('.modes')).toBeNull()
  const shake = [...document.querySelectorAll('.action')].find((a) => a.textContent?.includes('/shake'))!
  shake.querySelector<HTMLButtonElement>('.more')!.click()
  flushSync()
  expect([...document.querySelectorAll('.modes .mode')].map((b) => b.textContent)).toEqual(['context.mode.shake.elide', 'context.mode.shake.images', 'context.mode.shake.thinking'])
  shake.querySelector<HTMLButtonElement>('.act')!.click()
  expect(tab.context.command).toHaveBeenCalledWith('shake', '/shake', undefined)
})

test("a compact mode reads by its name, omp's description beside it on one line and whole in the tooltip", () => {
  show(false)
  const compact = [...document.querySelectorAll('.action')].find((a) => a.textContent?.includes('/compact'))!
  compact.querySelector<HTMLButtonElement>('.more')!.click()
  flushSync()
  const mode = document.querySelector<HTMLButtonElement>('.modes .mode')!
  expect(mode.querySelector('.name')?.textContent).toBe('remote')
  expect(mode.querySelector('.desc')?.textContent).toBe('Summarize via the server, then locally')
  expect(mode.title).toBe('Summarize via the server, then locally')
})

test("the account's usage comes last, after a divider, and opens its panel", () => {
  const tab = show(true)
  const sections = [...document.querySelectorAll('.ctxmenu > .actions')]
  expect(sections.at(-1)!.classList.contains('apart')).toBe(true)
  const usage = sections.at(-1)!.querySelector<HTMLButtonElement>('.act')!
  expect(usage.querySelector('.name')?.textContent).toBe('usage.open…')
  expect(usage.title).toBe('usage.openHint')
  expect(usage.querySelector('.desc')).toBeNull()
  usage.click()
  expect(tab.sideRequest).toBe('usage')
})

const legend = () => [...document.querySelectorAll('.legend li')].map((li) => li.querySelector('.ellipsis')?.textContent)

test("the breakdown shows by omp's labels, then the auto-compaction room and the free one, each category in a color of its own", () => {
  const full = { ...breakdown, categories: breakdown.categories.map((c) => ({ ...c, tokens: 100 })) }
  show(false, contextReport(full))
  expect(legend()).toEqual([...full.categories.map((c) => c.label), 'context.buffer', 'context.free'])
  expect(document.querySelector('.head .faint')?.textContent).toBe('context.breakdown')
  const colors = [...document.querySelectorAll<HTMLElement>('.sw.used')].map((e) => e.getAttribute('style'))
  expect(new Set(colors).size).toBe(full.categories.length)
})

test('without a breakdown, as with an older omp, the summary and the actions show, and nothing else', () => {
  show(false)
  expect(document.querySelector('.head .faint')?.textContent).toBe('context.usage')
  expect(document.querySelector('.usage')).toBeNull()
  expect(document.querySelector('.block')).toBeNull()
  expect(lines()).toHaveLength(4)
})

test('the breakdown is asked for once as the menu opens, and no longer waited for once it closes', () => {
  closed.mockClear()
  const tab = show(false)
  expect(tab.context.show).toHaveBeenCalledTimes(1)
  expect(closed).not.toHaveBeenCalled()
  unmount(app!)
  app = null
  expect(closed).toHaveBeenCalledTimes(1)
})

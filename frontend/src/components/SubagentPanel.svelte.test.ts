// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import SubagentPanel from './SubagentPanel.svelte'
import { call } from '../lib/bridge'
import { fromHistory, newTranscript } from '../lib/transcript'
import type { Subagent, TabState } from '../lib/tab.svelte'
import { ASSIGNED, workpoolText } from '../lib/__fixtures__/workpool'
import { Subagents } from '../lib/subagents.svelte'

/** The tab as the panel reads it: a field it starts reading fails the check here. */
type PanelTab = Pick<TabState, 'id' | 'host' | 'cwd' | 'transcript' | 'awaitingApproval' | 'ui' | 'reachRequest' | 'toast'> & Partial<Pick<TabState, 'locals'>> & {
  subagents: Pick<Subagents, 'byId' | 'list' | 'running' | 'loadTranscript' | 'steers' | 'typeSteer' | 'sendSteer' | 'dropSteer' | 'cancel'>
  dirs: Pick<TabState['dirs'], 'extra'>
}

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

/** The subagents of a tab whose omp answers nothing. */
const subagentsOf = (id: string) => new Subagents({ id, call, toast: vi.fn(), looping: () => false, sessionFile: () => '', transcriptOf: async () => [], saved: async () => [], remote: false })

function panel(sub: Partial<Subagent>, taskArgs: unknown, over: Partial<PanelTab> = {}) {
  const s = { id: 'Fixer', agent: 'implementer', index: 0, status: 'completed', transcript: newTranscript(), startedAt: 0, parentToolCallId: 'call_task', ...sub } as Subagent
  const main = newTranscript()
  main.tools.call_task = { id: 'call_task', name: 'task', status: 'done', args: taskArgs }
  const subagents = subagentsOf('tab-1')
  subagents.byId = { [s.id]: s }
  const tab: PanelTab = {
    id: 'tab-1',
    host: '',
    cwd: '/work',
    dirs: { extra: [] },
    subagents,
    transcript: main,
    awaitingApproval: new Set(),
    ui: [],
    reachRequest: vi.fn(),
    toast: vi.fn(),
    ...over,
  }
  app = mount(SubagentPanel, { target: document.body, props: { tab: tab as unknown as TabState, selected: s.id, onClose: () => {} } })
  flushSync()
  return {
    meta: () => [...document.querySelectorAll('.meta > span:not(.spacer)')].map((e) => e.textContent!.trim()),
    task: () => document.querySelector('.assignment .task-body .md')?.textContent?.trim(),
  }
}

// omp gives every subagent the local:// of the conversation that started it.
test('a local:// file a subagent names is asked of the conversation', async () => {
  const path = vi.fn(async () => null)
  panel({ assignment: 'Read `local://PLAN.md`.' }, {}, { locals: { offered: true, want: vi.fn(), path } as unknown as TabState['locals'] })
  document.querySelector<HTMLElement>('.assignment code.file-ref')!.click()
  await vi.waitFor(() => expect(path).toHaveBeenCalledWith('local://PLAN.md'))
})

test('the model, reasoning and context omp ran the subagent with, and its task rendered', () => {
  const ui = panel(
    {
      assignment: '# Target\n- `src/a.kt`',
      progress: { resolvedModel: 'anthropic/claude-x', resolvedThinkingLevel: 'high', contextTokens: 12000, contextWindow: 200000, durationMs: 2000 },
    },
    { context: 'c', tasks: [{ name: 'Fixer', agent: 'implementer', task: 'ignored: the assignment wins', model: 'other/model', effort: 'lo' }] },
  )
  expect(ui.meta()).toEqual([
    'implementer',
    'anthropic/claude-x',
    'subagents.thinking {"level":"high"}',
    '2.0s',
    'subagents.contextOf {"n":"12k","max":"200k"}',
  ])
  // Rendered: the heading and code markers are gone. (happy-dom's sanitizer keeps only the text.)
  expect(ui.task()).toMatch(/^Target\s+src\/a\.kt$/)
  expect(document.querySelector('.assignment')!.hasAttribute('open')).toBe(true)
})

test('without progress, what the task call asked for, and isolation', () => {
  const ui = panel({}, { context: 'c', tasks: [{ name: 'Other', task: 'x' }, { name: 'Fixer', task: 'Do **it**', model: 'p/m', effort: 'med', isolated: true }] })
  expect(ui.meta().slice(1, 4)).toEqual(['p/m', 'subagents.thinking {"level":"med"}', 'subagents.isolated'])
  expect(ui.task()).toBe('Do it')
})

test('one whose end nobody told says so, and what is not known is left out', () => {
  const ui = panel({ agent: '', status: '', progress: {} }, undefined)
  expect(ui.meta().join('')).not.toContain('task')
  const dot = document.querySelector('header .sd')!
  expect([dot.classList.contains('idle'), dot.getAttribute('aria-label')]).toEqual([true, 'subagents.noStatus'])
})

describe('a subagent of a workpool', () => {
  const user = (text: string) => ({ role: 'user', attribution: 'agent', content: [{ type: 'text', text }], timestamp: 1 })
  const first = workpoolText('Fixer-b1', 'Check the links')
  const second = workpoolText('Fixer-b2', 'Check the tests', 'Check the docs')
  const batch = (el: Element) => ({
    label: el.querySelector(':scope > .label')!.textContent,
    items: [...el.querySelectorAll(':scope > .item')].map((e) => [e.querySelector('.n')?.textContent, e.querySelector('.md')!.textContent!.trim()]),
  })
  const FIRST = { label: 'subagents.batch {"pool":"review","batch":"b1"}', items: [[undefined, 'Check the links']] }
  const SECOND = { label: 'subagents.batch {"pool":"review","batch":"b2"}', items: [['1', 'Check the tests'], ['2', 'Check the docs']] }
  const task = () => [...document.querySelectorAll('.assignment .workpool')].map(batch)
  const talk = () => [...document.querySelectorAll('.transcript .workpool')].map(batch)
  const open = (sub: Partial<Subagent>, ...messages: string[]) => panel({ ...sub, transcript: fromHistory(messages.map(user)) }, undefined)

  test('its task is the items of the first batch, with the instructions of omp folded after them', () => {
    open({ assignment: first, task: ASSIGNED + first }, ASSIGNED + first)
    expect([task(), talk()]).toEqual([[FIRST], []])
    const rules = document.querySelector<HTMLDetailsElement>('.assignment .workpool > :last-child')!
    expect([rules.className.split(' ')[0], rules.open]).toEqual(['rules', false])
    expect(rules.textContent).toContain('You are a worker')
  })

  test('a later batch is in its conversation, once, also when omp only told of that one', () => {
    open({ assignment: first, task: second }, ASSIGNED + first, second)
    expect([task(), talk()]).toEqual([[FIRST], [SECOND]])
    unmount(app!)
    open({ task: second }, ASSIGNED + first, second)
    expect([task(), talk()]).toEqual([[FIRST], [SECOND]])
  })

  test('a conversation that starts at a later batch shows it', () => {
    open({ assignment: first, task: second }, second)
    expect([task(), talk()]).toEqual([[FIRST], [SECOND]])
  })

  test('a batch in a form not known shows as any task', () => {
    const odd = first.replace('\n</workpool>', '')
    open({ assignment: odd }, ASSIGNED + odd)
    expect(task()).toEqual([])
    expect(document.querySelector('.assignment .task-body')!.textContent).toContain('You are a worker')
  })
})

describe('an instruction for a subagent', () => {
  /** A tab whose agent has two subagents running, Scout and Docs, as omp reports them. */
  function liveTab(id: string): PanelTab & { subagents: Subagents } {
    const subagents = subagentsOf(id)
    for (const name of ['Scout', 'Docs']) subagents.upsert({ id: name, agent: 'task', status: 'running' })
    return { id, host: '', cwd: '/work', dirs: { extra: [] }, subagents, transcript: newTranscript(), awaitingApproval: new Set(), ui: [], reachRequest: vi.fn(), toast: vi.fn() }
  }
  /** The panel on a subagent of a tab; show() moves it to another, as the list and the tabs do. */
  function open(tab: PanelTab, selected: string) {
    const props = $state({ tab: tab as unknown as TabState, selected: selected as string | null, onClose: () => {} })
    app = mount(SubagentPanel, { target: document.body, props })
    flushSync()
    return (to: PanelTab, id: string) => {
      props.tab = to as unknown as TabState
      props.selected = id
      flushSync()
    }
  }
  const field = () => document.querySelector<HTMLInputElement>('.steer input')
  const label = () => document.querySelector('.steer label')?.textContent
  const alert = () => document.querySelector('.panel [role="alert"]')?.textContent
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.steer button')].find((b) => b.textContent === text)
  function type(text: string) {
    field()!.value = text
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }
  function enter() {
    field()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    flushSync()
  }
  const steers = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'steer_subagent')
  const settle = () => new Promise((r) => setTimeout(r, 0)).then(() => flushSync())

  beforeEach(() => vi.mocked(call).mockReset())

  test("what is typed is its subagent's, in its tab: another subagent and another tab have their own, and the field names who gets it", () => {
    const one = liveTab('tab-1')
    const two = liveTab('tab-2')
    const show = open(one, 'Scout')
    expect(label()).toBe('subagents.steerTo {"id":"Scout"}')
    type('check the lexer')
    show(one, 'Docs')
    expect([label(), field()!.value]).toEqual(['subagents.steerTo {"id":"Docs"}', ''])
    type('update the README')
    // The other tab's subagents have the same names, and nothing typed.
    show(two, 'Scout')
    expect(field()!.value).toBe('')
    show(one, 'Scout')
    expect(field()!.value).toBe('check the lexer')
    show(one, 'Docs')
    expect(field()!.value).toBe('update the README')
  })

  test("a send on its way, and omp's refusal, are its subagent's too; a refused instruction stays to be sent again", async () => {
    const tab = liveTab('tab-1')
    const sent = Promise.withResolvers<null>()
    vi.mocked(call).mockImplementation(async (_tab, command) => (command === 'steer_subagent' ? sent.promise : null))
    const show = open(tab, 'Scout')
    type('check the lexer')
    enter()
    expect(steers()).toEqual([['tab-1', 'steer_subagent', { subagentId: 'Scout', message: 'check the lexer' }]])
    expect(field()!.disabled).toBe(true)
    show(tab, 'Docs')
    expect(field()!.disabled).toBe(false)
    sent.reject(new Error('the subagent takes no messages now'))
    await settle()
    expect(alert()).toBeUndefined()
    show(tab, 'Scout')
    expect(alert()).toContain('the subagent takes no messages now')
    expect([field()!.value, field()!.disabled]).toEqual(['check the lexer', false])

    vi.mocked(call).mockImplementation(async () => null)
    enter()
    await settle()
    expect([field()!.value, alert()]).toEqual(['', undefined])
    expect(tab.subagents.byId.Scout.transcript.messages.map((m) => m.content)).toEqual(['subagents.steerSent {"text":"check the lexer"}'])
  })

  test('a subagent that ends with an instruction typed keeps it and says it was not sent; it sends nothing, and can be discarded', () => {
    const tab = liveTab('tab-1')
    const show = open(tab, 'Scout')
    type('check the lexer')
    tab.subagents.lifecycle({ id: 'Scout', agent: 'task', status: 'completed' })
    tab.subagents.lifecycle({ id: 'Docs', agent: 'task', status: 'completed' })
    flushSync()
    expect(field()!.value).toBe('check the lexer')
    expect(document.querySelector('.steer [role="status"]')?.textContent).toBe('subagents.steerUnsent {"id":"Scout"}')
    expect(button('subagents.send')).toBeUndefined()
    enter()
    expect(steers()).toEqual([])
    // One that ended with nothing typed has no field.
    show(tab, 'Docs')
    expect(field()).toBeNull()
    show(tab, 'Scout')
    button('subagents.steerDiscard')!.click()
    flushSync()
    expect(field()).toBeNull()
  })
})

test('a subagent running on another machine says that its transcript is not live', () => {
  const show = (host: string) => {
    const subagents = subagentsOf('tab-1')
    subagents.upsert({ id: 'Scout', agent: 'task', status: 'running' })
    const tab = { id: 'tab-1', host, cwd: '/work', dirs: { extra: [] }, subagents, transcript: newTranscript(), awaitingApproval: new Set<string>(), ui: [], reachRequest: vi.fn(), toast: vi.fn() } satisfies PanelTab
    app = mount(SubagentPanel, { target: document.body, props: { tab: tab as unknown as TabState, selected: 'Scout', onClose: () => {} } })
    flushSync()
    const text = document.body.textContent
    unmount(app)
    app = null
    return text
  }
  expect(show('box')).toContain('subagents.onHost')
  expect(show('')).not.toContain('subagents.onHost')
})

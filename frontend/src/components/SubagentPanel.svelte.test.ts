// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import SubagentPanel from './SubagentPanel.svelte'
import { newTranscript } from '../lib/transcript'
import type { Subagent, TabState } from '../lib/tab.svelte'
import type { Subagents } from '../lib/subagents.svelte'

/** The tab as the panel reads it: a field it starts reading fails the check here. */
type PanelTab = Pick<TabState, 'id' | 'cwd' | 'transcript' | 'awaitingApproval' | 'ui' | 'reachRequest' | 'toast'> & {
  subagents: Pick<Subagents, 'byId' | 'list' | 'running' | 'loadTranscript'>
  dirs: Pick<TabState['dirs'], 'extra'>
}

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function panel(sub: Partial<Subagent>, taskArgs: unknown) {
  const s = { id: 'Fixer', agent: 'implementer', index: 0, status: 'completed', transcript: newTranscript(), startedAt: 0, parentToolCallId: 'call_task', ...sub } as Subagent
  const main = newTranscript()
  main.tools.call_task = { id: 'call_task', name: 'task', status: 'done', args: taskArgs }
  const tab: PanelTab = {
    id: 'tab-1',
    cwd: '/work',
    dirs: { extra: [] },
    subagents: { byId: { [s.id]: s }, list: [s], running: 0, loadTranscript: vi.fn() },
    transcript: main,
    awaitingApproval: new Set(),
    ui: [],
    reachRequest: vi.fn(),
    toast: vi.fn(),
  }
  app = mount(SubagentPanel, { target: document.body, props: { tab: tab as unknown as TabState, selected: s.id, onClose: () => {} } })
  flushSync()
  return {
    meta: () => [...document.querySelectorAll('.meta > span:not(.spacer)')].map((e) => e.textContent!.trim()),
    task: () => document.querySelector('.assignment .task-body .md')?.textContent?.trim(),
  }
}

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

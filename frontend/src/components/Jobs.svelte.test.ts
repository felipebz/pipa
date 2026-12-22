// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => true,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import Chat from './Chat.svelte'
import JobsPanel from './JobsPanel.svelte'
import Message from './Message.svelte'
import { call } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'
import { fromHistory } from '../lib/transcript'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(call).mockClear()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const LIST = 'Background Jobs\nRunning: 1\n\n```text\n[sh-1] bash (running) — 1m\n  make\n[sh-0] bash (failed) — 2m\n  lint\n```'
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0)
  flushSync()
}
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.jobs button')].find((b) => b.textContent === text)

function open(state: Record<string, unknown>) {
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? state : {})) as typeof call)
  const tab = new TabState('tab-1', '/w', {}, '')
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'jobs' }] })
  app = mount(JobsPanel, { target: document.body, props: { tab } })
  return tab
}
const bar = () => document.querySelector<HTMLButtonElement>('.jobs .bar')
const say = async (tab: TabState, text: string) => {
  tab.handle({ type: 'command_output', text })
  await settle()
}

test('while the run waits for jobs the panel lists them, read while it is open; each running one, or all, can be cancelled', async () => {
  const tab = open({ isSettled: false, hasPendingAsyncWork: true })
  tab.handle({ type: 'agent_start' })
  await settle()
  expect(bar()).toBeNull()
  tab.handle({ type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true })
  await settle()
  // Folded, nothing is read.
  await vi.advanceTimersByTimeAsync(20_000)
  expect(sent()).toEqual([])

  bar()!.click()
  await settle()
  expect(sent()).toEqual(['/jobs'])
  await say(tab, LIST)
  expect(bar()!.querySelector('.count')?.textContent).toBe('1')
  expect([...document.querySelectorAll('.job .id')].map((e) => e.textContent)).toEqual(['sh-1', 'sh-0'])
  // Only the one that runs has a Cancel.
  expect(document.querySelectorAll('.job button')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(3000)
  expect(sent()).toEqual(['/jobs', '/jobs'])
  await say(tab, LIST)

  button('jobs.cancel')!.click()
  await settle()
  expect(sent().at(-1)).toBe('/jobs kill sh-1')
  await say(tab, 'Cancelled background job sh-1.')
  expect(sent().at(-1)).toBe('/jobs')
  await say(tab, LIST)
  button('jobs.cancelAll')!.click()
  await settle()
  expect(sent().at(-1)).toBe('/jobs kill all')
  await say(tab, 'Cancelled 1 background job.')

  // The agent wakes with none left: the panel goes, and reads no more.
  tab.handle({ type: 'agent_start' })
  await say(tab, 'No background jobs running. (…)')
  expect(bar()).toBeNull()
  expect(tab.jobs.open).toBe(false)
  const reads = sent().length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(sent()).toHaveLength(reads)
})

test('jobs left running after the session settled show one line with the first of them; open it reads every 3 s, folded every 10 s', async () => {
  const tab = open({ isSettled: true })
  tab.handle({ type: 'session_settled' })
  await settle()
  expect(bar()).toBeNull()
  await say(tab, LIST)
  expect(bar()!.querySelector('.count')?.textContent).toBe('1')
  expect(bar()!.querySelector('.now')?.textContent).toBe('make')
  bar()!.click()
  await settle()
  expect(sent()).toHaveLength(2)
  await say(tab, LIST)
  await vi.advanceTimersByTimeAsync(3000)
  expect(sent()).toHaveLength(3)
  await say(tab, LIST)
  bar()!.click()
  await settle()
  expect(document.querySelector('.job')).toBeNull()
  await vi.advanceTimersByTimeAsync(9_999)
  expect(sent()).toHaveLength(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(sent()).toHaveLength(4)
  await say(tab, 'No background jobs running. (…)')
  expect(bar()).toBeNull()
})

test('the panel stays from one settling to the next while a job runs', async () => {
  const tab = open({ isSettled: true })
  tab.handle({ type: 'session_settled' })
  await settle()
  await say(tab, LIST)
  for (const frame of [{ type: 'agent_start' }, { type: 'turn_end' }, { type: 'agent_end', isTerminal: true, yielded: true }, { type: 'session_settled' }]) {
    tab.handle(frame)
    flushSync()
    expect(bar()?.querySelector('.now')?.textContent, frame.type).toBe('make')
    await settle()
    expect(bar(), frame.type).not.toBeNull()
  }
})

test('a pending request folds the panel; another tab on show leaves it at the pace of a folded one', async () => {
  const tab = open({ isSettled: true })
  tab.handle({ type: 'session_settled' })
  await settle()
  await say(tab, LIST)
  bar()!.click()
  await settle()
  await say(tab, LIST)
  tab.handle({ type: 'extension_ui_request', id: 'ui-1', method: 'form', html: '<input name="a">' })
  await settle()
  expect(tab.jobs.open).toBe(false)
  tab.ui = []
  await settle()
  bar()!.click()
  await settle()
  await say(tab, LIST)
  unmount(app!)
  app = null
  const reads = sent().length
  await vi.advanceTimersByTimeAsync(9_000)
  expect(sent()).toHaveLength(reads)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(sent()).toHaveLength(reads + 1)
})

test('the conversation says it waits for jobs, not that it works', async () => {
  const tab = open({ isSettled: false, hasPendingAsyncWork: true })
  unmount(app!)
  app = mount(Chat, { target: document.body, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } })
  tab.handle({ type: 'agent_start' })
  await settle()
  expect(document.querySelector('.working')?.textContent).toContain('chat.working')
  tab.handle({ type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true })
  await settle()
  expect(document.querySelector('.working')?.textContent).toContain('jobs.waiting')
})

function show(jobs: unknown[]) {
  const transcript = fromHistory([
    { role: 'custom', customType: 'async-result', display: true, content: '<system-notice>\nBackground job sh-1 (make) has completed.\nResume your work using the result below.\nall built\n</system-notice>', details: { jobs } },
  ])
  app = mount(Message, { target: document.body, props: { msg: transcript.messages[0], transcript } })
  flushSync()
}

test('a finished job is a compact card with its result folded; a task\'s is left to the subagents', () => {
  const bash = { jobId: 'sh-1', type: 'bash', status: 'failed', label: 'make', exitCode: 3, durationMs: 85139 }
  show([bash, { jobId: 'Map', type: 'task', status: 'completed' }])
  const card = document.querySelector<HTMLDetailsElement>('details.job')!
  expect(card.open).toBe(false)
  expect(card.querySelectorAll('.job-line')).toHaveLength(1)
  expect(card.querySelector('.job-name')?.textContent).toBe('jobs.finished {"name":"make"}')
  expect([...card.querySelectorAll('.job-facts span')].map((s) => s.textContent)).toEqual(['jobs.status.failed', 'tool.exitCode {"code":3}', '1m25s'])
  expect(card.querySelector('.sys-body')?.textContent).toBe('all built')
  unmount(app!)
  show([{ jobId: 'Map', type: 'task', status: 'completed' }])
  expect(document.body.textContent?.trim()).toBe('')
})

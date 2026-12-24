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
import RunningSubagents from './RunningSubagents.svelte'
import { call } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'

const mounted: Record<string, unknown>[] = []
const opened = vi.fn()
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 })
  vi.mocked(call).mockClear()
  opened.mockClear()
})
afterEach(() => {
  mounted.splice(0).forEach((m) => unmount(m))
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const settle = async () => {
  await vi.advanceTimersByTimeAsync(0)
  flushSync()
}
const text = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.textContent!.replace(/\s+/g, ' ').trim())
const button = (box: string, label: string) => [...document.querySelectorAll<HTMLButtonElement>(`.${box} button`)].find((b) => b.textContent === label)
const commands = () => vi.mocked(call).mock.calls.filter((c) => c[1] !== 'get_state').map((c) => (c[1] === 'prompt' ? (c[2] as { message: string }).message : [c[1], ...Object.values((c[2] ?? {}) as object)].join(' ')))

/** A tab with both boxes, as the composer has them. */
function open() {
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? { isSettled: false, hasPendingAsyncWork: true } : {})) as typeof call)
  const tab = new TabState('tab-1', '/w', {}, '')
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'jobs' }] })
  mounted.push(mount(RunningSubagents, { target: document.body, props: { tab, onOpen: opened } }), mount(JobsPanel, { target: document.body, props: { tab } }))
  return tab
}
const life = (tab: TabState, id: string, status: string, index = 0) => tab.handle({ type: 'subagent_lifecycle', payload: { id, agent: 'task', index, status } })
const at = (tab: TabState, id: string, progress: Record<string, unknown>) => tab.handle({ type: 'subagent_progress', payload: { index: 0, agent: 'task', progress: { id, ...progress } } })
/** omp lists its jobs: a tool left one running, or the reading asked for. */
async function lists(tab: TabState, running: number, body: string) {
  void tab.jobs.load()
  await settle()
  tab.handle({ type: 'command_output', text: `Background Jobs\nRunning: ${running}\n\n\`\`\`text\n${body}\n\`\`\`` })
  await settle()
}

test('subagents in the background show once, in their own box; the jobs box keeps the rest, and what a subagent left running', async () => {
  const tab = open()
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  await lists(tab, 2, '[MapRoutes] task (running) — 4s\n[ReviewTests] task (running) — 4s')
  expect(document.querySelector('.subs .count')?.textContent).toBe('2')
  expect(document.querySelector('.jobs')).toBeNull()

  await lists(tab, 4, '[MapRoutes] task (running) — 9s\n└─ [sh-2] bash (running) — 1s\n     make\n[ReviewTests] task (running) — 9s\n[sh-1] bash (running) — 2s\n  npm run dev')
  expect(document.querySelector('.subs .count')?.textContent).toBe('2')
  expect(document.querySelector('.jobs .count')?.textContent).toBe('2')
  document.querySelector<HTMLElement>('.jobs .bar')!.click()
  flushSync()
  expect(text('.jobs .job > span:first-child')).toEqual(['MapRoutes', 'sh-2', 'sh-1'])
  // omp cancels only the conversation's own: what a subagent runs has no button.
  expect([...document.querySelectorAll('.jobs .job')].map((j) => !!j.querySelector('button'))).toEqual([false, false, true])
  // omp's own total stands for whoever is about to end it.
  expect(tab.jobs.running).toBe(4)
})

test("a task omp has not started yet, or one it runs that the tab does not know, stays in the jobs' box", async () => {
  const tab = open()
  life(tab, 'MapRoutes', 'started')
  await lists(tab, 2, '[MapRoutes] task (running) — 4s\n[Waiting] task (running) — 4s')
  expect(document.querySelector('.jobs .count')?.textContent).toBe('1')
  expect(document.querySelector('.jobs .now')?.textContent).toBe('Waiting')
  life(tab, 'Waiting', 'started', 1)
  await settle()
  expect(document.querySelector('.jobs')).toBeNull()
  expect(document.querySelector('.subs .count')?.textContent).toBe('2')
})

test("cancelling every job of the jobs' box leaves the subagents running", async () => {
  const tab = open()
  life(tab, 'MapRoutes', 'started')
  await lists(tab, 4, '[MapRoutes] task (running) — 9s\n└─ [sh-3] bash (running) — 1s\n     make\n[sh-1] bash (running) — 2s\n  npm run dev\n[sh-2] bash (running) — 2s\n  npm test\n[sh-0] bash (completed) — 2s\n  ls')
  document.querySelector<HTMLElement>('.jobs .bar')!.click()
  await settle()
  vi.mocked(call).mockClear()
  button('jobs', 'jobs.cancelAll')!.click()
  await settle()
  tab.handle({ type: 'command_output', text: 'an earlier reading' })
  await settle()
  tab.handle({ type: 'command_output', text: 'Cancelled background job sh-1.' })
  await settle()
  expect(commands().slice(0, 2)).toEqual(['/jobs kill sh-1', '/jobs kill sh-2'])
  expect(commands().join()).not.toMatch(/kill all|cancel_subagent/)
})

test('folded, what the first one is at; open, each with its state and time, a way to its conversation and to cancel it', async () => {
  const tab = open()
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  at(tab, 'MapRoutes', { durationMs: 4000, currentTool: 'read', currentToolArgs: 'src/routes.ts', recentTools: [] })
  flushSync()
  expect(text('.subs .now')).toEqual(['MapRoutes · read src/routes.ts'])
  document.querySelector<HTMLElement>('.subs .bar')!.click()
  flushSync()
  expect(document.querySelector('.subs .now')).toBeNull()
  // One that ends stays until the last of them does.
  await vi.advanceTimersByTimeAsync(5000)
  life(tab, 'MapRoutes', 'completed')
  flushSync()
  expect(document.querySelector('.subs .count')?.textContent).toBe('1')
  expect(text('.sub .status')).toEqual(['subagents.completed', 'subagents.running'])
  expect(text('.sub .name')).toEqual(['MapRoutes', 'ReviewTests'])
  expect(document.querySelectorAll('.sub .act')).toHaveLength(1)

  document.querySelector<HTMLElement>('.sub .name')!.click()
  expect(opened).toHaveBeenCalledWith('MapRoutes')
  vi.mocked(call).mockClear()
  button('subs', 'subagents.cancel')!.click()
  await settle()
  expect(commands()).toEqual(['cancel_subagent ReviewTests'])
  life(tab, 'ReviewTests', 'aborted', 1)
  flushSync()
  expect(document.querySelector('.subs')).toBeNull()
  // The next ones start folded, without those of before.
  await vi.advanceTimersByTimeAsync(1000)
  life(tab, 'Next', 'started')
  flushSync()
  expect(document.querySelector('.subs.open')).toBeNull()
  document.querySelector<HTMLElement>('.subs .bar')!.click()
  flushSync()
  expect(text('.sub .name')).toEqual(['Next'])
})

test('"cancel all" is on the folded line only when nobody else stops them; open, always', async () => {
  const tab = open()
  tab.handle({ type: 'agent_start' })
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  await settle()
  expect(button('subs', 'subagents.cancelAll')).toBeUndefined()
  document.querySelector<HTMLElement>('.subs .bar')!.click()
  flushSync()
  expect(button('subs', 'subagents.cancelAll')).toBeDefined()
  document.querySelector<HTMLElement>('.subs .bar')!.click()
  tab.handle({ type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true })
  await settle()
  expect(document.querySelector('.subs.open')).toBeNull()
  vi.mocked(call).mockClear()
  button('subs', 'subagents.cancelAll')!.click()
  await settle()
  expect(commands()).toEqual(['cancel_subagent MapRoutes', 'cancel_subagent ReviewTests'])
})

test('one woken after it ended runs anew: its time and the ones beside it count from then', async () => {
  const tab = open()
  life(tab, 'Old', 'started')
  life(tab, 'Before', 'started', 1)
  await vi.advanceTimersByTimeAsync(1000)
  life(tab, 'Old', 'completed')
  life(tab, 'Before', 'completed', 1)
  await vi.advanceTimersByTimeAsync(60_000)
  life(tab, 'Old', 'started')
  await vi.advanceTimersByTimeAsync(2000)
  flushSync()
  expect(tab.subagents.batch.map((s) => s.id)).toEqual(['Old'])
  await lists(tab, 1, '[Old-2] task (running) — 2s Old')
  expect(document.querySelector('.jobs')).toBeNull()
  document.querySelector<HTMLElement>('.subs .bar')!.click()
  flushSync()
  expect(text('.sub .faint')).toEqual(['2.0s'])
})

/** The subagents' box alone: the jobs' one has a timer of its own. */
function box() {
  const tab = new TabState('tab-1', '/w', {}, '')
  const app = mount(RunningSubagents, { target: document.body, props: { tab, onOpen: opened } })
  mounted.push(app)
  return { tab, close: () => unmount(mounted.splice(mounted.indexOf(app), 1)[0]) }
}
const toggle = () => document.querySelector<HTMLElement>('.subs .bar')!.click()
const times = () => text('.sub .faint')
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms)
  flushSync()
}

test('the time of a running one moves each second, and no timer runs while no running time is shown', async () => {
  const { tab, close } = box()
  await settle()
  expect(vi.getTimerCount()).toBe(0)
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  await settle()
  // folded: the line shows no time
  expect(vi.getTimerCount()).toBe(0)
  toggle()
  await settle()
  expect(times()).toEqual(['0ms', '0ms'])
  await pass(1000)
  expect(times()).toEqual(['1.0s', '1.0s'])
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  toggle()
  await settle()
  expect(vi.getTimerCount()).toBe(0)
  toggle()
  life(tab, 'MapRoutes', 'completed')
  await pass(1000)
  expect(times()).toEqual(['1.0s', '2.0s'])
  life(tab, 'ReviewTests', 'completed', 1)
  await settle()
  expect(vi.getTimerCount()).toBe(0)
  life(tab, 'Next', 'started')
  await settle()
  toggle()
  await settle()
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  close()
  await settle()
  expect(vi.getTimerCount()).toBe(0)
})

test("a running one counts on from omp's last figure, and shows omp's own again when the next one comes", async () => {
  const { tab } = box()
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  at(tab, 'MapRoutes', { durationMs: 5000 })
  await settle()
  toggle()
  await settle()
  expect(times()[0]).toBe('5.0s')
  await pass(1000)
  expect(times()[0]).toBe('6.0s')
  at(tab, 'MapRoutes', { durationMs: 5500 })
  flushSync()
  expect(times()[0]).toBe('5.5s')
  // Ended, the figure omp gave last stays.
  await pass(1000)
  at(tab, 'MapRoutes', { durationMs: 6200 })
  life(tab, 'MapRoutes', 'completed')
  await pass(3000)
  expect(times()[0]).toBe('6.2s')
})

test('one woken after it ended does not count the time it was idle', async () => {
  const { tab } = box()
  life(tab, 'Old', 'started')
  life(tab, 'Other', 'started', 1)
  at(tab, 'Old', { durationMs: 5000 })
  life(tab, 'Old', 'completed')
  await pass(60_000)
  life(tab, 'Old', 'started')
  toggle()
  await settle()
  // the row of Old: it started anew, so it is after Other
  expect(text('.sub')[1]).toMatch(/Old .* 5\.0s /)
  at(tab, 'Old', { durationMs: 100 })
  await pass(1000)
  expect(text('.sub')[1]).toMatch(/Old .* 1\.1s /)
})

test('the run says it waits for subagents while any runs, then for the jobs left', async () => {
  const tab = open()
  mounted.push(mount(Chat, { target: document.body, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } }))
  tab.handle({ type: 'agent_start' })
  life(tab, 'MapRoutes', 'started')
  life(tab, 'ReviewTests', 'started', 1)
  tab.handle({ type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true })
  await settle()
  expect(text('.working')).toEqual(['subagents.waiting 2'])
  expect(document.querySelector('.jobs')).toBeNull()
  const agents = '[MapRoutes] task (running) — 4s\n[ReviewTests] task (running) — 4s'
  await lists(tab, 3, `${agents}\n[sh-1] bash (running) — 4s\n  make`)
  expect(text('.working')).toEqual(['subagents.waiting 2'])
  expect(document.querySelector('.jobs .count')?.textContent).toBe('1')
  // They end, with the list still from before: only the job left counts.
  life(tab, 'MapRoutes', 'completed')
  life(tab, 'ReviewTests', 'completed', 1)
  await settle()
  expect(text('.working')).toEqual(['jobs.waitingCount 1'])
  // With nothing but them in that list, no jobs box shows until the agent goes on.
  await lists(tab, 2, agents)
  expect(document.querySelector('.subs')).toBeNull()
  expect(document.querySelector('.jobs')).toBeNull()
  expect(text('.working')).toEqual(['chat.working'])
})

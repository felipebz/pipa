import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { call, svc, type SavedTab } from './bridge'
import { finishedJobs, parseJobs, resultOf, withoutSubagents } from './jobs'
import { searchText } from './search'
import { TabState, reloadFreeTabs } from './tab.svelte'
import { applyEvent, fromHistory, newTranscript, settle, type Transcript } from './transcript'

vi.mock('./bridge', () => ({
  call: vi.fn(),
  svc: new Proxy({ ReloadTab: vi.fn(async () => {}) }, { get: (own, name) => Reflect.get(own, name) ?? (async () => null) }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => true,
  i18n: { locale: 'en' },
}))

// omp 19.8.8's own words.
const NONE = 'No background jobs running. (Background jobs run async tools — e.g. long-running bash, debug, or task subagents that would otherwise tie up a turn. They appear here while alive and briefly after (until their result is delivered; at most ~5 minutes).)'
const listing = (running: number, body: string, fence = '```') => `Background Jobs\nRunning: ${running}\n\n${fence}text\n${body}\n${fence}`
const ONE = listing(1, '[sh-1] bash (running) — 1m\n  for i in $(seq 1 85); do echo tick $i; sleep 1; done; exit 3')

describe('/jobs', () => {
  test('a job a row, with the label under it; one omp gives only the id of has none', () => {
    const text = listing(2, '[sh-2] bash (running) — 4s\n  ( for i in 1 2; do echo tick $i; done )\n[MapRoutes] task (running) — 7s\n[sleep-1] bash (cancelled) — 16s\n  sleep 40')
    expect(parseJobs(text)).toEqual({
      running: 2,
      rows: [
        { kind: 'job', indent: 0, id: 'sh-2', type: 'bash', status: 'running', duration: '4s', agent: '', label: '( for i in 1 2; do echo tick $i; done )' },
        { kind: 'job', indent: 0, id: 'MapRoutes', type: 'task', status: 'running', duration: '7s', agent: '', label: '' },
        { kind: 'job', indent: 0, id: 'sleep-1', type: 'bash', status: 'cancelled', duration: '16s', agent: '', label: 'sleep 40' },
      ],
    })
  })

  test('a label of several lines keeps its own indentation, and one with backticks the longer fence', () => {
    const r = parseJobs(listing(1, '[sh-1] bash (running) — 5s\n  cat <<E\n    ```\n  E', '````'))
    expect('rows' in r && r.rows).toMatchObject([{ id: 'sh-1', label: 'cat <<E\n  ```\nE' }])
  })

  test.each([
    ['unicode', '[Map] task (running) — 4s Agent\n│ look\n├─ Old\n│  └─ [sh-3] bash (running) — 4s\n│       cmd three\n└─ [sh-2] bash (failed) — 4s\n     cmd two\n[sh-4] bash (running) — 4s\n  cmd four'],
    ['ascii', "[Map] task (running) — 4s Agent\n| look\n|-- Old\n|  '-- [sh-3] bash (running) — 4s\n|       cmd three\n'-- [sh-2] bash (failed) — 4s\n     cmd two\n[sh-4] bash (running) — 4s\n  cmd four"],
  ])('the jobs of a subagent are set in as omp sets them (%s)', (_, body) => {
    const r = parseJobs(listing(3, body))
    const rows = 'rows' in r ? r.rows : []
    expect(rows.map((x) => [x.kind, x.id, x.kind === 'job' ? x.label : ''])).toEqual([
      ['job', 'Map', 'look'],
      ['agent', 'Old', ''],
      ['job', 'sh-3', 'cmd three'],
      ['job', 'sh-2', 'cmd two'],
      ['job', 'sh-4', 'cmd four'],
    ])
    expect(rows[0]).toMatchObject({ agent: 'Agent', indent: 0 })
    expect(rows[2].indent).toBeGreaterThan(rows[1].indent)
    expect(rows[3].indent).toBe(rows[1].indent)
    expect(rows[4].indent).toBe(0)
  })

  test('without the subagents, what each left running stays under its name; the tree around it holds', () => {
    const r = parseJobs(
      listing(4, '[Map] task (running) — 4s Agent\n│ look\n├─ Old\n│  └─ [Deep] task (running) — 4s\n└─ [sh-2] bash (running) — 4s\n     cmd two\n[Done] task (completed) — 9s\n[Other] task (running) — 4s\n[sh-4] bash (failed) — 4s\n  cmd four'),
    )
    if (!('rows' in r)) throw new Error('not read')
    const left = withoutSubagents(r, (id) => ['Agent', 'Deep', 'Done'].includes(id))
    expect(left.running).toBe(2)
    expect(left.rows.map((x) => [x.kind, x.id])).toEqual([
      ['agent', 'Agent'],
      ['job', 'sh-2'],
      ['job', 'Other'],
      ['job', 'sh-4'],
    ])
    expect(withoutSubagents(r, () => false).rows).toHaveLength(7)
    // The list read is not changed.
    expect(r).toMatchObject({ running: 4 })
    expect(r.rows).toHaveLength(7)
  })

  test('no jobs, or an output it does not know, stays as omp wrote it', () => {
    for (const text of [NONE, 'Something else', listing(1, 'not a row\n[sh-1] bash (running) — 1s'), 'Background Jobs\nRunning: 1\n\n[sh-1] bash (running) — 1s', '']) {
      expect(parseJobs(text)).toEqual({ text })
    }
  })
})

const RESULT = {
  role: 'custom',
  customType: 'async-result',
  display: true,
  content: '<system-notice>\nBackground job sh-1 (make) has completed.\nResume your work using the result below.\ntick 1\n\n[exit code 3]\n</system-notice>',
  details: { jobs: [{ jobId: 'sh-1', type: 'bash', status: 'failed', label: 'make', exitCode: 3, durationMs: 85139 }] },
}

describe('a finished job\'s message', () => {
  test('its facts, named by what the job was for, then its label, then its id; another message has none', () => {
    expect(finishedJobs(RESULT)).toEqual([{ id: 'sh-1', type: 'bash', status: 'failed', name: 'make', exitCode: 3, durationMs: 85139 }])
    expect(finishedJobs({ ...RESULT, details: { jobs: [{ jobId: 'a', intent: 'Build it', label: 'make' }, { jobId: 'b' }] } })?.map((j) => j.name)).toEqual(['Build it', 'b'])
    expect(finishedJobs({ ...RESULT, customType: 'other' })).toBeUndefined()
    expect(finishedJobs({ ...RESULT, details: undefined })).toBeUndefined()
  })

  test('the result comes without what omp wraps it in for the model', () => {
    expect(resultOf(RESULT.content)).toBe('tick 1\n\n[exit code 3]')
    expect(resultOf('<system-notice>\n2 background jobs have completed. Resume your work using the results below.\n\n── Job a ──\nx\n</system-notice>')).toBe('── Job a ──\nx')
    expect(resultOf('as it is')).toBe('as it is')
  })

  test('search finds what the card shows, not the folded result, and nothing of a task\'s', () => {
    const [m] = fromHistory([RESULT]).messages
    expect(searchText(m)).toBe('jobs.finished {"name":"make"}')
    const [task] = fromHistory([{ ...RESULT, details: { jobs: [{ jobId: 'Map', type: 'task' }] } }]).messages
    expect(searchText(task)).toBe('')
  })
})

describe('waiting for jobs', () => {
  let state: Record<string, unknown> = {}
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
  const flush = () => new Promise((r) => setTimeout(r, 0))
  const answer = async (tab: TabState, text: string) => {
    await flush()
    tab.handle({ type: 'command_output', text })
    await flush()
  }
  const pause = { type: 'agent_end', isTerminal: false, yielded: true, awaitingAsyncWork: true }
  beforeEach(() => {
    vi.clearAllMocks()
    state = { isStreaming: false, isSettled: false, hasPendingAsyncWork: true }
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? state : {})) as typeof call)
  })

  test('from the pause omp says waits on them, until the agent goes on or the session settles', () => {
    const tab = new TabState('t', '/w', {})
    tab.handle({ type: 'agent_start' })
    expect(tab.jobs.waiting).toBe(false)
    tab.handle(pause)
    expect(tab.jobs.waiting).toBe(true)
    tab.handle({ type: 'agent_start' })
    expect(tab.jobs.waiting).toBe(false)
    // Its last job cancelled, a run ends without the agent starting again.
    tab.handle(pause)
    tab.handle({ type: 'session_settled' })
    expect(tab.jobs.waiting).toBe(false)
    // A pause for something else (a retry, a reminder).
    tab.handle({ type: 'agent_end', isTerminal: false, yielded: false })
    expect(tab.jobs.waiting).toBe(false)
  })

  test('a tab reopened reads it from the state; a state read live, which may be late, does not turn it on', async () => {
    const tab = new TabState('t', '/w', {})
    await tab.refresh()
    expect(tab.jobs.waiting).toBe(false)
    await tab.refresh(true)
    expect(tab.jobs.waiting).toBe(true)
    state = { isStreaming: true, isSettled: false, hasPendingAsyncWork: true }
    await tab.refresh(true)
    expect(tab.jobs.waiting).toBe(false)
  })

  test('/jobs stays out of the conversation and gives the count; the agent going on forgets a list without jobs running', async () => {
    const tab = new TabState('t', '/w', {})
    tab.handle(pause)
    void tab.jobs.load()
    await answer(tab, ONE)
    expect(tab.jobs.running).toBe(1)
    expect(tab.transcript.messages).toHaveLength(0)
    tab.jobs.open = true
    tab.handle({ type: 'agent_start' })
    expect(tab.jobs.running).toBe(1)
    tab.jobs.open = false
    void tab.jobs.load()
    await answer(tab, listing(0, '[sh-1] bash (completed) — 1m\n  make'))
    tab.handle({ type: 'agent_start' })
    expect(tab.jobs.report).toBeNull()
  })

  test('cancelling says what omp answered and reads the list again, after a read already under way', async () => {
    const tab = new TabState('t', '/w', {})
    void tab.jobs.load()
    const done = tab.jobs.kill('sh-1')
    await flush()
    expect(sent()).toEqual(['/jobs', '/jobs kill sh-1'])
    await answer(tab, ONE)
    await answer(tab, 'Cancelled background job sh-1.')
    expect(tab.toasts.at(-1)?.text).toBe('Cancelled background job sh-1.')
    expect(sent()).toEqual(['/jobs', '/jobs kill sh-1', '/jobs'])
    await answer(tab, NONE)
    await done
    expect(tab.jobs.report).toEqual({ text: NONE })
    expect(tab.jobs.killing).toBe('')
  })

  test('a result that arrives reads the list again only while it shows', async () => {
    const tab = new TabState('t', '/w', {})
    tab.handle({ type: 'message_end', messageId: 'm1', message: RESULT })
    await flush()
    expect(sent()).toEqual([])
    tab.jobs.open = true
    tab.handle({ type: 'message_end', messageId: 'm2', message: RESULT })
    await flush()
    expect(sent()).toEqual(['/jobs'])
  })
})

describe('jobs left running once the session settled', () => {
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').length
  const answer = async (tab: TabState, text: string) => {
    tab.handle({ type: 'command_output', text })
    await vi.advanceTimersByTimeAsync(0)
  }
  async function settled(commands = [{ name: 'jobs' }]) {
    const tab = new TabState('t', '/w', {})
    tab.handle({ type: 'available_commands_update', commands })
    tab.handle({ type: 'agent_start' })
    tab.handle({ type: 'session_settled' })
    await vi.advanceTimersByTimeAsync(0)
    return tab
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? { isSettled: true } : {})) as typeof call)
  })
  afterEach(() => vi.useRealTimers())

  test('settling reads /jobs once, out of the conversation; while any runs it is read every 10 s, until none does', async () => {
    const tab = await settled()
    expect(sent()).toBe(1)
    await answer(tab, ONE)
    expect(tab.jobs.running).toBe(1)
    expect(tab.transcript.messages).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(sent()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(sent()).toBe(2)
    // Done, omp still lists it for a while.
    await answer(tab, listing(0, '[sh-1] bash (completed) — 1m\n  make'))
    expect(tab.jobs.running).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(2)
  })

  test('without jobs it is read that once; an omp without /jobs, which would take it as a prompt, is not asked', async () => {
    const tab = await settled()
    await answer(tab, NONE)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(1)
    await settled([])
    expect(sent()).toBe(1)
  })

  test('the open panel reads at its own pace; closed, the 10 s start again', async () => {
    const tab = await settled()
    await answer(tab, ONE)
    tab.jobs.open = true
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(1)
    tab.jobs.open = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent()).toBe(2)
  })

  test.each([
    ['omp stops', (tab: TabState) => tab.onClosed('gone')],
    ['omp restarts', (tab: TabState) => tab.onRestarting(1, 3, '')],
    ['the tab closes', (tab: TabState) => tab.jobs.stop()],
  ])('nothing is read or shown after %s, not even with a read under way', async (_, end) => {
    const tab = await settled()
    await answer(tab, ONE)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent()).toBe(2)
    end(tab)
    await answer(tab, ONE)
    expect(tab.jobs.running).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(2)
  })

  test('the agent at work changes nothing: the jobs still count and are read every 10 s, until none runs', async () => {
    const tab = await settled()
    await answer(tab, ONE)
    tab.handle({ type: 'agent_start' })
    expect(tab.jobs.running).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent()).toBe(2)
    expect(tab.jobs.running).toBe(1)
    await answer(tab, ONE)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent()).toBe(3)
    await answer(tab, NONE)
    expect(tab.jobs.running).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(3)
  })

  test('omp does not start again by itself while a job runs, nor before the first reading says; it does once none does', async () => {
    const tab = await settled()
    tab.reloadWanted = { kind: 'credentials' }
    // Settled, but /jobs has not answered.
    expect(tab.busy).toBe(false)
    reloadFreeTabs([tab])
    expect(svc.ReloadTab).not.toHaveBeenCalled()
    await answer(tab, ONE)
    for (const wanted of [{ kind: 'credentials' }, { kind: 'update', version: '1' }, { kind: 'mcp' }] as const) {
      tab.reloadWanted = wanted
      reloadFreeTabs([tab])
    }
    expect(svc.ReloadTab).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    await answer(tab, NONE)
    reloadFreeTabs([tab])
    expect(svc.ReloadTab).toHaveBeenCalledTimes(1)
  })

  test('told of the jobs, the user has omp start again over them, though not over a reply', async () => {
    const tab = await settled()
    await answer(tab, ONE)
    tab.mcp.changed = true
    // Asked for before the job was known: it waits, and can be asked for again.
    tab.reloadWanted = { kind: 'mcp' }
    tab.handle({ type: 'agent_start' })
    tab.mcp.applyNow(true)
    reloadFreeTabs([tab])
    expect(svc.ReloadTab).not.toHaveBeenCalled()
    tab.handle({ type: 'session_settled' })
    await answer(tab, ONE)
    reloadFreeTabs([tab])
    // omp would leave them running, out of reach: they are cancelled first.
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.mocked(call).mock.calls.at(-1)?.[2]).toEqual({ message: '/jobs kill all' })
    expect(svc.ReloadTab).not.toHaveBeenCalled()
    await answer(tab, 'Cancelled 1 background job.')
    expect(svc.ReloadTab).toHaveBeenCalledTimes(1)
  })

  test('a new approval mode cancels the jobs before omp starts again, and does not wait for an omp that hangs', async () => {
    const mode = vi.fn(async () => null)
    Object.assign(svc, { SetTabApprovalMode: mode })
    const last = () => vi.mocked(call).mock.calls.at(-1)?.[2]
    const tab = await settled()
    await answer(tab, ONE)
    void tab.approval.setTab('write')
    await vi.advanceTimersByTimeAsync(0)
    expect(last()).toEqual({ message: '/jobs kill all' })
    expect(mode).not.toHaveBeenCalled()
    await answer(tab, 'Cancelled 1 background job.')
    expect(mode).toHaveBeenCalledTimes(1)

    void tab.approval.setTab('yolo')
    await vi.advanceTimersByTimeAsync(1999)
    expect(mode).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(mode).toHaveBeenCalledTimes(2)
    tab.jobs.stop()
  })

  test('a new approval mode without jobs cancels nothing', async () => {
    const mode = vi.fn(async () => null)
    Object.assign(svc, { SetTabApprovalMode: mode })
    const tab = await settled()
    await answer(tab, NONE)
    void tab.approval.setTab('write')
    await vi.advanceTimersByTimeAsync(0)
    await answer(tab, NONE)
    expect(mode).toHaveBeenCalledTimes(1)
    expect(vi.mocked(call).mock.calls.some((c) => JSON.stringify(c[2])?.includes('kill'))).toBe(false)
  })

  test('a tab whose omp has not started reads nothing', async () => {
    const tab = new TabState('t', '/w', {})
    tab.dormant = { cwd: '/w' } as SavedTab
    await tab.jobs.load()
    expect(sent()).toBe(0)
  })
})

describe('a job started in the middle of a reply', () => {
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').length
  const answer = async (tab: TabState, text: string) => {
    tab.handle({ type: 'command_output', text })
    await vi.advanceTimersByTimeAsync(0)
  }
  const end = (id: string, details: object, tool = 'bash') => ({ type: 'tool_execution_end', toolCallId: id, toolName: tool, result: { content: [{ type: 'text', text: '' }], details } })
  const amp = (id: string) => end(id, { backgroundJobs: [{ id: 'bg-1', label: 'sleep 60', pid: 42 }] })
  function working() {
    const tab = new TabState('t', '/w', {})
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'jobs' }] })
    tab.handle({ type: 'agent_start' })
    return tab
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? { isSettled: false } : {})) as typeof call)
  })
  afterEach(() => vi.useRealTimers())

  test("a command's & shows before the reply ends, and goes once it is done, the agent still at work", async () => {
    const tab = working()
    tab.handle(amp('c1'))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toBe(1)
    await answer(tab, ONE)
    expect(tab.jobs.running).toBe(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent()).toBe(2)
    await answer(tab, NONE)
    expect(tab.jobs.running).toBe(0)
  })

  test.each([
    ['a command gone to the background', end('c1', { async: { state: 'running', jobId: 'sh-1', type: 'bash' } })],
    ['a background task', end('c1', { async: { state: 'running', jobId: 'MapRoutes', type: 'task' } }, 'task')],
  ])('%s is read at once too', async (_, frame) => {
    const tab = working()
    tab.handle(frame)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toBe(1)
  })

  test("a subagent's job is read too", async () => {
    const tab = working()
    tab.handle({ type: 'subagent_event', payload: { id: 'A', event: amp('c1') } })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toBe(1)
  })

  test('a job started while a reading is under way reads the list again after it', async () => {
    const tab = working()
    tab.handle(amp('c1'))
    await vi.advanceTimersByTimeAsync(0)
    tab.handle(amp('c2'))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toBe(1)
    await answer(tab, ONE)
    expect(sent()).toBe(2)
  })

  test('a reply without jobs reads nothing before it ends; an omp without /jobs is not asked', async () => {
    const tab = working()
    tab.handle(end('c1', { async: { state: 'completed', jobId: 'sh-1', type: 'bash' } }))
    tab.handle(end('c2', { backgroundJobs: [] }))
    tab.handle(end('c3', {}))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sent()).toBe(0)
    tab.handle({ type: 'available_commands_update', commands: [] })
    tab.handle(amp('c4'))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent()).toBe(0)
  })
})

describe('a call moved to the background', () => {
  const result = (text: string, state: string) => ({ content: [{ type: 'text', text }], details: { async: { state, jobId: 'sh-1', type: 'bash' } } })
  function promoted() {
    const t = newTranscript()
    applyEvent(t, { type: 'tool_execution_start', toolCallId: 'c', toolName: 'bash', args: { command: 'make' } })
    applyEvent(t, { type: 'tool_execution_end', toolCallId: 'c', toolName: 'bash', result: result('tick 1\n[backgrounded as sh-1]', 'running') })
    applyEvent(t, { type: 'message_end', messageId: 'm', message: { role: 'toolResult', toolCallId: 'c', toolName: 'bash', ...result('tick 1\n[backgrounded as sh-1]', 'running') } })
    return t
  }
  const text = (t: Transcript) => t.tools.c.result.content[0].text

  test('its card goes on with the output that comes after, until the job ends', () => {
    const t = promoted()
    settle(t, true)
    expect(t.tools.c.status).toBe('running')
    applyEvent(t, { type: 'tool_execution_update', toolCallId: 'c', partialResult: result('tick 1\ntick 2', 'running') })
    expect([t.tools.c.status, text(t)]).toEqual(['running', 'tick 1\ntick 2'])
    applyEvent(t, { type: 'tool_execution_update', toolCallId: 'c', partialResult: result('tick 1\ntick 2\n[exit code 3]', 'failed') })
    expect([t.tools.c.status, text(t)]).toEqual(['error', 'tick 1\ntick 2\n[exit code 3]'])
  })

  test('once nothing runs, or read from the history, it does not look running', () => {
    const t = promoted()
    settle(t)
    expect(t.tools.c.status).toBe('done')
    const h = fromHistory([{ role: 'toolResult', toolCallId: 'c', toolName: 'bash', ...result('tick 1', 'running') }])
    expect(h.tools.c.status).toBe('done')
  })
})

// @vitest-environment happy-dom
import { flushSync } from 'svelte'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { Sleeper, TICK_MS } from './sleep.svelte'
import { TabState } from './tab.svelte'
import { reloadAfterUpdate } from './ompUpdate.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  svc: { Messages: vi.fn(), Entries: vi.fn(), ApprovalMode: vi.fn(async () => ({})), SessionTitle: vi.fn(async () => ''), WakeTab: vi.fn(async () => {}), Changes: vi.fn(async () => null) },
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string, n: number) => `${key} ${n}`, has: () => false, i18n: { locale: 'en' } }))

const STATE = { sessionFile: '/s/a.jsonl', sessionId: 's', isStreaming: false, isSettled: true, messageCount: 2 }
const text = (tab: TabState) => tab.transcript.messages.map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : m.content?.map((b: any) => b.text).join('')}`)
let file: unknown[]

beforeEach(() => {
  vi.clearAllMocks()
  file = [{ role: 'user', content: 'hello', timestamp: 1 }]
  vi.mocked(svc.Messages).mockImplementation((async () => file) as never)
  vi.mocked(svc.Entries).mockImplementation((async () => ({ entries: [], leafId: '' })) as never)
  vi.mocked(call).mockImplementation((async (_: string, command: string) => (command === 'get_state' ? { ...STATE } : command === 'prompt' ? { agentInvoked: true } : null)) as never)
})

async function tabOf(id = 'tab-1') {
  const tab = new TabState(id, '/w', { ...STATE })
  await tab.loadHistory()
  await new Promise((r) => setTimeout(r, 0))
  return tab
}
const sent = () => vi.mocked(call).mock.calls.filter(([, c]) => c === 'prompt').map(([id, , p]) => `${id} ${(p as any).message}`)
const settle = () => new Promise((r) => setTimeout(r, 0))

test('a scheduled message waits for what is under way, an edit too, but not for jobs in the background', async () => {
  const tab = await tabOf()
  expect(tab.takesScheduled).toBe(true)
  tab.jobs.report = { rows: [], running: 1 } as never
  tab.draft.write('typed')
  expect(tab.takesScheduled).toBe(true)
  for (const [set, unset] of [
    [() => (tab.draft.edit = { session: 's' } as never), () => (tab.draft.edit = null)],
    [() => (tab.jobs.waiting = true), () => (tab.jobs.waiting = false)],
    [() => (tab.moving = 'moving'), () => (tab.moving = '')],
    [() => (tab.reloadWanted = { kind: 'credentials' }), () => (tab.reloadWanted = null)],
    [() => tab.handle({ type: 'paused_changed', paused: true }), () => tab.handle({ type: 'paused_changed', paused: false })],
    [() => (tab.closed = 'gone'), () => (tab.closed = null)],
  ]) {
    set()
    expect(tab.takesScheduled).toBe(false)
    unset()
    expect(tab.takesScheduled).toBe(true)
  }
})

describe('what keeps a tab from sleeping, on this side', () => {
  const job = { rows: [], running: 1 } as never
  const cases: [string, (t: TabState) => void][] = [
    ['a reply', (t) => (t.busy = true)],
    ['a pause', (t) => t.handle({ type: 'paused_changed', paused: true })],
    ['a subagent', (t) => t.subagents.upsert({ id: 'S', agent: 'a', status: 'running' })],
    ['a background job', (t) => (t.jobs.report = job)],
    ['jobs being read', (t) => (t.jobs.checking = true)],
    ['a turn that waits for jobs', (t) => (t.jobs.waiting = true)],
    ['a request', (t) => t.ui.push({ id: 'u', method: 'confirm' })],
    ['a queued message', (t) => (t.queue = { steering: [], followUp: ['later'] })],
    ['a loop', (t) => (t.loop = { mode: 'x' } as never)],
    ['a goal', (t) => (t.goal = { goal: { status: 'active' } } as never)],
    ['a goal command', (t) => (t.goalBusy = true)],
    ['a side question', (t) => (t.btw = [{ id: 'b', question: 'q', answer: '', status: 'running', createdAt: 1, updatedAt: 1 }])],
    ['a branch move', (t) => (t.moving = 'moving')],
    ['the history being read', (t) => (t.loading = true)],
    ['omp to start again', (t) => (t.reloadWanted = { kind: 'credentials' })],
    ['omp starting again', (t) => (t.restarting = { attempt: 1, max: 3, reason: '' })],
    ['omp stopped', (t) => (t.closed = 'gone')],
    ['a tab not started', (t) => (t.dormant = { cwd: '/w', profile: '' })],
    ['a conversation without a file', (t) => (t.state = {})],
    ['a conversation without messages', (t) => (t.transcript.messages = [])],
  ]
  test.each(cases)('%s', async (_, set) => {
    const tab = await tabOf()
    expect(tab.sleepy).toBe(true)
    set(tab)
    expect(tab.sleepy).toBe(false)
  })
  test('another machine; a paused goal does not', async () => {
    const far = new TabState('t', '/w', { ...STATE }, '', 'box')
    far.transcript = (await tabOf()).transcript
    expect(far.sleepy).toBe(false)
    const tab = await tabOf()
    tab.goal = { goal: { status: 'paused' } } as never
    expect(tab.sleepy).toBe(true)
  })
})

describe('when', () => {
  let stop = () => {}
  const slept: string[] = []
  const app = $state({ tabs: [] as TabState[], active: '', after: 30 })
  let sleep: (id: string) => Promise<unknown>
  async function start(n: number) {
    app.tabs = await Promise.all(Array.from({ length: n }, (_, i) => tabOf(`t${i}`)))
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    slept.length = 0
    app.active = ''
    app.after = 30
    sleep = async (id) => void slept.push(id)
    let sleeper!: Sleeper
    stop = $effect.root(() => {
      sleeper = new Sleeper({ tabs: () => app.tabs, active: () => app.tabs.find((t) => t.id === app.active), after: () => app.after, sleep: (id) => sleep(id) })
    })
    flushSync()
    return sleeper
  }
  /** minutes go by, a tick each */
  async function minutes(n: number) {
    for (let i = 0; i < n; i++) await vi.advanceTimersByTimeAsync(TICK_MS)
  }
  afterEach(() => {
    stop()
    vi.useRealTimers()
  })

  test('after the time in the settings; the tab on show never', async () => {
    await start(2)
    app.active = 't1'
    await minutes(29)
    expect(slept).toEqual([])
    await minutes(1)
    expect(slept).toEqual(['t0'])
    await minutes(200)
    expect(slept).not.toContain('t1')
  })

  test('never, when the settings say so; a time set later counts what went by', async () => {
    await start(1)
    app.after = 0
    await minutes(300)
    expect(slept).toEqual([])
    app.after = 15
    await minutes(1)
    expect(slept).toEqual(['t0'])
  })

  test('work, or a look at the tab, between two ticks starts the time anew', async () => {
    await start(2)
    await minutes(29)
    app.tabs[0].busy = true
    flushSync()
    app.tabs[0].busy = false
    app.active = 't1'
    flushSync()
    app.active = ''
    await minutes(29)
    expect(slept).toEqual([])
    await minutes(1)
    expect(slept).toEqual(['t0', 't1'])
  })

  test("the computer's sleep does not count, and each tab is looked at again after the one before", async () => {
    await start(3)
    vi.setSystemTime(Date.now() + 9 * 3600_000)
    await minutes(1)
    expect(slept).toEqual([])
    // The first takes its time to end; meanwhile the second is at work.
    sleep = async (id) => {
      slept.push(id)
      app.tabs[1].busy = true
      flushSync()
    }
    await minutes(30)
    expect(slept).toEqual(['t0', 't2'])
  })

  test('one the Go side keeps awake is asked again after as long; a failure stops nobody', async () => {
    await start(2)
    sleep = async (id) => {
      slept.push(id)
      if (id === 't0') throw new Error('no')
    }
    await minutes(30)
    expect(slept).toEqual(['t0', 't1'])
    await minutes(29)
    expect(slept).toHaveLength(2)
    await minutes(1)
    expect(slept).toEqual(['t0', 't1', 't0', 't1'])
  })
})

describe('asleep and back', () => {
  test('what shows stays; what is sent waits for omp and goes once, in order', async () => {
    const tab = await tabOf()
    tab.widgets = [{ key: 'w', lines: ['a'], placement: 'aboveEditor' }]
    const before = tab.transcript
    tab.onSlept()
    expect([tab.asleep, tab.sleeping, tab.blocked, tab.phase, tab.free, tab.sleepy]).toEqual([true, true, false, 'idle', false, false])
    expect(tab.transcript).toBe(before)
    expect(tab.closeRisks).toEqual([])
    // Nothing asks omp for its jobs, as a tab that closes would.
    expect(await tab.jobs.check()).toBe(0)
    vi.mocked(call).mockClear()

    const one = tab.send('one')
    const two = tab.send('two')
    await settle()
    expect(sent()).toEqual([])
    expect(svc.WakeTab).toHaveBeenCalledTimes(1)
    await tab.onWoke({ ...STATE }, false, false)
    expect(await Promise.all([one, two])).toEqual([true, true])
    expect(sent()).toEqual(['tab-1 one', 'tab-1 two'])
    expect(tab.asleep || tab.waking).toBe(false)
    expect(text(tab)).toEqual(['user: hello'])
    expect(tab.transcript).toBe(before)
    expect(tab.widgets).toHaveLength(1)
    expect(svc.Messages).toHaveBeenCalledTimes(1)
  })

  test('a local:// file wakes it, and its omp answers; asking whether it does not wake', async () => {
    const tab = await tabOf()
    tab.onSlept()
    let awake = false
    vi.mocked(call).mockImplementation((async (_: string, command: string) => {
      if (command === 'get_local_files' && !awake) throw new Error('asleep')
      return command === 'get_state' ? { ...STATE } : command === 'resolve_local_file' ? { path: '/h/local/PLAN.md' } : { files: [] }
    }) as never)
    tab.locals.want()
    await settle()
    expect([tab.locals.offered, vi.mocked(svc.WakeTab).mock.calls.length]).toEqual([false, 0])
    const path = tab.locals.path('local://PLAN.md')
    await settle()
    expect(vi.mocked(call).mock.calls.some(([, c]) => c === 'resolve_local_file')).toBe(false)
    awake = true
    await tab.onWoke({ ...STATE }, false, false)
    expect(await path).toBe('/h/local/PLAN.md')
    expect(svc.WakeTab).toHaveBeenCalledTimes(1)
    await settle()
    expect(tab.locals.offered).toBe(true)
  })

  test('the user goes there and back while it wakes: omp starts once', async () => {
    const tab = await tabOf()
    tab.onSlept()
    void tab.wake()
    void tab.wake()
    expect(tab.sleeping).toBe(false)
    await tab.onWoke({ ...STATE }, false, false)
    void tab.wake()
    expect(svc.WakeTab).toHaveBeenCalledTimes(1)
  })

  test('a conversation another omp went on with is read again, ahead of what waits', async () => {
    const tab = await tabOf()
    tab.onSlept()
    file = [...file, { role: 'user', content: 'from the terminal', timestamp: 2 }]
    const one = tab.send('one')
    await settle()
    let sentBefore = -1
    vi.mocked(svc.Messages).mockImplementation((async () => ((sentBefore = sent().length), file)) as never)
    await tab.onWoke({ ...STATE }, true, false)
    await one
    expect(sentBefore).toBe(0)
    expect(text(tab)).toEqual(['user: hello', 'user: from the terminal'])
    expect(sent()).toEqual(['tab-1 one'])
  })

  test('omp does not start: the message comes back, and the end is told once', async () => {
    const tab = await tabOf()
    tab.onSlept()
    const one = tab.send('one')
    await settle()
    tab.onRestarting(2, 3, 'omp exited')
    expect(tab.blocked).toBe(true)
    tab.onClosed('omp exited')
    expect(await one).toBe(false)
    expect(sent()).toEqual([])
    expect(text(tab)).toEqual(['user: hello', 'error: app.processExitedReason'])
    expect(tab.asleep).toBe(false)
  })

  test('new accounts and a new omp are read as it wakes, not by one more start', async () => {
    const tab = await tabOf()
    tab.onSlept()
    reloadAfterUpdate([tab], '20.0.0')
    expect(tab.reloadWanted).toBeNull()
    void tab.wake()
    // Starting already: maybe with what was there before.
    reloadAfterUpdate([tab], '20.0.0')
    expect(tab.reloadWanted).not.toBeNull()
  })

  test("an extension's widget that does not come back goes", async () => {
    const tab = await tabOf()
    const show = (key: string) => tab.handle({ type: 'extension_ui_request', id: key, method: 'setWidget', widgetKey: key, widgetLines: [key] })
    show('kept')
    show('gone')
    tab.handle({ type: 'extension_ui_request', id: 's', method: 'setStatus', statusKey: 'old', statusText: 'x' })
    tab.onSlept()
    vi.useFakeTimers()
    await tab.onWoke({ ...STATE }, false, false)
    show('kept')
    expect(tab.widgets.map((w) => w.key)).toEqual(['kept', 'gone'])
    vi.advanceTimersByTime(5000)
    vi.useRealTimers()
    expect(tab.widgets.map((w) => w.key)).toEqual(['kept'])
    expect(tab.statuses).toEqual({})
  })

  describe('each omp counts its messages from the start', () => {
    /** A turn as omp sends it; before the reply ends, what shows is checked. */
    function turn(tab: TabState, n: number, during = () => {}) {
      const user = { role: 'user', content: `ask ${n}`, timestamp: n * 10 }
      const reply = (text: string) => ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: n * 10 + 1 })
      tab.handle({ type: 'message_start', messageId: 'msg-1', message: user })
      tab.handle({ type: 'message_end', messageId: 'msg-1', message: user })
      tab.handle({ type: 'message_start', messageId: 'msg-2', message: { ...reply(''), content: [] } })
      tab.handle({ type: 'message_update', messageId: 'msg-2', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_start', contentIndex: 0, block: { type: 'text', text: '' } } })
      tab.handle({ type: 'message_update', messageId: 'msg-2', message: { role: 'assistant' }, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: `half ${n}` } })
      during()
      tab.handle({ type: 'message_end', messageId: 'msg-2', message: reply(`answer ${n}`) })
    }
    const turns = (to: number) => Array.from({ length: to }, (_, i) => [`user: ask ${i + 1}`, `assistant: answer ${i + 1}`]).flat()

    test('slept and woke twice: every turn stays, in order, and the reply streams into its own message', async () => {
      const tab = await tabOf()
      turn(tab, 1)
      for (const n of [2, 3]) {
        const keys = tab.transcript.messages.map((m) => m.key)
        tab.onSlept()
        await tab.onWoke({ ...STATE }, false, false)
        turn(tab, n, () => {
          expect(text(tab)).toEqual(['user: hello', ...turns(n - 1), `user: ask ${n}`, `assistant: half ${n}`])
          expect(tab.transcript.messages.map((m) => m.streaming).lastIndexOf(false)).toBe(tab.transcript.messages.length - 2)
        })
        expect(tab.transcript.messages.slice(0, keys.length).map((m) => m.key)).toEqual(keys)
      }
      expect(text(tab)).toEqual(['user: hello', ...turns(3)])
      expect(new Set(tab.transcript.messages.map((m) => m.key)).size).toBe(7)
      expect(svc.Messages).toHaveBeenCalledTimes(1)
    })

    test('a frame of the new omp that comes while the tab still wakes', async () => {
      const tab = await tabOf()
      turn(tab, 1)
      tab.onSlept()
      const woke = tab.onWoke({ ...STATE }, false, false)
      turn(tab, 2)
      await woke
      expect(text(tab)).toEqual(['user: hello', ...turns(2)])
    })

    test('started again: the conversation is read again; when that fails, what stays is not written over', async () => {
      const tab = await tabOf()
      turn(tab, 1)
      tab.onRestarting(1, 3, 'omp exited')
      file = [...file, { role: 'user', content: 'ask 1', timestamp: 10 }, { role: 'assistant', content: [{ type: 'text', text: 'answer 1' }], timestamp: 11 }]
      await tab.onRestarted({ ...STATE }, false)
      expect(svc.Messages).toHaveBeenCalledTimes(2)
      turn(tab, 2)
      expect(text(tab).filter((m) => !m.startsWith('info'))).toEqual(['user: hello', ...turns(2)])

      vi.mocked(svc.Messages).mockRejectedValue(new Error('no answer'))
      tab.onRestarting(1, 3, 'omp exited')
      await tab.onRestarted({ ...STATE }, false)
      turn(tab, 3)
      expect(text(tab).filter((m) => !m.startsWith('info'))).toEqual(['user: hello', ...turns(3)])
    })

    test('a subagent of before that gets another message goes on after what it had', async () => {
      const tab = await tabOf()
      const life = (status: string) => tab.handle({ type: 'subagent_lifecycle', payload: { id: 'Scout', agent: 'task', status } })
      // omp gives a subagent's messages no id.
      const says = (t: string, timestamp: number) => {
        for (const type of ['message_start', 'message_end']) tab.handle({ type: 'subagent_event', payload: { id: 'Scout', event: { type, message: { role: 'assistant', content: [{ type: 'text', text: t }], timestamp } } } })
      }
      life('started')
      says('first', 1)
      life('completed')
      for (const [i, t] of ['second', 'third'].entries()) {
        tab.onSlept()
        await tab.onWoke({ ...STATE }, false, false)
        life('started')
        says(t, i + 2)
        life('completed')
      }
      const { messages } = tab.subagents.byId.Scout.transcript
      expect(messages.map((m) => m.content[0].text)).toEqual(['first', 'second', 'third'])
      expect(new Set(messages.map((m) => m.key)).size).toBe(3)
    })
  })
})

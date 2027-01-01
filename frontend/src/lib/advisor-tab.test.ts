import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { TabState } from './tab.svelte'
import type { CommandOutputs } from './commandOutput'
import { statusLabel } from './advisor.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: {
    SetModelRoles: vi.fn(async () => {}),
    OpenInEditor: vi.fn(async () => {}),
  },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => true,
  i18n: { locale: 'en' },
}))

/** what get_state says next */
let state: Record<string, unknown> = {}
beforeEach(() => {
  vi.clearAllMocks()
  state = { advisorEnabled: false, advisors: [] }
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? state : {})) as typeof call)
})
afterEach(() => vi.useRealTimers())

const ADVISOR = { name: 'advisor', subcommands: [{ name: 'on' }, { name: 'off' }, { name: 'status' }] }
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const stateReads = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'get_state').length
const flush = () => new Promise((r) => setTimeout(r, 0))

function tabWith(commands: unknown[] = [ADVISOR]) {
  const tab = new TabState('tab-1', '/w', { ...state })
  tab.handle({ type: 'available_commands_update', commands })
  return tab
}
/** omp answers the oldest command waiting */
const answer = async (tab: TabState, text: string) => {
  await flush()
  tab.handle({ type: 'command_output', text })
  await flush()
}
const RUNNING = [{ name: 'default', status: 'running', model: { provider: 'fake', id: 'fake-model' } }]

test('the switch needs an omp with an advisor that offers /advisor', () => {
  expect(tabWith([]).advisor.available).toBe(false)
  state = {}
  expect(tabWith().advisor.available).toBe(false)
  state = { advisorEnabled: false, advisors: [] }
  expect(tabWith().advisor.available).toBe(true)
})

test('turning it on sends /advisor on, keeps omp\'s answer out of the chat and reads the state again', async () => {
  const tab = tabWith()
  state = { advisorEnabled: true, advisors: RUNNING }
  const done = tab.advisor.setEnabled(true)
  await flush()
  expect(tab.advisor.busy).toBe(true)
  await answer(tab, 'Advisor enabled.')
  expect(await done).toBe(true)
  expect(tab.advisor.busy).toBe(false)
  expect(sent()).toEqual(['/advisor on'])
  expect(tab.transcript.messages).toEqual([])
  expect(tab.advisor.overview).toEqual({ supported: true, enabled: true, advisors: [{ name: 'default', status: 'running', model: 'fake/fake-model' }] })
  expect(tab.toasts).toEqual([])
})

test('off sends /advisor off; the roster is gone from the state', async () => {
  state = { advisorEnabled: true, advisors: RUNNING }
  const tab = tabWith()
  state = { advisorEnabled: false, advisors: [] }
  const done = tab.advisor.setEnabled(false)
  await answer(tab, 'Advisor disabled.')
  await done
  expect(sent()).toEqual(['/advisor off'])
  expect(tab.advisor.overview.enabled).toBe(false)
})

test('on without a model: no toast, the state says it and the picker shows it', async () => {
  const tab = tabWith()
  state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] }
  const done = tab.advisor.setEnabled(true)
  await answer(tab, "Advisor setting enabled, but no model is assigned to the 'advisor' role.")
  expect(await done).toBe(true)
  expect(tab.toasts).toEqual([])
  expect(tab.advisor.overview.advisors).toEqual([{ name: 'default', status: 'no_model' }])
})

test('the WATCHDOG.yml warnings come ahead of the answer: a toast, with the file they name to open', async () => {
  const tab = tabWith()
  const done = tab.advisor.setEnabled(true)
  await answer(tab, 'WATCHDOG.yml: /home/u/agent/WATCHDOG.yml: failed to parse YAML (Unexpected token)')
  // Still waiting for the answer: the warning is not the end.
  expect(tab.advisor.busy).toBe(true)
  await answer(tab, 'Advisor enabled.')
  await done
  expect(tab.toasts).toHaveLength(1)
  const [toast] = tab.toasts
  expect(toast.level).toBe('warning')
  expect(toast.text).toContain('/home/u/agent/WATCHDOG.yml: failed to parse YAML')
  expect(toast.action?.label).toContain('"file":"WATCHDOG.yml"')
  toast.action!.run()
  expect(svc.OpenInEditor).toHaveBeenCalledWith('tab-1', '/w', '/home/u/agent/WATCHDOG.yml', 0, 0)
})

test('a warning that names no file is shown as it is, with nothing to open', async () => {
  const tab = tabWith()
  const done = tab.advisor.setEnabled(true)
  await answer(tab, 'WATCHDOG.yml: advisor "sec": unknown tool "x"')
  await answer(tab, 'Advisor enabled.')
  await done
  expect(tab.toasts.map((x) => [x.level, x.text, x.action])).toEqual([['warning', 'WATCHDOG.yml: advisor "sec": unknown tool "x"', undefined]])
})

test('another command\'s output while it waits goes to that command, not to it', async () => {
  const tab = tabWith()
  const done = tab.advisor.setEnabled(true)
  await flush()
  // Another command of the tab waits behind it: /usage.
  const usage = (tab as unknown as { outputs: CommandOutputs }).outputs.text('/usage')
  await answer(tab, 'Usage: 12% of the week')
  expect(await usage).toBe('Usage: 12% of the week')
  expect(tab.advisor.busy).toBe(true)
  await answer(tab, 'Advisor enabled.')
  await done
  expect(tab.advisor.busy).toBe(false)
})

test('omp that never answers: it is let go, with an error toast', async () => {
  vi.useFakeTimers()
  const tab = tabWith()
  const done = tab.advisor.setEnabled(true)
  await vi.advanceTimersByTimeAsync(21_000)
  expect(await done).toBe(false)
  expect(tab.advisor.busy).toBe(false)
  expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['error', 'advisor.failed']])
})

test('giving the role a model writes it, then turns the advisor on again so it takes it', async () => {
  state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] }
  const tab = tabWith()
  state = { advisorEnabled: true, advisors: RUNNING }
  const done = tab.advisor.chooseModel('fake/fake-model')
  await answer(tab, 'Advisor enabled.')
  expect(await done).toBe(true)
  expect(svc.SetModelRoles).toHaveBeenCalledWith('tab-1', '', { advisor: 'fake/fake-model' })
  expect(sent()).toEqual(['/advisor on'])
  expect(tab.advisor.overview.advisors[0].status).toBe('running')
})

test('a model the config refuses: the error shows and the advisor is not touched', async () => {
  vi.mocked(svc.SetModelRoles).mockRejectedValueOnce(new Error('Unknown setting'))
  state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] }
  const tab = tabWith()
  expect(await tab.advisor.chooseModel('a/b')).toBe(false)
  expect(sent()).toEqual([])
  expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['error', 'advisor.modelFailed {"error":"Unknown setting"}']])
  expect(tab.advisor.busy).toBe(false)
})

test('the cost is what /advisor status says, read on demand; none while it is off', async () => {
  state = { advisorEnabled: true, advisors: RUNNING }
  const tab = tabWith()
  const read = tab.advisor.loadCost()
  await answer(tab, 'Advisor is enabled (fake/fake-model). Context: 2,747 / 200,000 tokens (1%). Spend: 2,660 input, 85 output, $0.0123.')
  await read
  expect(tab.advisor.cost).toBe(0.0123)
  expect(sent()).toEqual(['/advisor status'])
  state = { advisorEnabled: false, advisors: [] }
  const off = tabWith()
  await off.advisor.loadCost()
  expect(off.advisor.cost).toBeNull()
})

test('the reply waits for the advisors: the activity line says so, and goes when they have caught up', () => {
  const tab = tabWith()
  tab.handle({ type: 'advisor_catchup_start', advisors: [] })
  expect(tab.activity).toBe('advisor.reviewing')
  tab.handle({ type: 'advisor_catchup_end' })
  expect(tab.activity).toBe('')
  tab.handle({ type: 'advisor_catchup_start', advisors: ['security', 'perf'] })
  expect(tab.activity).toBe('advisor.reviewingNamed {"names":"security, perf"}')
  // Something else took the line meanwhile: it stays.
  tab.handle({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3 })
  tab.handle({ type: 'advisor_catchup_end' })
  expect(tab.activity).toContain('tab.retrying')
})

test('yielded and cost events only read the state again, once for a burst', async () => {
  vi.useFakeTimers()
  const tab = tabWith()
  const before = stateReads()
  tab.handle({ type: 'advisor_yielded' })
  tab.handle({ type: 'advisor_cost_changed' })
  tab.handle({ type: 'advisor_cost_changed' })
  expect(stateReads()).toBe(before)
  await vi.advanceTimersByTimeAsync(1000)
  expect(stateReads()).toBe(before + 1)
  expect(tab.activity).toBe('')
  expect(tab.transcript.messages).toEqual([])
})

test('a status reads as its text', () => {
  expect(statusLabel('quota_exhausted')).toBe('advisor.status.quota_exhausted')
})

test('omp takes the model a moment later: the state is read until the advisor has it, then /advisor on', async () => {
  vi.useFakeTimers()
  state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] }
  const tab = tabWith()
  let reads = 0
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => {
    if (command !== 'get_state') return {}
    reads++
    return reads < 3 ? state : { advisorEnabled: true, advisors: RUNNING }
  }) as typeof call)
  const done = tab.advisor.chooseModel('fake/fake-model')
  await vi.advanceTimersByTimeAsync(100)
  // Not yet: it waits, the advisor still without its model, nothing sent.
  expect(sent()).toEqual([])
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent()).toEqual(['/advisor on'])
  tab.handle({ type: 'command_output', text: 'Advisor enabled.' })
  await vi.advanceTimersByTimeAsync(10)
  expect(await done).toBe(true)
  expect(tab.advisor.overview.advisors[0].status).toBe('running')
  expect(reads).toBeGreaterThanOrEqual(3)
})

test('a model omp never takes: it stops waiting, turns the advisor on once and the line still says no model', async () => {
  vi.useFakeTimers()
  state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] }
  const tab = tabWith()
  const done = tab.advisor.chooseModel('fake/fake-model')
  await vi.advanceTimersByTimeAsync(20 * 300 + 100)
  expect(sent()).toEqual(['/advisor on'])
  tab.handle({ type: 'command_output', text: "Advisor setting enabled, but no model is assigned to the 'advisor' role." })
  await vi.advanceTimersByTimeAsync(10)
  expect(await done).toBe(true)
  expect(tab.advisor.overview.advisors).toEqual([{ name: 'default', status: 'no_model' }])
})

describe('who reviews now', () => {
  const on = (...reviewing: string[]) => ({ advisorEnabled: true, advisors: ['default', 'security'].map((name) => ({ name, status: 'running', model: { provider: 'fake', id: 'm' }, reviewing: reviewing.includes(name) })) })
  const event = (tab: TabState, name: string, reviewing: boolean) => tab.handle({ type: 'advisor_reviewing_changed', name, reviewing })
  /** get_state answers when told to, with what the state was as it was asked for. */
  function held() {
    const go: (() => void)[] = []
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => {
      if (command !== 'get_state') return {}
      const then = state
      await new Promise<void>((r) => go.push(r))
      return then
    }) as typeof call)
    return async () => {
      go.shift()!()
      await flush()
    }
  }

  test('two advisors at once: each starts and ends on its own', () => {
    state = on()
    const tab = tabWith()
    expect(tab.advisor.reviewing).toEqual([])
    event(tab, 'default', true)
    event(tab, 'security', true)
    event(tab, 'default', true)
    expect(tab.advisor.reviewing).toEqual(['default', 'security'])
    event(tab, 'default', false)
    expect(tab.advisor.reviewing).toEqual(['security'])
    event(tab, 'security', false)
    expect(tab.advisor.reviewing).toEqual([])
    // Nothing is said of it in the conversation, and nobody is told.
    expect([tab.transcript.messages, tab.toasts, tab.activity]).toEqual([[], [], ''])
  })

  test('the state says it as the tab opens, and puts right what the events left', async () => {
    state = on('security')
    const tab = tabWith()
    expect(tab.advisor.reviewing).toEqual(['security'])
    event(tab, 'default', true)
    // Both events came before it was asked for: it is the newer.
    state = on('security')
    await tab.refresh()
    expect(tab.advisor.reviewing).toEqual(['security'])
  })

  test('a state asked for before an event does not undo it, whether the review began or ended since', async () => {
    state = on('security')
    const tab = tabWith()
    const answerState = held()
    const read = tab.refresh()
    event(tab, 'default', true)
    event(tab, 'security', false)
    await answerState()
    await read
    expect(tab.advisor.reviewing).toEqual(['default'])
    // The next one is newer than both.
    state = on()
    const next = tab.refresh()
    await flush()
    await answerState()
    await next
    expect(tab.advisor.reviewing).toEqual([])
  })

  test('turned off in the middle of a review, it is over; on again, the state says who reviews', async () => {
    state = on()
    const tab = tabWith()
    event(tab, 'default', true)
    state = { advisorEnabled: false, advisors: [] }
    await tab.refresh()
    expect(tab.advisor.reviewing).toEqual([])
    state = on()
    await tab.refresh()
    expect(tab.advisor.reviewing).toEqual([])
  })

  test('another conversation, an omp that falls and a tab that sleeps have no review; the omp after them says its own', async () => {
    state = on()
    const tab = tabWith()
    const again = () => {
      event(tab, 'default', true)
      expect(tab.advisor.reviewing).toEqual(['default'])
    }
    again()
    // Before any state of theirs is read: get_state does not answer.
    vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'new_session' ? { cancelled: false } : command === 'get_state' ? new Promise(() => {}) : {})) as typeof call)
    await tab.newSession()
    expect(tab.advisor.reviewing).toEqual([])
    again()
    tab.onRestarting(1, 3, 'crash')
    expect(tab.advisor.reviewing).toEqual([])
    void tab.onRestarted(on('security'), false)
    expect(tab.advisor.reviewing).toEqual(['security'])
    tab.onSlept()
    expect(tab.advisor.reviewing).toEqual([])
    void tab.onWoke(on('default'), false, false)
    expect(tab.advisor.reviewing).toEqual(['default'])
    tab.onClosed('gone')
    expect(tab.advisor.reviewing).toEqual([])
  })

  test('closing the tab during a review asks nothing', () => {
    state = on()
    const tab = tabWith()
    event(tab, 'default', true)
    expect(tab.closeRisks).toEqual([])
  })

  test('the state is read where only it says how an advisor is: as a review ends, which may have failed, as one in trouble reviews again, and at a warning of theirs', async () => {
    vi.useFakeTimers()
    state = on()
    const tab = tabWith()
    let before = stateReads()
    const read = async () => {
      await vi.advanceTimersByTimeAsync(1000)
      const n = stateReads() - before
      before += n
      return n
    }
    const failed = { advisorEnabled: true, advisors: [{ name: 'default', status: 'error' }] }
    event(tab, 'default', true)
    expect(await read()).toBe(0)
    state = failed
    event(tab, 'default', false)
    expect([await read(), tab.advisor.overview.advisors[0].status]).toEqual([1, 'error'])
    state = on('default')
    event(tab, 'default', true)
    expect([await read(), tab.advisor.overview.advisors[0].status]).toEqual([1, 'running'])
    // It failed and reviews what came since: no event on the review comes.
    state = failed
    tab.handle({ type: 'notice', level: 'warning', message: 'Advisor "default" failed', source: 'advisor' })
    expect([await read(), tab.advisor.overview.advisors[0].status]).toEqual([1, 'error'])
    tab.handle({ type: 'notice', level: 'info', message: 'Something else' })
    expect(await read()).toBe(0)
  })

  test('an older omp, which says nothing of it, has nobody reviewing', async () => {
    state = { advisorEnabled: true, advisors: RUNNING }
    const tab = tabWith()
    await tab.refresh()
    expect([tab.advisor.reviewing, tab.advisor.overview.advisors]).toEqual([[], [{ name: 'default', status: 'running', model: 'fake/fake-model' }]])
  })
})

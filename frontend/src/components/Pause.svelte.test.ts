// @vitest-environment happy-dom
// omp's pause, from the button to the conversation: a fake omp that holds and goes on as omp 19.9.2 does.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

const omp = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  calls: [] as [string, any][],
  fails: '',
}))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({
  call: async (_tab: string, command: string, params?: any) => {
    if (command === 'get_state') return { ...omp.state }
    if (command.startsWith('get_')) return null
    omp.calls.push([command, params])
    if (command === omp.fails) throw new Error('no')
    return command === 'prompt' ? { agentInvoked: true } : null
  },
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))

import Chat from './Chat.svelte'
import ComposerBar from './ComposerBar.svelte'
import { TabState } from '../lib/tab.svelte'

let apps: Record<string, unknown>[] = []
let tab: TabState
const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0))
  flushSync()
}
beforeEach(() => {
  omp.calls = []
  omp.fails = ''
})
afterEach(() => {
  for (const a of apps) unmount(a)
  apps = []
  document.body.innerHTML = ''
})

const AT_WORK = { sessionId: 's', isStreaming: true, isSettled: false, paused: false }
const AT_REST = { sessionId: 's', isStreaming: false, isSettled: true, paused: false }
function show(state: Record<string, unknown>) {
  omp.state = state
  tab = new TabState('tab-1', '/w', state)
  apps = [
    mount(Chat, { target: document.body, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } }),
    mount(ComposerBar, { target: document.body, props: { tab, onPick: () => {}, onSubmit: () => {}, canSend: true } }),
  ]
  flushSync()
}
function start(state: Record<string, unknown> = AT_WORK) {
  show(state)
  say({ type: 'agent_start' })
}
function say(...frames: any[]) {
  for (const f of frames) tab.handle(f)
  flushSync()
}
/** omp tells of its pause, and its state has it. */
function paused(on: boolean) {
  omp.state = { ...omp.state, paused: on }
  say({ type: 'paused_changed', paused: on })
}
const hold = () => document.querySelector<HTMLButtonElement>('.hold')
const goOn = () => document.querySelector<HTMLButtonElement>('.go-on')
const stop = () => document.querySelector<HTMLButtonElement>('.stop')
const line = () => document.querySelector('.working')?.textContent ?? null
const moves = () => !!document.querySelector('.working .loop')
const sent = () => omp.calls.filter(([c]) => c === 'set_paused' || c === 'prompt' || c.startsWith('abort')).map(([c, p]) => (c === 'set_paused' ? `paused ${p.paused}` : c === 'prompt' ? `${p.streamingBehavior ?? 'prompt'} ${p.message}` : c))
const tool = (id: string, toolName = 'bash') => ({ type: 'tool_execution_start', toolCallId: id, toolName, args: { command: 'sleep 9' } })
const ended = (id: string, toolName = 'bash') => ({ type: 'tool_execution_end', toolCallId: id, toolName, result: { content: [] }, isError: false })
const reply = { role: 'assistant', content: [{ type: 'text', text: 'hi' }], timestamp: 1 }

describe('the button', () => {
  test('shows beside Stop while the agent works, and only then; an omp without the pause has none', () => {
    start()
    expect([!!hold(), !!stop(), !!goOn()]).toEqual([true, true, false])
    say({ type: 'session_settled' })
    expect([!!hold(), !!goOn()]).toEqual([false, false])
    for (const a of apps) unmount(a)
    start({ ...AT_WORK, paused: undefined })
    expect([!!hold(), !!goOn(), !!stop()]).toEqual([false, false, true])
  })

  test('asks omp, and changes when omp says so; then it goes on', async () => {
    start()
    hold()!.click()
    await settle()
    expect([sent(), tab.pause.on, !!goOn()]).toEqual([['paused true'], false, false])
    paused(true)
    expect([!!hold(), !!goOn(), !!stop(), tab.phase]).toEqual([false, true, true, 'pausing'])
    goOn()!.click()
    await settle()
    expect(sent()).toEqual(['paused true', 'paused false'])
    paused(false)
    expect([!!hold(), !!goOn(), tab.phase, line()]).toEqual([true, false, 'running', 'chat.working'])
  })

  test('refused, it says why, and all stays as it was', async () => {
    start()
    omp.fails = 'set_paused'
    hold()!.click()
    await settle()
    expect([tab.pause.on, tab.toasts.map((x) => x.text), !!hold()]).toEqual([false, ['pause.failed {"error":"no"}'], true])
  })

  test('a state asked for before the change, and read after it, does not undo it', async () => {
    start()
    const before = tab.refresh()
    say({ type: 'paused_changed', paused: true })
    await before
    expect(tab.pause.on).toBe(true)
  })
})

describe('what the conversation says', () => {
  test('a tool under way ends first: pausing until then, without motion', () => {
    start()
    expect(moves()).toBe(true)
    say(tool('a'), tool('b'))
    paused(true)
    expect([line(), moves(), tab.phase]).toEqual(['phase.pausing', false, 'pausing'])
    say(ended('a'))
    expect(line()).toBe('phase.pausing')
    say(ended('b'))
    expect([line(), moves(), tab.phase]).toEqual(['phase.paused', false, 'paused'])
  })

  test('and so does a reply, whether it has begun to come or not', () => {
    start()
    paused(true)
    expect(tab.phase).toBe('pausing')
    say({ type: 'message_start', messageId: 'm', message: { ...reply, content: [] } })
    expect([tab.phase, line()]).toEqual(['pausing', 'phase.pausing'])
    say({ type: 'message_end', messageId: 'm', message: { ...reply, stopReason: 'toolUse', content: [{ type: 'toolCall', id: 'c', name: 'bash', arguments: {} }] } })
    expect([tab.phase, !!document.querySelector('.tool .flying')]).toEqual(['paused', false])
  })

  test('a call that waits for subagents is as they are: one of theirs at a tool, then none', () => {
    start()
    const sub = (currentTool?: string) => ({ type: 'subagent_progress', payload: { id: 'S', agent: 'task', index: 0, parentToolCallId: 't', progress: { id: 'S', status: 'running', currentTool } } })
    say({ type: 'subagent_lifecycle', payload: { id: 'S', agent: 'task', index: 0, status: 'started', parentToolCallId: 't' } }, tool('t', 'task'), tool('w', 'wait'), sub('bash'))
    paused(true)
    expect(tab.phase).toBe('pausing')
    say(sub())
    expect(tab.phase).toBe('paused')
  })

  test('an approval asked for comes first, and the tool it lets run ends before the pause is whole', async () => {
    start()
    say(tool('a'), { type: 'extension_ui_request', id: 'u', method: 'select', title: 'Allow tool: bash', options: ['Approve', 'Deny'], approval: true, toolCallId: 'a' })
    paused(true)
    expect([tab.phase, line()]).toEqual(['needsYou', null])
    await tab.answer('u', { value: 'Approve' })
    flushSync()
    expect([tab.phase, sent()]).toEqual(['pausing', []])
    say(ended('a'))
    expect(tab.phase).toBe('paused')
  })

  test('the pause itself tells the user of nothing', () => {
    start()
    const told = vi.fn()
    tab.onAttention = told
    say(tool('a'))
    paused(true)
    say(ended('a'))
    paused(false)
    expect(told).not.toHaveBeenCalled()
  })
})

describe('messages and Stop', () => {
  test('a message sent meanwhile waits in the queue, and the pause stays', async () => {
    start()
    paused(true)
    await tab.send('later')
    await tab.send('after', 'followUp')
    expect([sent(), tab.pause.on]).toEqual([['steer later', 'followUp after'], true])
  })

  test('the turn over, Continue stays; the next message ends the pause first', async () => {
    start()
    paused(true)
    omp.state = { ...AT_REST, paused: true }
    say({ type: 'agent_end', messages: [], isTerminal: true }, { type: 'session_settled' })
    await settle()
    expect([!!goOn(), !!stop(), tab.phase, line()]).toEqual([true, false, 'paused', null])
    await tab.send('next')
    expect(sent()).toEqual(['paused false', 'prompt next'])
  })

  test('so does one sent as the agent waits for subagents held with it', async () => {
    start()
    paused(true)
    omp.state = { ...omp.state, isStreaming: false }
    say({ type: 'agent_end', messages: [], isTerminal: false, awaitingAsyncWork: true })
    await settle()
    expect([!!goOn(), line()]).toEqual([true, 'phase.paused'])
    await tab.send('next')
    expect(sent()).toEqual(['paused false', 'steer next'])
  })

  test('when omp does not end the pause, the message is not sent', async () => {
    show({ ...AT_REST, paused: true })
    omp.fails = 'set_paused'
    expect([await tab.send('next'), sent(), tab.pause.on]).toEqual([false, ['paused false'], true])
  })

  test('Stop ends the turn, then the pause; failed, it leaves the pause', async () => {
    start()
    paused(true)
    omp.fails = 'abort_and_restore_queue'
    stop()!.click()
    await settle()
    expect(sent()).toEqual(['abort_and_restore_queue'])
    omp.fails = ''
    omp.calls = []
    stop()!.click()
    await settle()
    expect(sent()).toEqual(['abort_and_restore_queue', 'paused false'])
    paused(false)
    omp.calls = []
    stop()!.click()
    await settle()
    expect(sent()).toEqual(['abort_and_restore_queue'])
  })
})

test('omp ending takes the pause with it, and the next one says how it is; so does a conversation opened', async () => {
  start()
  paused(true)
  tab.onRestarting(1, 3, 'gone')
  expect([tab.pause.offered, tab.phase]).toEqual([false, 'running'])
  omp.state = AT_REST
  await tab.onRestarted(AT_REST, false)
  await settle()
  expect([tab.pause.on, tab.pause.offered, tab.phase]).toEqual([false, true, 'idle'])
  for (const a of apps) unmount(a)
  show({ ...AT_REST, paused: true })
  expect([!!goOn(), tab.phase]).toEqual([true, 'paused'])
})

test('omp does not start again by itself in a pause, which would end it', () => {
  show({ ...AT_REST, paused: true })
  tab.reloadWanted = { kind: 'credentials' }
  expect(tab.reloadDue).toBe(false)
  paused(false)
  expect(tab.reloadDue).toBe(true)
})

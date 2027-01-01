import { describe, expect, it } from 'vitest'
import { frames } from './__fixtures__/recordings'
import { dispatched, ended, frames as says, lifecycle, progress, recorded } from './__fixtures__/tan'
import { AttentionTracker, defaultNotifySettings, route, toldAfter, type AttentionEvent, type Told } from './attention'

/** The events a recording gives, in order. */
function events(name: string): AttentionEvent[] {
  const tr = new AttentionTracker()
  return frames(name).flatMap((f) => tr.frame(f) ?? [])
}

describe('AttentionTracker', () => {
  it('gives one done per reply, not one per frame that ends it', () => {
    // agent_end, then prompt_result and session_settled for the same turn
    expect(events('bash')).toEqual([{ kind: 'done', detail: '' }])
    expect(events('branches').filter((e) => e.kind === 'done')).toHaveLength(
      frames('branches').filter((f) => f.type === 'agent_start').length,
    )
  })

  it('waits on an approval with the tool, then gives the reply', () => {
    expect(events('approval')).toEqual([
      { kind: 'waiting', detail: 'bash', approval: true },
      { kind: 'done', detail: '' },
    ])
  })

  it('waits on a question asked through a form', () => {
    expect(events('ask')[0]).toEqual({ kind: 'waiting', detail: '' })
  })

  it('stays quiet while the agent waits for its subagents', () => {
    // agent_end awaitingAsyncWork and an unsettled prompt_result come first; the run their results wake ends it
    expect(events('subagents')).toEqual([{ kind: 'done', detail: '' }])
    expect(events('subagents-abort')).toEqual([{ kind: 'done', detail: '' }])
  })

  it('stays quiet for a reply you stopped', () => {
    expect(events('queue-abort')).toEqual([])
  })

  it('waits through the turns omp continues a goal with, and says how the goal ended', () => {
    // Paused mid-turn (that turn ends the reply), resumed until complete; the next one runs out of budget.
    expect(events('goal').map((e) => e.goal ?? e.kind)).toEqual(['done', 'complete', 'budget-limited'])
  })

  it('ends a goal turn omp does not continue when the session settles', () => {
    // An omp without the overlay leaves the goal active after each turn.
    const tr = new AttentionTracker()
    const goal = { id: 'g1', objective: 'Ship it', status: 'active', tokensUsed: 10 }
    const seen = [
      { type: 'goal_updated', goal, state: { enabled: true, mode: 'active', goal } },
      { type: 'agent_start' },
      { type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason: 'stop' }] },
      { type: 'session_settled' },
      { type: 'session_settled' },
    ].map((f) => tr.frame(f))
    expect(seen).toEqual([null, null, null, { kind: 'done', detail: '' }, null])
  })

  it('waits through the turns of a loop, and tells its end once, when the session settles', () => {
    const tr = new AttentionTracker()
    const end = (stopReason = 'stop') => ({ type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason }] })
    const see = (...frames: object[]) => frames.map((f) => tr.frame(f)?.kind ?? null).filter(Boolean)
    const running = { type: 'loop_updated', loop: { state: 'running' } }
    expect(see({ type: 'agent_start' }, running, end(), running, { type: 'agent_start' }, end())).toEqual([])
    expect(see({ type: 'loop_updated', loop: null }, { type: 'session_settled' }, { type: 'session_settled' })).toEqual(['done'])
    // Off, a reply ends as any other; a loop only waiting for its message repeats nothing yet.
    expect(see({ type: 'loop_updated', loop: { state: 'waiting' } }, { type: 'agent_start' }, end())).toEqual(['done'])
    // A turn that failed stops the loop: that is told at once.
    expect(see(running, { type: 'agent_start' }, end('error'))).toEqual(['error'])
  })

  it('reports a failed reply once, with the provider message', () => {
    const tr = new AttentionTracker()
    tr.frame({ type: 'agent_start' })
    const end = { type: 'agent_end', yielded: true, isTerminal: true, messages: [{ role: 'user' }, { role: 'assistant', stopReason: 'error', errorMessage: '429 rate limited' }] }
    expect(tr.frame(end)).toEqual({ kind: 'error', detail: '429 rate limited' })
    expect(tr.frame({ type: 'prompt_result', status: 'error', error: { message: '429 rate limited' } })).toBeNull()
  })

  it('reports a prompt that failed before reaching the agent', () => {
    const tr = new AttentionTracker()
    for (const f of frames('bash')) tr.frame(f)
    tr.sent()
    expect(tr.frame({ type: 'prompt_result', agentInvoked: true, status: 'error', error: { message: 'No API key' } })).toEqual({ kind: 'error', detail: 'No API key' })
  })

  it('ignores ends of internal turns and extension notices', () => {
    const tr = new AttentionTracker()
    expect(tr.frame({ type: 'agent_end', yielded: false, isTerminal: false })).toBeNull()
    expect(tr.frame({ type: 'extension_ui_request', method: 'notify', id: 'n1', message: 'hi' })).toBeNull()
    expect(tr.frame({ type: 'extension_ui_request', method: 'setStatus', id: 's1' })).toBeNull()
  })

  it('asks once per request, even when the frame comes again', () => {
    const tr = new AttentionTracker()
    const req = { type: 'extension_ui_request', method: 'confirm', id: 'c1', title: 'Delete the branch?\nThis cannot be undone' }
    expect(tr.frame(req)).toEqual({ kind: 'waiting', detail: 'Delete the branch?' })
    expect(tr.frame(req)).toBeNull()
  })

  it('reports omp stopping for good once, until it runs again', () => {
    const tr = new AttentionTracker()
    expect(tr.stopped('exit status 1')).toEqual({ kind: 'error', detail: 'exit status 1', stopped: true })
    expect(tr.stopped('exit status 1')).toBeNull()
    tr.reopened()
    expect(tr.stopped('killed')).toEqual({ kind: 'error', detail: 'killed', stopped: true })
  })
})

describe('what the agent tells', () => {
  const told = (id: string, message: string, isError = false) => [
    { type: 'tool_execution_start', toolCallId: id, toolName: 'pipa_notify', args: { message } },
    { type: 'tool_execution_end', toolCallId: id, toolName: 'pipa_notify', result: { content: [] }, isError },
  ]
  const end = (more: object = {}) => ({ type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason: 'stop' }], ...more })
  const start = { type: 'agent_start' }
  const settled = { type: 'session_settled' }
  const goal = (status: string) => {
    const g = { id: 'g1', objective: 'Ship it', status }
    return { type: 'goal_updated', goal: g, state: { enabled: status === 'active', goal: g } }
  }
  const loop = (state: string | null) => ({ type: 'loop_updated', loop: state && { state } })
  /** After each frame that gave an event: what is told, and if its work ended. */
  function follow(frames: object[]) {
    const tr = new AttentionTracker()
    let now: Told | null = null
    return frames.flatMap((f) => {
      const e = tr.frame(f)
      if (!e) return []
      now = toldAfter(now, e)
      return [`${e.kind}: ${now ? now.text + (now.ended ? ' (ended)' : '') : '-'}`]
    })
  }

  it('is an event once the call went well, and none when it was refused', () => {
    expect(follow([start, ...told('c1', ' Deploy failed ')])).toEqual(['message: Deploy failed'])
    expect(follow([start, ...told('c1', 'Deploy failed', true)])).toEqual([])
  })

  it('stays through the end of its reply, and not through that of the next', () => {
    expect(follow([start, ...told('c1', 'A'), end(), settled, start, end()])).toEqual(['message: A', 'done: A (ended)', 'done: -'])
  })

  it('stays through the turns a goal, a loop and subagents go on with', () => {
    expect(follow([goal('active'), start, ...told('c1', 'A'), end(), start, end(), start, goal('complete'), end()])).toEqual(['message: A', 'done: A (ended)'])
    expect(follow([start, loop('running'), ...told('c1', 'A'), end(), start, end(), loop(null), settled])).toEqual(['message: A', 'done: A (ended)'])
    expect(follow([start, ...told('c1', 'A'), end({ awaitingAsyncWork: true }), { type: 'prompt_result', status: 'completed', sessionSettled: false }, start, end()])).toEqual(['message: A', 'done: A (ended)'])
  })

  it('gives way to an error, a wait and a later message', () => {
    expect(follow([start, ...told('c1', 'A'), end({ messages: [{ role: 'assistant', stopReason: 'error', errorMessage: '429' }] })])).toEqual(['message: A', 'error: -'])
    const ask = { type: 'extension_ui_request', method: 'select', id: 'r1', title: 'Allow tool: bash', approval: {} }
    expect(follow([start, ...told('c1', 'A'), ask, end()])).toEqual(['message: A', 'waiting: -', 'done: -'])
    expect(follow([start, ...told('c1', 'A'), ...told('c2', 'B'), end()])).toEqual(['message: A', 'message: B', 'done: B (ended)'])
  })
})

describe('the end of a /tan', () => {
  const start = { type: 'agent_start' }
  const end = { type: 'agent_end', yielded: true, messages: [{ role: 'assistant', stopReason: 'stop' }] }
  const settled = { type: 'session_settled' }
  const told = (...list: object[]) => {
    const tr = new AttentionTracker()
    return { tr, events: list.flatMap((f) => tr.frame(f) ?? []) }
  }
  const over = (tan: 'done' | 'failed', detail: string) => ({ kind: 'message', tan, detail })

  it('is told once, with what was asked, and is not that of the conversation', () => {
    expect(told(...says(dispatched('A', 'look')), lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'completed'), ...says(ended('A', 'look', 'Fine.')), ...says(recorded('A', 'look'))).events).toEqual([over('done', 'look')])
  })

  it('comes at once during a reply, whose own end is told as ever', () => {
    // omp keeps its messages until the reply ends.
    expect(told(start, lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'completed'), end, ...says(dispatched('A', 'look')), ...says(ended('A', 'look', 'Fine.')), settled).events).toEqual([over('done', 'look'), { kind: 'done', detail: '' }])
  })

  it('says what failed, its start too, and nothing of one the user cancelled', () => {
    expect(told(lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'failed'), ...says(ended('A', 'look', '(no output)'))).events).toEqual([over('failed', 'look')])
    expect(told(...says(dispatched('A', 'look')), ...says(ended('A', 'look', 'no model', 5000, { failed: true }))).events).toEqual([over('failed', 'look')])
    expect(told(lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'aborted'), ...says(ended('A', 'look', '(no output)'))).events).toEqual([])
  })

  it('is not that of one a message woke, and is told again under a name another conversation had', () => {
    const { tr } = told(lifecycle('A', 'started'), progress('A', 'look'), lifecycle('A', 'completed'))
    expect([lifecycle('A', 'started'), progress('A', ''), lifecycle('A', 'completed')].flatMap((f) => tr.frame(f) ?? [])).toEqual([])
    // Reopened, nothing is known of it.
    expect(told(lifecycle('A', 'started'), progress('A', ''), lifecycle('A', 'completed')).events).toEqual([])
    tr.left()
    expect([lifecycle('A', 'started'), progress('A', 'other'), lifecycle('A', 'completed')].flatMap((f) => tr.frame(f) ?? [])).toEqual([over('done', 'other')])
  })

  it('does not end a scheduled run that goes on meanwhile, nor make it speak', () => {
    const text = '## Scheduled Run\n\npipa sends this. Use `pipa_notify`.\n\n### Request\n\ncheck'
    const tr = new AttentionTracker()
    for (const f of [...says(dispatched('A', 'look')), lifecycle('A', 'started')]) tr.frame(f)
    tr.sentScheduled()
    const seen = [start, { type: 'message_start', message: { role: 'user', content: text } }, lifecycle('A', 'completed'), ...says(ended('A', 'look', 'Fine.')), ...says(recorded('A', 'look'))].flatMap((f) => tr.frame(f) ?? [])
    expect(seen).toEqual([over('done', 'look')])
    expect(tr.takeScheduledEnd()).toBeNull()
    expect(tr.frame(end)).toBeNull()
    expect(tr.takeScheduledEnd()).toBe('done')
  })

  it('stays beside what the agent told, through whatever comes after', () => {
    const tan = (detail: string): AttentionEvent => ({ kind: 'message', tan: 'done', detail })
    const after = (...events: AttentionEvent[]) => events.reduce<Told | null>(toldAfter, null)
    expect(after(tan('A'), { kind: 'done', detail: '' }, tan('B'), { kind: 'error', detail: 'x' })).toEqual({ text: '', ended: true, tans: ['A', 'B'] })
    expect(after({ kind: 'message', detail: 'hey' }, tan('A'), { kind: 'done', detail: '' })).toEqual({ text: 'hey', ended: true, tans: ['A'] })
    expect(after(tan('A'), { kind: 'message', detail: 'hey' })).toEqual({ text: 'hey', ended: false, tans: ['A'] })
  })
})

describe('route', () => {
  it('sends the end of a /tan as that of a reply', () => {
    const s = { ...defaultNotifySettings, message: false }
    expect(route({ kind: 'message', tan: 'done', detail: 'A' }, false, true, s).system).toBe(true)
    expect(route({ kind: 'message', tan: 'done', detail: 'A' }, false, true, { ...s, done: false }).system).toBe(false)
    expect(route({ kind: 'message', tan: 'failed', detail: 'A' }, false, true, { ...s, done: false })).toEqual({ mark: true, system: true, taskbar: false })
  })

  it('sends what the agent tells as the end of a reply, without the taskbar', () => {
    const e: AttentionEvent = { kind: 'message', detail: 'A' }
    const s = defaultNotifySettings
    expect(route(e, true, true, s)).toEqual({ mark: false, system: false, taskbar: false })
    expect(route(e, true, false, s)).toEqual({ mark: true, system: false, taskbar: false })
    expect(route(e, false, true, s)).toEqual({ mark: true, system: true, taskbar: false })
    expect(route(e, false, true, { ...s, message: false })).toEqual({ mark: true, system: false, taskbar: false })
    expect(route(e, false, true, { ...s, enabled: false })).toEqual({ mark: true, system: false, taskbar: false })
  })

  const done: AttentionEvent = { kind: 'done', detail: '' }
  const waiting: AttentionEvent = { kind: 'waiting', detail: 'bash', approval: true }
  const s = defaultNotifySettings

  it('shows nothing for the tab you are looking at', () => {
    expect(route(done, true, true, s)).toEqual({ mark: false, system: false, taskbar: false })
    expect(route(waiting, true, true, s)).toEqual({ mark: false, system: false, taskbar: false })
  })

  it('only marks another tab while the window has focus', () => {
    expect(route(waiting, true, false, s)).toEqual({ mark: true, system: false, taskbar: false })
  })

  it('notifies in the background, and asks the taskbar only for a wait', () => {
    expect(route(done, false, true, s)).toEqual({ mark: true, system: true, taskbar: false })
    expect(route(waiting, false, false, s)).toEqual({ mark: true, system: true, taskbar: true })
  })

  it('follows the settings, but keeps the mark', () => {
    expect(route(done, false, true, { ...s, done: false })).toEqual({ mark: true, system: false, taskbar: false })
    expect(route(waiting, false, true, { ...s, enabled: false })).toEqual({ mark: true, system: false, taskbar: false })
  })
})

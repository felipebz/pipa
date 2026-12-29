import { describe, expect, it } from 'vitest'
import { frames } from './__fixtures__/recordings'
import { AttentionTracker, defaultNotifySettings, route, type AttentionEvent } from './attention'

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

describe('route', () => {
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

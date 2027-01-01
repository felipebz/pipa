// When a tab needs you: the agent handed the turn back, waits for an answer,
// failed, or tells you something as it works. The tracker turns a tab's frames into those events, at most one
// per event; route decides where each one shows, given the window's focus.

import { NOTIFY } from './notices'
import { scheduledOf } from './transcript'
import { TAN, tanOf } from './tan'

export type AttentionKind = 'done' | 'waiting' | 'error' | 'message'

export interface AttentionEvent {
  kind: AttentionKind
  /** done: empty. waiting: the tool to approve (approval) or the question's title. error: the message. message: what the agent says. */
  detail: string
  /** waiting: an approval rather than a question */
  approval?: boolean
  /** error: omp stopped for good */
  stopped?: boolean
  /** error: a scheduled message is paused for it, or was not sent */
  schedule?: 'held' | 'failures' | 'unsent'
  /** done: the turn ended a goal, completed or out of budget */
  goal?: 'complete' | 'budget-limited'
  /** message: a /tan ended, and detail is what was asked of it; the conversation goes on as it was */
  tan?: 'done' | 'failed'
}

export interface NotifySettings {
  enabled: boolean
  done: boolean
  waiting: boolean
  error: boolean
  message: boolean
}

export const defaultNotifySettings: NotifySettings = { enabled: true, done: true, waiting: true, error: true, message: true }

/** extension UI methods that wait for an answer; the others (notify, setStatus…) just inform. */
const asking: Record<string, true> = { select: true, confirm: true, input: true, editor: true, form: true }

/** How the turn of a scheduled message ended; stopped: by the user, which counts for nothing. */
export type ScheduledEnd = 'done' | 'failed' | 'stopped'

export class AttentionTracker {
  /** the current turn already gave its event, or ended without one (aborted) */
  private turnDone = false
  private readonly asked = new Set<string>()
  private closed = false
  /** the session's goal as omp last reported it */
  private goal: { id: string; status: string; enabled: boolean } | null = null
  /** the goal just completed or ran out of budget: the next end says so */
  private goalNews: AttentionEvent['goal']
  /** omp's loop runs: it sends its prompt again after each turn */
  private looping = false
  /** a turn ended with a goal active or the loop running: omp goes on by itself, and the session settling is the end */
  private goesOn = false
  /** what each call under way of the agent's tool to notify says */
  private readonly telling = new Map<string, string>()
  /** the turn answers a scheduled message, and nothing of the user's since */
  private scheduled = false
  /** and its end says nothing: the agent was told to notify what is worth it, and did not */
  private quiet = false
  private outcome: ScheduledEnd | null = null
  /** each /tan seen, by its agent's id: what was asked of it, and whether its end was told */
  private readonly tans = new Map<string, { work: string; over: boolean }>()

  /** The user sent a prompt: what ends it is a new event. */
  sent() {
    this.turnDone = false
  }

  /** pipa sends a scheduled message: it may fail before it is in the conversation. */
  sentScheduled() {
    this.sent()
    this.scheduled = true
    this.quiet = false
  }

  /** omp runs again in the tab (restart, reopen): a later stop is a new event. */
  reopened() {
    this.closed = false
    this.looping = false
    this.telling.clear()
    // What ran was cut short.
    this.endScheduled('failed')
  }

  /** Another conversation took the place of this one: its agents may have the same names. */
  left() {
    this.tans.clear()
  }

  /** How a scheduled message ended, once. */
  takeScheduledEnd(): ScheduledEnd | null {
    const end = this.outcome
    this.outcome = null
    return end
  }

  private endScheduled(how: ScheduledEnd) {
    if (this.scheduled) this.outcome = how
    this.scheduled = this.quiet = false
  }

  /** The turn's event, but for the end of a scheduled one that is to be quiet. */
  private ended(e: AttentionEvent): AttentionEvent | null {
    const quiet = this.quiet && e.kind === 'done'
    this.endScheduled(e.kind === 'error' ? 'failed' : 'done')
    return quiet ? null : e
  }

  private tan(id: string, work = ''): { work: string; over: boolean } {
    const tan = this.tans.get(id) ?? { work: '', over: false }
    tan.work ||= work
    this.tans.set(id, tan)
    return tan
  }

  /** The end of a /tan, once: of no turn, so that it changes nothing of the one under way. */
  private tanEnded(id: string, how: 'done' | 'failed' | 'stopped', work?: string): AttentionEvent | null {
    const tan = this.tan(id, work)
    if (tan.over) return null
    tan.over = true
    // One that a message woke after it ended has nothing asked of it: it answers the agent.
    return how === 'stopped' || !tan.work ? null : { kind: 'message', detail: tan.work, tan: how }
  }

  frame(f: any): AttentionEvent | null {
    switch (f.type) {
      case 'subagent_progress':
        if (f.payload?.agent === TAN && f.payload.progress?.id) this.tan(f.payload.progress.id, f.payload.assignment)
        return null
      case 'subagent_lifecycle': {
        const { id, agent, status } = f.payload ?? {}
        if (agent !== TAN || status === 'started') return null
        return this.tanEnded(id, status === 'completed' ? 'done' : status === 'failed' ? 'failed' : 'stopped')
      }
      case 'message_start': {
        const tan = tanOf(f.message)
        // Its agent told of its end before, but for one that failed to start.
        if (tan?.end) return this.tanEnded(tan.id, tan.end.failed ? 'failed' : 'done', tan.work)
        if (tan) this.tan(tan.id, tan.work)
        // A message of the user's in the middle, or a request of theirs from /btw, makes the turn one of theirs.
        if (f.message?.role === 'user' ? f.message.attribution !== 'agent' : f.message?.role === 'custom' && f.message.attribution === 'user') {
          const s = scheduledOf(f.message)
          this.scheduled = !!s
          this.quiet = !!s?.notifies
        }
        return null
      }
      case 'agent_start':
        this.turnDone = false
        this.goesOn = false
        return null
      case 'goal_updated': {
        const g = f.state?.goal ?? f.goal
        if ((g?.status === 'complete' || g?.status === 'budget-limited') && this.goal && this.goal.id === g.id && this.goal.status !== g.status) this.goalNews = g.status
        this.goal = g ? { id: g.id, status: g.status, enabled: f.state ? !!f.state.enabled : g.status === 'active' } : null
        return null
      }
      case 'tool_execution_start':
        if (f.toolName === NOTIFY && typeof f.args?.message === 'string') this.telling.set(f.toolCallId, f.args.message.trim())
        return null
      case 'tool_execution_end': {
        const message = this.telling.get(f.toolCallId)
        this.telling.delete(f.toolCallId)
        // Refused, by pipa or by the user's config, it shows nowhere.
        if (!message || f.isError) return null
        this.quiet = false
        return { kind: 'message', detail: message }
      }
      case 'loop_updated':
        this.looping = f.loop?.state === 'running'
        return null
      case 'session_settled':
        if (!this.goesOn || this.turnDone) return null
        this.goesOn = false
        this.turnDone = true
        return this.ended({ kind: 'done', detail: '' })
      case 'agent_end': {
        // Older runtimes omit yielded: their terminal ends are yields.
        const yielded = f.yielded ?? f.isTerminal !== false
        // Waiting on subagents or background jobs: their results wake the agent again.
        if (!yielded || f.awaitingAsyncWork || this.turnDone) return null
        const last = [...(f.messages ?? [])].reverse().find((m: any) => m?.role === 'assistant')
        const stopped = last?.stopReason === 'aborted' || last?.stopReason === 'error'
        // An active goal, or a loop, goes on with a turn of its own: the session settling ends it.
        if (!stopped && (this.looping || (this.goal?.enabled && this.goal.status === 'active'))) {
          this.goesOn = true
          return null
        }
        this.turnDone = true
        if (last?.stopReason === 'aborted') return this.aborted()
        if (last?.stopReason === 'error') return this.ended({ kind: 'error', detail: last.errorMessage ?? '' })
        const goal = this.goalNews
        this.goalNews = undefined
        return this.ended(goal ? { kind: 'done', detail: '', goal } : { kind: 'done', detail: '' })
      }
      case 'prompt_result':
        if (f.status === 'aborted') {
          this.turnDone = true
          return this.aborted()
        }
        // Not settled: the agent resumes on its own, and that run's end is the event.
        if (this.turnDone || (f.status === 'completed' && f.sessionSettled === false)) return null
        this.turnDone = true
        if (f.status === 'error') return this.ended({ kind: 'error', detail: f.error?.message ?? '' })
        return this.ended({ kind: 'done', detail: '' })
      case 'extension_ui_request': {
        if (!asking[f.method] || !f.id || this.asked.has(f.id)) return null
        this.asked.add(f.id)
        const first = String(f.title ?? '').split('\n')[0].trim()
        if (f.approval) return { kind: 'waiting', detail: first.replace(/^Allow tool:\s*/i, ''), approval: true }
        return { kind: 'waiting', detail: first }
      }
    }
    return null
  }

  private aborted(): null {
    this.endScheduled('stopped')
    return null
  }

  /** omp stopped for good (restarts exhausted). */
  stopped(reason: string): AttentionEvent | null {
    this.endScheduled('failed')
    if (this.closed) return null
    this.closed = true
    return { kind: 'error', detail: reason, stopped: true }
  }
}

/** What the agent told you that you have not looked at yet. */
export interface Told {
  /** "" when only a /tan ended */
  text: string
  /** the work it was told in ended: the next end is of something else */
  ended: boolean
  /** the /tan that ended since, each in a line: they stay whatever the conversation does */
  tans?: string[]
}

/**
 * What the agent told, after an event. It stays through the end of the work it
 * was told in, which the turns of a goal, of a loop and those that subagents
 * wake are part of; a wait, an error or the end of other work takes its place.
 */
export function toldAfter(told: Told | null, e: AttentionEvent): Told | null {
  if (e.tan) return { text: told?.text ?? '', ended: told?.ended ?? true, tans: [...(told?.tans ?? []), e.detail] }
  const tans = told?.tans && { tans: told.tans }
  if (e.kind === 'message') return { text: e.detail, ended: false, ...tans }
  if (e.kind === 'done' && told && !told.ended) return { ...told, ended: true }
  return tans ? { text: '', ended: true, ...tans } : null
}

export interface Route {
  /** marked in the sidebar and counted in the window title until you look at the tab */
  mark: boolean
  /** a notification from the system */
  system: boolean
  /** the taskbar entry asks for attention */
  taskbar: boolean
}

/**
 * Where an event shows. Looking at the tab (window focused, tab active):
 * nowhere. Focused on another tab: the sidebar mark only. Window in the
 * background: the mark, a system notification, and for a wait the taskbar,
 * as the settings allow.
 */
export function route(e: AttentionEvent, focused: boolean, active: boolean, s: NotifySettings): Route {
  if (focused && active) return { mark: false, system: false, taskbar: false }
  if (focused) return { mark: true, system: false, taskbar: false }
  // The end of a /tan is that of a reply, though not of the conversation's.
  const on = s.enabled && s[e.tan === 'failed' ? 'error' : e.tan ? 'done' : e.kind]
  return { mark: true, system: on, taskbar: on && e.kind === 'waiting' }
}

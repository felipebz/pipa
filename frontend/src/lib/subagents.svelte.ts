import type { call as bridgeCall } from './bridge'
import { errorText } from './bridge'
import { now } from './clock.svelte'
import { duration } from './format'
import { has, t } from './i18n.svelte'
import { addNote, applyEvent, fromHistory, newTranscript } from './transcript'
import { subagentsFromHistory } from './subagents'
import type { Subagent } from './tab.svelte'

/** What the subagents read from their tab. */
export type SubagentsDeps = {
  id: string
  call: typeof bridgeCall
  toast: (level: string, text: string) => void
  /** the main agent loop runs: it waits for its subagents and stops them itself */
  looping: () => boolean
  /** the conversation's session file, where a reopened conversation's subagents are */
  sessionFile: () => string
  /** a saved subagent's messages, read from the session folder */
  transcriptOf: (sessionFile: string, id: string) => Promise<unknown>
  /** their omp runs on another machine: their events do not come, only how they are doing */
  remote: boolean
}

export const isRunning = (s: Subagent) => s.status === 'started' || s.status === 'running'

/** A subagent's status in words; one pipa does not know, as omp says it. */
export function statusLabel(status: string): string {
  const key = `subagents.${status === 'started' ? 'running' : status}`
  return has(key) ? t(key) : status
}

/** How long a subagent has run, or ran; "" when a saved conversation does not say. */
export function elapsed(s: Subagent): string {
  const ms = s.progress?.durationMs
  // omp says the duration only when something happens: a running one counts on from there.
  if (ms != null) return duration(isRunning(s) && s.progressAt ? ms + now() - s.progressAt : ms)
  if (s.fromHistory) return ''
  return duration((s.endedAt ?? now()) - s.startedAt)
}

/** An instruction for one subagent: what is typed and not sent, and how its last send went. */
export interface Steer {
  text: string
  /** on its way to the subagent */
  busy: boolean
  /** why omp refused the last one, '' when it did not */
  error: string
}

/** The subagents a tab's agent started, live or rebuilt from a saved conversation. */
export class Subagents {
  /** by id; each transcript is changed in place by its events */
  byId = $state<Record<string, Subagent>>({})
  /** the subagent the Subagents panel shows */
  selected = $state<string | null>(null)
  /** the instruction being written to each subagent, by id: each has its own, kept with the tab */
  steers = $state<Record<string, Steer>>({})
  /** the reads of a transcript asked for: one that answers after a later one is dropped */
  private reads = 0

  constructor(private readonly d: SubagentsDeps) {}

  /** Newest first. */
  get list(): Subagent[] {
    return Object.values(this.byId).sort((a, b) => b.startedAt - a.startedAt || a.index - b.index)
  }

  get running(): number {
    return Object.values(this.byId).filter(isRunning).length
  }

  has(id: string): boolean {
    return !!this.byId[id]
  }

  /** The ones running and those that ended since the first of them started, in the order they started. */
  get batch(): Subagent[] {
    const all = Object.values(this.byId)
    const since = Math.min(...all.filter(isRunning).map((s) => s.startedAt))
    return all.filter((s) => isRunning(s) || (s.endedAt ?? 0) >= since).sort((a, b) => a.startedAt - b.startedAt || a.index - b.index)
  }

  /** Subagents run with nobody to stop them: after an abort, or while the agent waits for them. */
  get canCancel(): boolean {
    return this.running > 0 && !this.d.looping()
  }

  /** Forgets them all: a reload, a restart or a new session. */
  clear() {
    this.byId = {}
    this.steers = {}
  }

  /** The omp that ran them is gone, and the next one has them in the conversation only. */
  past() {
    for (const s of Object.values(this.byId)) s.fromHistory = true
  }

  private steer(id: string): Steer {
    this.steers[id] ??= { text: '', busy: false, error: '' }
    return this.steers[id]
  }

  /** What is typed for a subagent. */
  typeSteer(id: string, text: string) {
    this.steer(id).text = text
  }

  /** Drops what was typed for a subagent. */
  dropSteer(id: string) {
    delete this.steers[id]
  }

  /** Sends a subagent what is typed for it; refused, the text stays, with omp's reason. */
  async sendSteer(id: string) {
    const s = this.byId[id]
    const steer = this.steer(id)
    const text = steer.text.trim()
    if (!s || !isRunning(s) || !text || steer.busy) return
    steer.busy = true
    steer.error = ''
    try {
      await this.d.call(this.d.id, 'steer_subagent', { subagentId: id, message: text })
      addNote(s.transcript, 'info', t('subagents.steerSent', { text }))
      steer.text = ''
    } catch (e) {
      steer.error = errorText(e)
    } finally {
      steer.busy = false
    }
  }

  /** What a dead omp leaves behind: the ones still running were aborted. */
  abortRunning() {
    for (const s of Object.values(this.byId)) {
      if (isRunning(s)) {
        s.status = 'aborted'
        s.endedAt = Date.now()
      }
    }
  }

  /**
   * Reads the ones omp knows (get_subagents), then those the history `msgs`
   * names that it does not: a reopened conversation's, without live events.
   */
  async load(msgs: unknown[]) {
    const list = (await this.d.call(this.d.id, 'get_subagents')) as any
    for (const s of list?.subagents ?? list ?? []) this.upsert(s)
    for (const h of subagentsFromHistory(msgs)) {
      if (this.byId[h.id]) continue
      const { durationMs, cost, model, thinking, startedAt, ...rest } = h
      this.byId[h.id] = {
        ...rest,
        fromHistory: true,
        transcript: newTranscript(),
        startedAt,
        endedAt: durationMs != null ? startedAt + durationMs : undefined,
        // The fields the live progress has for them.
        progress: { durationMs, cost, resolvedModel: model, resolvedThinkingLevel: thinking },
      }
    }
  }

  upsert(p: any) {
    const prev = this.byId[p.id]
    // Woken by a message after it ended: it runs anew from now.
    if (prev && !isRunning(prev) && (p.status === 'started' || p.status === 'running')) {
      prev.startedAt = Date.now()
      prev.endedAt = undefined
      // The duration at hand is the last run's: the time it was idle is not added to it.
      prev.progressAt = undefined
    }
    const s: Subagent = prev ?? {
      id: p.id,
      agent: p.agent,
      index: p.index ?? 0,
      status: p.status ?? 'started',
      transcript: newTranscript(),
      startedAt: Date.now(),
    }
    s.agent = p.agent ?? s.agent
    s.index = p.index ?? s.index
    if (p.status) s.status = p.status
    s.description = p.description ?? s.description
    s.task = p.task ?? s.task
    s.assignment = p.assignment ?? s.assignment
    s.parentToolCallId = p.parentToolCallId ?? s.parentToolCallId
    s.sessionFile = p.sessionFile ?? s.sessionFile
    s.detached = p.detached ?? s.detached
    if (p.progress) {
      s.progress = p.progress
      s.progressAt = Date.now()
    }
    if (s.status !== 'started' && s.status !== 'running' && !s.endedAt) s.endedAt = Date.now()
    this.byId[p.id] = s
  }

  /** subagent_lifecycle: a subagent started or ended. */
  lifecycle(p: any) {
    this.upsert(p)
    // Nothing told the open transcript what it did since it was read.
    if (this.d.remote && this.selected === p.id && !isRunning(this.byId[p.id])) void this.loadTranscript(p.id)
  }

  /** subagent_progress: what a subagent is at; it runs until its lifecycle says otherwise. */
  progress(p: any) {
    const id = p?.progress?.id
    if (id) this.upsert({ ...p, id, status: this.byId[id]?.status ?? 'running' })
  }

  /** subagent_event: one of a subagent's own events, applied to its transcript. */
  event(p: any): Subagent {
    if (!this.byId[p.id]) this.upsert({ id: p.id, agent: '', status: 'running' })
    const s = this.byId[p.id]
    applyEvent(s.transcript, p.event, true)
    return s
  }

  /**
   * Loads a subagent's transcript from disk when no live events were seen:
   * through omp for the subagents it ran, from the session folder for the
   * ones of a reopened conversation. One on another machine is read anew each
   * time it is asked for, all through omp: its session folder is there.
   */
  async loadTranscript(id: string) {
    const s = this.byId[id]
    if (!s || (!this.d.remote && s.transcript.messages.length > 0)) return
    const mine = ++this.reads
    try {
      const messages =
        s.fromHistory && !this.d.remote
          ? ((await this.d.transcriptOf(this.d.sessionFile(), id)) as any[])
          : ((await this.d.call(this.d.id, 'get_subagent_messages', { subagentId: id })) as any)?.messages
      if (messages?.length && (!this.d.remote || mine === this.reads)) s.transcript = fromHistory(messages)
    } catch {
      /* not available */
    }
  }

  /** Cancels these subagents, or every running one; reports the ones that could not be cancelled. */
  async cancel(ids = Object.values(this.byId).filter(isRunning).map((s) => s.id)) {
    const results = await Promise.allSettled(ids.map((id) => this.d.call(this.d.id, 'cancel_subagent', { subagentId: id })))
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${ids[i]}: ${errorText(r.reason)}`] : []))
    if (failed.length) this.d.toast('error', t('tab.cancelSubagentsFailed', { errors: failed.join('; ') }))
  }
}

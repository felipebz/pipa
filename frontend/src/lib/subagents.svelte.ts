import type { call as bridgeCall, SavedSubagent } from './bridge'
import { errorText } from './bridge'
import { now } from './clock.svelte'
import { duration } from './format'
import { has, t } from './i18n.svelte'
import { addNote, applyEvent, cutFrom, fromHistory, newTranscript } from './transcript'
import { assignmentOf, readSubagentHistory, savedWorker, tellsOfSubagents, toldWorkers, type HistorySubagent, type SubagentHistory } from './subagents'
import { TAN, type TanRun } from './tan'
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
  /** what the session folder tells of these subagents, and of the workers of these workpools */
  saved: (sessionFile: string, ids: string[], pools: string[]) => Promise<SavedSubagent[] | null>
  /** their omp runs on another machine: their events do not come, only how they are doing */
  remote: boolean
}

export const isRunning = (s: Subagent) => s.status === 'started' || s.status === 'running'

/** A subagent's status in words; one pipa does not know, as omp says it. */
export function statusLabel(status: string): string {
  const key = `subagents.${status === 'started' ? 'running' : status}`
  return has(key) ? t(key) : status
}

/** What a subagent's transcript file has of its own, as omp gives it: that of a /tan starts with a copy of the conversation. */
function ownMessages(r: any): any[] | undefined {
  const at = r?.entries?.findLastIndex?.((e: any) => e?.type === 'custom' && e.customType === 'tan-fork-boundary') ?? -1
  return at < 0 ? r?.messages : r.entries.slice(at + 1).flatMap((e: any) => (e?.type === 'message' ? [e.message] : []))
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
  /** the conversations read: what is asked of the disk for one is dropped once another took its place */
  private loads = 0
  /** the live events of those whose transcript is being read from disk, which come after it */
  private readonly reading = new Map<string, unknown[]>()
  /** the messages of the conversation read so far that tell of subagents */
  private told: unknown[] = []
  /** those that ran in the conversation before this one: their last words may come after it is left */
  private readonly left = new Set<string>()
  /** those whose transcript came from disk, with nothing live after it yet */
  private readonly fromDisk = new Set<string>()

  constructor(private readonly d: SubagentsDeps) {}

  /** Newest first. */
  get list(): Subagent[] {
    return Object.values(this.byId).sort((a, b) => b.startedAt - a.startedAt || a.index - b.index)
  }

  get running(): number {
    return Object.values(this.byId).filter(isRunning).length
  }

  /** Those the agent waits for, when it waits: never for a /tan. */
  get awaited(): number {
    return Object.values(this.byId).filter((s) => isRunning(s) && s.agent !== TAN).length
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
    this.loads++
    this.told = []
    this.byId = {}
    this.steers = {}
    this.reading.clear()
    this.fromDisk.clear()
  }

  /** Another conversation takes the place of theirs, in the same omp. */
  leave() {
    for (const s of Object.values(this.byId)) if (isRunning(s)) this.left.add(s.id)
    this.clear()
  }

  /** Whether a frame is of one that ran in the conversation left: those of this one start first. */
  isOfLeft({ type, payload }: any): boolean {
    const id = payload?.id ?? payload?.progress?.id
    if (type === 'subagent_lifecycle' && payload?.status === 'started') this.left.delete(id)
    return this.left.has(id)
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
   * What only the session folder tells of them comes later, on its own.
   */
  async load(msgs: unknown[]) {
    const load = ++this.loads
    const list = (await this.d.call(this.d.id, 'get_subagents')) as any
    for (const s of list?.subagents ?? list ?? []) this.upsert(s)
    if (load === this.loads) this.told = tellsOfSubagents(msgs)
    this.readPast(readSubagentHistory(msgs), load)
  }

  /** Messages of before those loaded came above them: the subagents they tell of. */
  older(msgs: unknown[]) {
    const older = tellsOfSubagents(msgs)
    if (!older.length) return
    this.told = [...older, ...this.told]
    const history = readSubagentHistory(this.told)
    for (const h of history.agents) {
      const s = this.byId[h.id]
      // Only its end was told until now: who started it, and for what, was before.
      if (!s?.fromHistory) continue
      s.agent ||= h.agent
      s.parentToolCallId ??= h.parentToolCallId
      s.task ??= h.task
      s.assignment ??= h.assignment
      s.description ??= h.description
    }
    this.readPast(history, this.loads)
  }

  private readPast(history: SubagentHistory, load: number) {
    for (const h of history.agents) this.addPast(h)
    if (this.d.remote) for (const h of toldWorkers(history)) this.addPast(h)
    else if (load === this.loads) void this.loadSaved(history, load)
  }

  /** One of the history, unless it is here already. */
  private addPast({ durationMs, cost, model, thinking, startedAt, ...rest }: HistorySubagent) {
    if (this.byId[rest.id]) return
    this.byId[rest.id] = {
      ...rest,
      fromHistory: true,
      transcript: newTranscript(),
      startedAt,
      endedAt: durationMs != null ? startedAt + durationMs : undefined,
      // The fields the live progress has for them.
      progress: { durationMs, cost, resolvedModel: model, resolvedThinkingLevel: thinking },
    }
  }

  /** Completes with their transcripts the ones an `eval` started, and adds the workers of its workpools. */
  private async loadSaved(history: SubagentHistory, load: number) {
    const file = this.d.sessionFile()
    if (!file || (!history.evals.size && !history.pools.size && !history.tans.size)) return
    let list: SavedSubagent[] | null
    try {
      list = await this.d.saved(file, [...history.evals, ...history.tans], [...history.pools.keys()])
    } catch {
      return // The folder cannot be read: what the history tells stays.
    }
    if (load !== this.loads) return
    for (const saved of list ?? []) {
      if (history.tans.has(saved.id)) {
        this.savedTan(saved)
        continue
      }
      const worker = savedWorker(saved, history)
      if (worker) this.addPast(worker)
      const s = this.byId[saved.id]
      if (!s || !(worker || history.evals.has(saved.id))) continue
      s.agent ||= saved.agent
      s.assignment ??= assignmentOf(saved.task)
      // Woken meanwhile, it runs anew: when, and with what, is omp's to say.
      if (worker || !s.fromHistory || isRunning(s)) continue
      s.task = saved.task
      s.progress = { ...s.progress, resolvedModel: s.progress?.resolvedModel ?? (saved.model || undefined) }
      s.startedAt = saved.startedAt
      s.endedAt = s.progress.durationMs != null ? s.startedAt + s.progress.durationMs : undefined
    }
  }

  /** How the agent of a /tan ended, by its last reply. */
  private savedTan({ id, stopReason, error, report }: SavedSubagent) {
    const s = this.byId[id]
    if (!s?.fromHistory || isRunning(s)) return
    if (stopReason === 'aborted') s.status = 'aborted'
    else if (stopReason === 'error') s.status = 'failed'
    else if (stopReason === 'stop' && s.status !== 'failed') s.status = 'completed'
    s.error = error || undefined
    s.report = report || undefined
  }

  /** One that omp ended without a record of, for it went down with a reply under way: its card is all that tells. */
  lostTan({ id, work, end }: TanRun, startedAt: number) {
    const status = end ? (end.failed ? 'failed' : 'completed') : 'aborted'
    this.addPast({ id, agent: TAN, index: 0, status, assignment: work, startedAt, durationMs: end?.durationMs })
  }

  /** What a message of omp's tells of a /tan: it runs before its agent says so, and one that did not get to start ends here. */
  tan({ id, work, end }: TanRun) {
    const s = this.byId[id]
    if (!end && !s) this.upsert({ id, agent: TAN, assignment: work, status: 'started', detached: true })
    else if (end && (!s || isRunning(s))) this.upsert({ id, agent: TAN, assignment: work, status: end.failed ? 'failed' : 'completed', detached: true })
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
    // omp gives one that a message woke its own id for its agent.
    if (p.agent && !((s.agent || s.fromHistory) && p.agent === p.id)) s.agent = p.agent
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
    const early = this.reading.get(p.id)
    if (early) early.push(p.event)
    // Its conversation up to now is on disk only: the panel may not have opened it yet.
    else if (p.event?.type === 'message_start' && s.fromHistory && !this.d.remote && !s.transcript.messages.length) void this.readSaved(s, [p.event])
    else this.apply(s, p.event)
    return s
  }

  private apply(s: Subagent, event: any) {
    // omp may have saved the first live messages before the transcript was read.
    if (event?.type === 'message_start' && this.fromDisk.delete(s.id)) cutFrom(s.transcript, event.message)
    applyEvent(s.transcript, event, true)
    if (event?.type === 'message_end' && event.message?.role === 'assistant') s.error = event.message.stopReason === 'error' ? event.message.errorMessage : undefined
  }

  /** Reads from the session folder the transcript of one of a reopened conversation; the live events that come meanwhile go after it. */
  private async readSaved(s: Subagent, live: unknown[] = []) {
    if (this.reading.has(s.id)) return
    this.reading.set(s.id, live)
    let messages: any[] | null = null
    try {
      messages = (await this.d.transcriptOf(this.d.sessionFile(), s.id)) as any[]
    } catch {
      /* not available */
    }
    // Another conversation took this one's place.
    if (this.reading.get(s.id) !== live) return
    this.reading.delete(s.id)
    if (messages?.length) {
      s.transcript = fromHistory(messages)
      this.fromDisk.add(s.id)
    }
    for (const event of live) this.apply(s, event)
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
    if (s.fromHistory && !this.d.remote) return this.readSaved(s)
    const mine = ++this.reads
    try {
      const messages = ownMessages(await this.d.call(this.d.id, 'get_subagent_messages', { subagentId: id }))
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

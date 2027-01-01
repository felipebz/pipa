// Subagents of a saved conversation, rebuilt from its messages. A reopened
// conversation runs in a new omp process, whose get_subagents knows nothing
// about the subagents the old one ran.
//
// Sources (omp packages/coding-agent/src):
// - the `task` tool result's details (TaskToolDetails in task/task-details.ts):
//   `results` (SingleResult) for tasks that ran in the foreground, `progress`
//   (AgentProgress) for every task, the only record of background ones;
// - an `eval` result's details.cells[].statusEvents: `agent`, the state of one
//   started by `agent()` that the code waited for (eval/handle-bridge.ts), and
//   `workpool`, which names a pool and none of its workers;
// - what says that one in the background ended: the `async-result` custom
//   message (session/async-job-delivery.ts), whose details.jobs carry the final
//   status and duration, or, when the agent waited for it, the `wait` tool's
//   details.jobs (async/job-control.ts). A cancelled task's job reads "failed" in
//   the first; the <task-result status="cancelled"> envelope in the message text
//   (prompts/tools/task-summary.md, task/result-summary.ts) tells them apart. A
//   workpool's is one job for all of it, with each batch under a heading of the
//   text (task/workpool.ts), which omp cuts when it is long.
// - the custom messages of a /tan (lib/tan): cancelled, or its model failed, it
//   ends as one that went well and said nothing, and only its transcript tells.
// The workers of a pool are in the session folder only: savedWorker makes them
// of what is there.

import type { SavedSubagent } from './bridge'
import { firstWorkpool, readWorkpool } from './workpool'
import { TAN, tanOf, type TanRun } from './tan'

export interface HistorySubagent {
  id: string
  agent: string
  index: number
  status: string
  task?: string
  assignment?: string
  description?: string
  /** the `task` call that started it; one started by an `eval` has none, as when live */
  parentToolCallId?: string
  /** when the task tool returned; about when one of an `eval` started */
  startedAt: number
  durationMs?: number
  cost?: number
  /** the model it ran on and its reasoning level, as its progress says */
  model?: string
  thinking?: string
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const recs = (v: unknown) => (Array.isArray(v) ? v.filter(isRec) : [])

/** SingleResult has no status field: omp derives it from these. */
function resultStatus(r: Rec): string {
  if (r.aborted) return 'aborted'
  return r.exitCode === 0 && !r.error ? 'completed' : 'failed'
}

/** AsyncJob statuses ("running" | "completed" | "failed" | "cancelled") as subagent statuses. */
function jobStatus(status: unknown): string | undefined {
  if (status === 'cancelled') return 'aborted'
  return status === 'completed' || status === 'failed' ? status : undefined
}

/** A workpool the history names. */
interface Pool {
  /** when the call that made it began, and when omp said that it ended, as far as the history tells */
  from: number
  to: number
  ended: boolean
}

/** What omp said of a batch of a workpool, by the batch's id. */
interface Batch {
  agent: string
  status: string
  /** the first of its items, in one line */
  item?: string
}

/** What the messages of a conversation tell of its subagents. */
export interface SubagentHistory {
  agents: HistorySubagent[]
  /** those an `eval` started: the history has not what they were asked, their transcripts do */
  evals: Set<string>
  pools: Map<string, Pool>
  batches: Map<string, Batch>
  /** those of a /tan: how they ended, their transcripts tell for sure */
  tans: Set<string>
}

const BATCH = /^## (.+) · agent `([^`\n]+)` · (\w+)\n- \[[^\]\n]*\] \w+ — (.*)$/gm

/** Reads the messages in order, each source in a method of its own. */
class HistoryReader {
  readonly byId = new Map<string, HistorySubagent>()
  readonly evals = new Set<string>()
  readonly pools = new Map<string, Pool>()
  readonly batches = new Map<string, Batch>()
  readonly tans = new Set<string>()
  /** when the agent wrote the calls whose results come next */
  private asked = 0

  read(m: Rec) {
    const at = num(m.timestamp) ?? 0
    if (m.role === 'assistant') this.asked = at
    const tan = tanOf(m)
    if (tan) return this.tan(tan, at)
    const details = m.details
    if (!isRec(details)) return
    if (m.role === 'custom' && m.customType === 'async-result') {
      const text = typeof m.content === 'string' ? m.content : recs(m.content).map((b) => str(b.text) ?? '').join('')
      for (const job of recs(details.jobs)) this.delivered(job, at, text)
    }
    if (m.role !== 'toolResult') return
    if (m.toolName === 'task') this.task(details, at, str(m.toolCallId) ?? '')
    else if (m.toolName === 'eval') for (const e of recs(details.cells).flatMap((c) => recs(c.statusEvents))) this.evalEvent(e, at)
    else if (m.toolName === 'wait') for (const job of recs(details.jobs)) this.waited(job, at)
  }

  /** The agent of a /tan; none of its end means that omp ended before it, or that another branch has it. */
  private tan({ id, work, end }: TanRun, at: number) {
    const prev = this.byId.get(id) ?? { id, agent: TAN, index: 0, status: 'aborted', assignment: work, startedAt: at - (end?.durationMs ?? 0) }
    this.byId.set(id, prev)
    this.tans.add(id)
    if (!end) return
    prev.status = end.failed ? 'failed' : end.report ? 'completed' : ''
    prev.durationMs = end.durationMs
    prev.cost = end.cost
  }

  private task(details: Rec, at: number, parentToolCallId: string) {
    const background = isRec(details.async)
    for (const p of recs(details.progress)) {
      const id = str(p.id)
      if (id) this.byId.set(id, { ...taskProgress(p, background), id, parentToolCallId, startedAt: at })
    }
    for (const r of recs(details.results)) {
      const id = str(r.id)
      if (id) this.byId.set(id, { ...taskResult(r, this.byId.get(id)), id, parentToolCallId, startedAt: at })
    }
  }

  private evalEvent(e: Rec, at: number) {
    const id = str(e.id)
    const name = str(e.pool)
    if (e.op === 'agent' && id) this.fromEval(id, at, endStatus(e.status), e)
    // One of the same name is of another omp: the conversation went on in it.
    else if (e.op === 'workpool' && name && (e.action === 'create' || !this.pools.has(name)))
      this.pools.set(name, { from: this.pools.get(name)?.from ?? this.asked, to: Infinity, ended: false })
  }

  /** A job that the agent waited for with its tool. */
  private waited(job: Rec, at: number) {
    const id = str(job.id)
    if (job.type !== 'task' || !id) return
    const agent = str(job.agentUrlId) ?? id
    const status = jobStatus(job.status)
    const text = str(job.resultText) ?? str(job.errorText) ?? ''
    if (this.pools.has(id) || text.startsWith(poolEnd(id))) {
      if (status) this.poolEnded(id, at, text)
    } else if (agent === id) this.fromEval(id, at, status, job)
    // Its answer to a message, which is a job of its own.
    else if (this.byId.has(agent)) this.fromEval(agent, at, status, { ...job, label: undefined })
    // A batch of a pool, which the text of the pool's own end may be cut before.
    else if (status) this.batches.set(id, { agent, status })
  }

  /** A job in the background whose end omp told the agent. */
  private delivered(job: Rec, at: number, text: string) {
    const status = jobStatus(job.status)
    if (!status || (job.type !== undefined && job.type !== 'task')) return
    const jobId = str(job.jobId) ?? ''
    const agent = str(job.agentId)
    const s = this.byId.get(agent ?? jobId)
    if (s) {
      s.status = cancelledIn(text, s.id) ? 'aborted' : status
      s.durationMs = num(job.durationMs) ?? s.durationMs
    } else if (agent) {
      if (job.type === 'task' && agent === jobId) this.fromEval(agent, at, status, { label: job.label, durationMs: job.durationMs })
    } else if (this.pools.has(jobId) || text.includes(`\n${poolEnd(jobId)}`)) this.poolEnded(jobId, at, text)
  }

  /** One started by an `eval`, as its last word has it; none of its end means that omp ended before it. */
  private fromEval(id: string, at: number, status: string | undefined, r: Rec) {
    const prev = this.byId.get(id)
    if (!prev) this.evals.add(id)
    // How long and how much are of a run that ended.
    const run = status ? { durationMs: num(r.durationMs), cost: num(r.cost) } : {}
    const label = str(r.description) ?? str(r.label)
    const known: Partial<HistorySubagent> = {
      agent: str(r.agent),
      status,
      ...run,
      model: str(r.resolvedModel),
      thinking: str(r.resolvedThinkingLevel),
      startedAt: this.evals.has(id) ? (num(r.settledAtMs) ?? at) - (run.durationMs ?? 0) : undefined,
    }
    this.byId.set(id, {
      // omp names one after its label.
      ...(prev ?? { id, agent: '', index: 0, status: 'aborted', task: str(r.taskPreview), description: label === id ? undefined : label, startedAt: at }),
      ...Object.fromEntries(Object.entries(known).filter(([, v]) => v !== undefined)),
    })
  }

  /** A pool ended: text has its batches, or as much of them as omp kept. */
  private poolEnded(name: string, at: number, text: string) {
    this.pools.set(name, { from: this.pools.get(name)?.from ?? 0, to: at, ended: true })
    for (const [, id, agent, status, item] of text.matchAll(BATCH)) {
      // The first is omp's: what a batch answered comes after its heading, and may quote it.
      const known = jobStatus(status)
      if (known && !this.batches.get(id)?.item) this.batches.set(id, { agent, status: known, item })
    }
  }
}

/** How omp starts what a workpool answers. */
const poolEnd = (name: string) => `Pool \`${name}\` `

/** Whether the text that tells of a task's end says that it was cancelled. */
function cancelledIn(text: string, id: string): boolean {
  return new RegExp(String.raw`<task-result id="${id.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}"[^>]*\sstatus="cancelled"`).test(text)
}

type Task = Omit<HistorySubagent, 'id' | 'parentToolCallId' | 'startedAt'>

/** A task by its progress (AgentProgress). */
function taskProgress(p: Rec, background: boolean): Task {
  return {
    agent: str(p.agent) ?? 'task',
    index: num(p.index) ?? 0,
    // A background task's progress is its state at spawn; the status comes
    // from what says it ended. None arriving means the old process ended
    // before the task did.
    status: background ? 'aborted' : (str(p.status) ?? 'completed'),
    task: str(p.task),
    assignment: str(p.assignment),
    description: str(p.description),
    durationMs: background ? undefined : num(p.durationMs),
    cost: background ? undefined : num(p.cost),
    model: str(p.resolvedModel),
    thinking: str(p.resolvedThinkingLevel),
  }
}

/** A task by its result (SingleResult), with what its progress told. */
function taskResult(r: Rec, prev: HistorySubagent | undefined): Task {
  const usage = isRec(r.usage) ? r.usage : undefined
  return {
    agent: str(r.agent) ?? prev?.agent ?? 'task',
    index: num(r.index) ?? prev?.index ?? 0,
    status: resultStatus(r),
    task: str(r.task) ?? prev?.task,
    assignment: str(r.assignment) ?? prev?.assignment,
    description: str(r.description) ?? prev?.description,
    durationMs: num(r.durationMs) ?? prev?.durationMs,
    cost: (isRec(usage?.cost) ? num(usage.cost.total) : undefined) ?? prev?.cost,
    model: str(r.resolvedModel) ?? str(r.model) ?? prev?.model,
    thinking: str(r.resolvedThinkingLevel) ?? prev?.thinking,
  }
}

export function readSubagentHistory(messages: unknown[]): SubagentHistory {
  const reader = new HistoryReader()
  for (const m of messages) if (isRec(m)) reader.read(m)
  const { byId, evals, pools, batches, tans } = reader
  return { agents: [...byId.values()], evals, pools, batches, tans }
}

/** The messages that tell of subagents, each with when the agent wrote the calls it answers: all that reading them again takes. */
export function tellsOfSubagents(messages: unknown[]): unknown[] {
  const out: unknown[] = []
  let asked: Rec | null = null
  for (const m of messages) {
    if (!isRec(m)) continue
    if (m.role === 'assistant') asked = { role: m.role, timestamp: m.timestamp }
    const told = m.role === 'custom' ? m.customType === 'async-result' || tanOf(m) : m.role === 'toolResult' && ['task', 'eval', 'wait'].includes(str(m.toolName) ?? '')
    if (!told) continue
    if (asked) out.push(asked)
    asked = null
    out.push(m)
  }
  return out
}

export const subagentsFromHistory = (messages: unknown[]): HistorySubagent[] => readSubagentHistory(messages).agents

/** The status of a subagent that ended, undefined for one that had not. */
function endStatus(status: unknown): string | undefined {
  return status === 'aborted' ? 'aborted' : jobStatus(status)
}

/** What a subagent was asked, without omp's words before it (prompts/system/subagent-user-prompt.md). */
export function assignmentOf(task: string): string {
  const words = 'Complete assignment thoroughly:\n\n'
  return task.startsWith(words) ? task.slice(words.length) : task
}

/**
 * The worker of a pool of the history that a transcript is of, null when it is
 * of none: one of the same name may be of a branch that the conversation left.
 * What it is at is its last batch, as when live. omp's word on that batch gives
 * the status: '' when it said that the pool ended and not how the batch did,
 * and none of the pool's end means that omp ended before it.
 */
export function savedWorker(saved: SavedSubagent, { pools, batches }: SubagentHistory): HistorySubagent | null {
  const work = firstWorkpool(saved.task)
  const pool = work && pools.get(work.pool)
  const told = saved.batches ?? []
  if (!pool || !saved.last || !(told.some((id) => batches.has(id)) || (saved.startedAt >= pool.from && saved.startedAt <= pool.to))) return null
  return {
    id: saved.id,
    agent: saved.agent,
    index: 0,
    status: batches.get(told.at(-1) ?? '')?.status ?? (pool.ended ? '' : 'aborted'),
    assignment: assignmentOf(saved.task),
    task: saved.last.task,
    startedAt: saved.last.startedAt,
    durationMs: saved.last.durationMs || undefined,
    cost: saved.last.cost || undefined,
    model: saved.model || undefined,
  }
}

/** The workers that the history itself names, for a conversation whose transcripts are on another machine. */
export function toldWorkers({ pools, batches }: SubagentHistory): HistorySubagent[] {
  const byId = new Map<string, HistorySubagent>()
  const last = Math.max(0, ...[...pools.values()].filter((p) => p.ended).map((p) => p.to))
  for (const { agent, status, item } of batches.values()) byId.set(agent, { id: agent, agent: '', index: 0, status, description: item, startedAt: last })
  return [...byId.values()]
}

/** What a subagent runs with, as its panel shows it. */
export interface SubagentRun {
  /** the model it ran on; omp's choice when the task did not name one */
  model?: string
  /** omp fell back to another model than the one asked for */
  fallback: boolean
  thinking?: string
  /** the model and effort the task asked for, when it did */
  askedModel?: string
  askedEffort?: string
  isolated: boolean
  contextTokens?: number
  contextWindow?: number
}

/**
 * A subagent's model and reasoning: what omp resolved (its progress), else
 * the model of its last reply, else what the task asked for.
 */
export function subagentRun(progress: unknown, spawn: { model?: string; effort?: string; isolated: boolean } | undefined, transcript: { messages: { role: string; model?: string }[] }): SubagentRun {
  const p = isRec(progress) ? progress : {}
  const replied = transcript.messages.findLast((m) => m.role === 'assistant' && m.model)?.model
  return {
    model: str(p.resolvedModel) ?? replied ?? spawn?.model,
    fallback: p.resolvedModelIsFallback === true,
    thinking: str(p.resolvedThinkingLevel) ?? spawn?.effort,
    askedModel: spawn?.model,
    askedEffort: spawn?.effort,
    isolated: spawn?.isolated ?? false,
    contextTokens: num(p.contextTokens),
    contextWindow: num(p.contextWindow),
  }
}

/**
 * What a subagent is at, in its own words when it gives them; once it ended,
 * the last it did. omp lists its recent tools and output newest first.
 */
export function activity(s: { status: string; progress?: unknown; description?: string; assignment?: string; task?: string }): string {
  const p = isRec(s.progress) ? s.progress : {}
  const call = (tool: unknown, args: unknown) => [str(tool), str(args)].filter(Boolean).join(' ')
  if (s.status === 'started' || s.status === 'running') {
    const now = str(p.stage) || str(p.currentToolIntent) || call(p.currentTool, p.currentToolArgs) || str(p.lastIntent)
    if (now) return now
  }
  const last = recs(p.recentTools)[0]
  // A line of words: a reply being written is Markdown, whose newest line may be a rule, a fence or a lone "|".
  const said = Array.isArray(p.recentOutput) ? p.recentOutput.map(str).find((l) => l && /\p{L}{2}/u.test(l) && !l.startsWith('```')) : undefined
  // omp sends a later batch of a workpool as the task alone: the assignment is still the first one's.
  const work = readWorkpool(s.task ?? '') ?? readWorkpool(s.assignment ?? '')
  return (last && call(last.tool, last.args)) || said || s.description || work?.items[0] || s.assignment || s.task || ''
}

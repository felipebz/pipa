// Subagents of a saved conversation, rebuilt from its messages. A reopened
// conversation runs in a new omp process, whose get_subagents knows nothing
// about the subagents the old one ran.
//
// Sources (omp packages/coding-agent/src):
// - the `task` tool result's details (TaskToolDetails in task/task-details.ts):
//   `results` (SingleResult) for tasks that ran in the foreground, `progress`
//   (AgentProgress) for every task, the only record of background ones;
// - for background tasks, the `async-result` custom message that delivers them
//   (session/async-job-delivery.ts), whose details.jobs carry the final status
//   and duration. A cancelled task's job reads "failed" there; the
//   <task-result status="cancelled"> envelope in the message text
//   (prompts/tools/task-summary.md, task/result-summary.ts) tells them apart.

import { readWorkpool } from './workpool'

export interface HistorySubagent {
  id: string
  agent: string
  index: number
  status: string
  task?: string
  assignment?: string
  description?: string
  parentToolCallId: string
  /** when the task tool returned */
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

export function subagentsFromHistory(messages: unknown[]): HistorySubagent[] {
  const byId = new Map<string, HistorySubagent>()
  for (const m of messages) {
    if (!isRec(m)) continue
    const details = m.details
    if (m.role === 'toolResult' && m.toolName === 'task' && isRec(details)) {
      const parent = str(m.toolCallId) ?? ''
      const at = num(m.timestamp) ?? 0
      const background = isRec(details.async)
      for (const p of recs(details.progress)) {
        const id = str(p.id)
        if (!id) continue
        byId.set(id, {
          id,
          agent: str(p.agent) ?? 'task',
          index: num(p.index) ?? 0,
          // A background task's progress is its state at spawn; the status
          // comes from its async-result below. None arriving means the old
          // process ended before the task did.
          status: background ? 'aborted' : (str(p.status) ?? 'completed'),
          task: str(p.task),
          assignment: str(p.assignment),
          description: str(p.description),
          parentToolCallId: parent,
          startedAt: at,
          durationMs: background ? undefined : num(p.durationMs),
          cost: background ? undefined : num(p.cost),
          model: str(p.resolvedModel),
          thinking: str(p.resolvedThinkingLevel),
        })
      }
      for (const r of recs(details.results)) {
        const id = str(r.id)
        if (!id) continue
        const prev = byId.get(id)
        const usage = isRec(r.usage) ? r.usage : undefined
        byId.set(id, {
          id,
          agent: str(r.agent) ?? prev?.agent ?? 'task',
          index: num(r.index) ?? prev?.index ?? 0,
          status: resultStatus(r),
          task: str(r.task) ?? prev?.task,
          assignment: str(r.assignment) ?? prev?.assignment,
          description: str(r.description) ?? prev?.description,
          parentToolCallId: parent,
          startedAt: at,
          durationMs: num(r.durationMs) ?? prev?.durationMs,
          cost: (isRec(usage?.cost) ? num(usage.cost.total) : undefined) ?? prev?.cost,
          model: str(r.resolvedModel) ?? str(r.model) ?? prev?.model,
          thinking: str(r.resolvedThinkingLevel) ?? prev?.thinking,
        })
      }
    } else if (m.role === 'custom' && m.customType === 'async-result' && isRec(details)) {
      const text = typeof m.content === 'string' ? m.content : recs(m.content).map((b) => str(b.text) ?? '').join('')
      for (const job of recs(details.jobs)) {
        if (job.type !== undefined && job.type !== 'task') continue
        const s = byId.get(str(job.agentId) ?? str(job.jobId) ?? '')
        const status = jobStatus(job.status)
        if (!s || !status) continue
        const cancelled = new RegExp(String.raw`<task-result id="${s.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*\sstatus="cancelled"`).test(text)
        s.status = cancelled ? 'aborted' : status
        s.durationMs = num(job.durationMs) ?? s.durationMs
      }
    }
  }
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

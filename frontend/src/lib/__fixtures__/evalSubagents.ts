// The messages that tell of the subagents an `eval` started, as omp 19.9.1 records them.
import type { SavedSubagent } from '../bridge'
import { ASSIGNED, poolText } from './workpool'

type Rec = Record<string, unknown>

/** The call of an `eval`, at `at`, and its result a second later, with what its code did. */
export const evalCall = (at: number, ...statusEvents: Rec[]) => [
  { role: 'assistant', timestamp: at, content: [{ type: 'toolCall', id: `call-${at}`, name: 'eval', arguments: {} }] },
  { role: 'toolResult', toolName: 'eval', toolCallId: `call-${at}`, timestamp: at + 1000, content: [], details: { cells: [{ index: 0, status: 'complete', ...(statusEvents.length ? { statusEvents } : {}) }] } },
]
export const poolEvents = (pool: string) => [
  { op: 'workpool', action: 'create', pool, count: 2 },
  { op: 'workpool', action: 'push', pool, count: 3 },
]
/** `agent()` waited for in the code */
export const agentEvent = (id: string, status: string, extra: Rec = {}) => ({
  op: 'agent', index: 0, id, agent: 'task', status, description: id, cost: 0.00375, durationMs: 700, resolvedModel: 'fake/model:high', resolvedThinkingLevel: 'high', taskPreview: 'the first line', ...extra,
})

/** What a pool answers: its batches, by [id, agent, status, first item]. */
export const poolAnswer = (pool: string, ...batches: [string, string, string, string][]) =>
  [
    `Pool \`${pool}\` completed (${batches.length} item(s), ${batches.length} batch(es)).`,
    ...batches.flatMap(([id, agent, status, item], i) => ['', `## ${id} · agent \`${agent}\` · ${status}`, `- [${pool}#${i + 1}] ${status} — ${item}`, '', 'the answer', `Transcript: history://${agent} · full output: agent://${agent}`]),
    '',
    'Pool queue drained.',
  ].join('\n')

const notice = (id: string, result: string) => `<system-notice>\nBackground job ${id} has completed.\nResume your work using the result below.\n${result}\n</system-notice>`
export const agentEnded = (at: number, id: string, status = 'completed') => ({
  role: 'custom', customType: 'async-result', timestamp: at, content: notice(id, 'done'), details: { jobs: [{ jobId: id, type: 'task', status, agentId: id, label: id, durationMs: 1276 }] },
})
export const poolEnded = (at: number, pool: string, answer: string) => ({
  role: 'custom', customType: 'async-result', timestamp: at, content: notice(pool, answer), details: { jobs: [{ jobId: pool, type: 'task', status: 'completed', label: pool, durationMs: 5000 }] },
})
export const waited = (at: number, ...jobs: Rec[]) => ({
  role: 'toolResult', toolName: 'wait', toolCallId: `wait-${at}`, timestamp: at, content: [], details: { op: 'wait', jobs: jobs.map((j) => ({ type: 'task', label: j.id, agentUrlId: j.id, settledAtMs: at, ...j })) },
})

/** What the session folder tells of a worker with one item in each of its batches. */
export const worker = (id: string, pool: string, startedAt: number, batches = 1): SavedSubagent => ({
  id, agent: 'task', task: ASSIGNED + poolText(pool, `${id}-b1`, 'Item of b1'), model: 'fake/model', startedAt,
  batches: Array.from({ length: batches }, (_, i) => `${id}-b${i + 1}`),
  last: { task: (batches > 1 ? '' : ASSIGNED) + poolText(pool, `${id}-b${batches}`, `Item of b${batches}`), startedAt: startedAt + batches * 100, durationMs: 840, cost: 0.0075 },
})

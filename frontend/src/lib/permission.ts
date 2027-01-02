// The tool call an approval request is about, so the dialog can show what it
// approves and the call's card can say it waits.
import type { ToolRun, Transcript } from './transcript'
import type { Subagent, UiRequest } from './tab.svelte'

export interface ApprovalTarget {
  /** the call the request is about, or the one it runs in (nested) */
  run: ToolRun
  /**
   * The request is for a call made inside run (a tool an eval cell calls):
   * that call has no start frame of its own, and the request's text says
   * what it does.
   */
  nested: boolean
  /** the subagent whose call it is; none for the main conversation */
  subagent?: Subagent
}

/**
 * Finds the call of an approval request (a select with approval: true): by
 * its toolCallId, else by its parentToolCallId, in the conversation or a
 * subagent's. null when neither is known (a frame lost, another omp).
 */
export function approvalTarget(req: UiRequest, transcript: Transcript, subagents: Subagent[]): ApprovalTarget | null {
  if (req.method !== 'select' || !req.approval) return null
  const find = (id: unknown): Omit<ApprovalTarget, 'nested'> | undefined => {
    if (typeof id !== 'string' || !id) return undefined
    const run = transcript.tools[id]
    if (run) return { run }
    for (const subagent of subagents) {
      const run = subagent.transcript.tools[id]
      if (run) return { run, subagent }
    }
    return undefined
  }
  const own = find(req.toolCallId)
  if (own) return { ...own, nested: false }
  const parent = find(req.parentToolCallId)
  return parent ? { ...parent, nested: true } : null
}

/**
 * The calls a request waits on, given to the tool cards as a context: has
 * tells whether an approval waits on one, asking whether a question (ask,
 * form) is pending, reach takes the focus to the request. paused: a pause
 * holds them all, and none moves.
 */
export interface ApprovalWaits {
  has: (callId: string) => boolean
  asking: () => boolean
  reach: () => void
  paused: () => boolean
}
export const approvalWaits = Symbol('approval-waits')

/** The first line of a request's text names the tool; the rest repeats its arguments, which the preview shows. */
export function requestHead(title: string): string {
  return title.split('\n', 1)[0]
}

/** One subagent a task call starts, as its approval shows it. */
export interface TaskItem {
  name?: string
  agent?: string
  model?: string
  effort?: string
  /** runs in an isolated copy of the project instead of its folder */
  isolated: boolean
  /** the task as Markdown; ordered steps become a numbered list */
  text: string
}

/** The subagents of a task call: a batch's tasks[], or the call itself when it starts one. */
export function taskItems(args: any): TaskItem[] {
  if (!args || typeof args !== 'object') return []
  const list: unknown[] = Array.isArray(args.tasks) ? args.tasks : typeof args.task === 'string' || Array.isArray(args.steps) ? [args] : []
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  return list.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const item = raw as Record<string, unknown>
    const steps = Array.isArray(item.steps) ? item.steps.filter((s): s is string => typeof s === 'string') : null
    return [
      {
        name: str(item.name),
        agent: str(item.agent),
        model: str(item.model),
        effort: str(item.effort),
        isolated: item.isolated === true,
        text: steps ? steps.map((s, i) => `${i + 1}. ${s}`).join('\n') : (str(item.task) ?? ''),
      },
    ]
  })
}

// omp's goal mode: an objective the agent keeps working toward over turns of
// its own, with an optional token budget. omp reports it as a GoalModeState
// in get_state, in goal_updated and in the goal command's answers. (The
// dividers' text is in context.ts.)

export type GoalStatus = 'active' | 'paused' | 'budget-limited' | 'complete' | 'dropped'

export interface Goal {
  id: string
  objective: string
  status: GoalStatus
  tokensUsed: number
  timeUsedSeconds: number
  tokenBudget?: number
}

export interface GoalState {
  /** the agent works on it: false once paused, completed or dropped */
  enabled: boolean
  /** "exiting" while a completed goal's last turn ends */
  mode: 'active' | 'exiting'
  goal: Goal
}

/** A divider for what happened to a goal. */
export interface GoalMark {
  kind: 'goal'
  status: 'set' | 'complete' | 'budget-limited' | 'dropped'
  objective: string
  tokensUsed?: number
  tokenBudget?: number | null
  timeUsedSeconds?: number
}

/** The custom message type of omp's hidden prompt that continues a goal. */
export const CONTINUATION = 'goal-continuation'

function isGoal(g: unknown): g is Goal {
  const v = g as Goal | null
  return !!v && typeof v.id === 'string' && typeof v.objective === 'string' && typeof v.status === 'string' && typeof v.tokensUsed === 'number'
}

/** A GoalModeState as omp sends it, or null for none or anything else. */
export function goalFrom(v: unknown): GoalState | null {
  const s = v as GoalState | null
  if (!s || typeof s !== 'object' || !isGoal(s.goal)) return null
  return { enabled: !!s.enabled, mode: s.mode === 'exiting' ? 'exiting' : 'active', goal: { ...s.goal, timeUsedSeconds: s.goal.timeUsedSeconds ?? 0 } }
}

function markOf(status: GoalMark['status'], g: Goal): GoalMark {
  return { kind: 'goal', status, objective: g.objective, tokensUsed: g.tokensUsed, tokenBudget: g.tokenBudget, timeUsedSeconds: g.timeUsedSeconds }
}

/**
 * The divider a change of goal makes, seen live: a new goal the user or the
 * agent set (active, nothing used yet: a goal restored with a session comes
 * paused or with tokens used), and the end of the same goal, completed, out
 * of budget or dropped.
 */
export function goalChange(prev: GoalState | null, next: GoalState | null): GoalMark | null {
  if (!next) return null
  const g = next.goal
  if (!prev || prev.goal.id !== g.id) return g.status === 'active' && g.tokensUsed === 0 ? markOf('set', g) : null
  if (prev.goal.status === g.status) return null
  if (g.status === 'complete' || g.status === 'budget-limited' || g.status === 'dropped') return markOf(g.status, g)
  return null
}

/** A goal as one of omp's session entries records it (EntrySummary.goal). */
export interface GoalRecord {
  objective: string
  status?: string
  tokensUsed: number
  tokenBudget?: number | null
  timeUsedSeconds: number
}

/** An entry of the active path, as far as goals go. */
export interface GoalEntry {
  type: string
  mode?: string
  goal?: GoalRecord | null
}

/**
 * The dividers a session's entries record along a path, oldest first, each
 * with the index of the entry it belongs after. omp writes a mode_change
 * with the goal at each of its changes ("goal", or "goal_paused"), then
 * "none" when it ends, followed by a goal-completed entry when completed;
 * a "none" without one is a drop.
 */
export function goalMarks(path: readonly GoalEntry[]): { at: number; mark: GoalMark }[] {
  const out: { at: number; mark: GoalMark }[] = []
  let prev: GoalRecord | null = null
  path.forEach((e, i) => {
    if (e.type === 'mode_change') {
      if ((e.mode === 'goal' || e.mode === 'goal_paused') && e.goal) {
        const g = e.goal
        if (!prev) out.push({ at: i, mark: recordMark('set', g) })
        else if (g.status === 'budget-limited' && prev.status !== 'budget-limited') out.push({ at: i, mark: recordMark('budget-limited', g) })
        prev = g
      } else if (prev) {
        const completed = path[i + 1]?.type === 'custom' && path[i + 1]?.goal
        if (!completed) out.push({ at: i, mark: recordMark('dropped', prev) })
        prev = null
      }
    } else if (e.type === 'custom' && e.goal) {
      out.push({ at: i, mark: recordMark('complete', e.goal) })
    }
  })
  return out
}

function recordMark(status: GoalMark['status'], g: GoalRecord): GoalMark {
  return { kind: 'goal', status, objective: g.objective, tokensUsed: g.tokensUsed, tokenBudget: g.tokenBudget, timeUsedSeconds: g.timeUsedSeconds }
}

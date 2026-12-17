// The agent's todo list (the `todo` tool): phases of tasks, kept by omp on the
// session branch. get_state's todoPhases is the source of truth; a finished
// todo call carries the whole new list, and set_todos replaces it.

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'abandoned'

export interface TodoTask {
  content: string
  status: TodoStatus
}

export interface TodoPhase {
  name: string
  tasks: TodoTask[]
}

const statuses: Record<string, true> = { pending: true, in_progress: true, completed: true, abandoned: true }

/** A list from omp (get_state, a tool result, set_todos), or [] for anything else. */
export function phasesFrom(raw: unknown): TodoPhase[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((p): p is { name?: unknown; tasks?: unknown } => !!p && typeof p === 'object')
    .map((p) => ({
      name: typeof p.name === 'string' ? p.name : '',
      tasks: (Array.isArray(p.tasks) ? p.tasks : [])
        .filter((t): t is { content: string; status?: unknown } => !!t && typeof t === 'object' && typeof t.content === 'string')
        .map((t) => ({ content: t.content, status: typeof t.status === 'string' && statuses[t.status] ? (t.status as TodoStatus) : 'pending' })),
    }))
}

/** The fields of an omp frame this module reads. */
interface Frame {
  type?: string
  toolName?: string
  isError?: boolean
  result?: { details?: { phases?: unknown } }
}

/**
 * What a frame means for the list: the new list when a todo call finished
 * with it, 'reload' when the list may have changed some other way, 'clear'
 * when omp says a finished list can go, undefined when the frame says
 * nothing about it.
 */
export function todoFrame(f: Frame): TodoPhase[] | 'reload' | 'clear' | undefined {
  if (f.type === 'tool_execution_end' && f.toolName === 'todo') {
    // A failed call leaves the list as it was; a view returns it unchanged.
    if (f.isError) return undefined
    const phases = f.result?.details?.phases
    return Array.isArray(phases) ? phasesFrom(phases) : 'reload'
  }
  if (f.type === 'todo_auto_clear') return 'clear'
  return undefined
}

export interface TodoProgress {
  done: number
  /** tasks not abandoned */
  total: number
}

export function progress(phases: TodoPhase[]): TodoProgress {
  let done = 0
  let total = 0
  for (const p of phases)
    for (const t of p.tasks) {
      if (t.status === 'abandoned') continue
      total++
      if (t.status === 'completed') done++
    }
  return { done, total }
}

export function taskCount(phases: TodoPhase[]): number {
  return phases.reduce((n, p) => n + p.tasks.length, 0)
}

/** The task the agent works on, with its phase. */
export function current(phases: TodoPhase[]): { phase: string; task: TodoTask } | undefined {
  for (const p of phases) {
    const task = p.tasks.find((t) => t.status === 'in_progress')
    if (task) return { phase: p.name, task }
  }
  return undefined
}

/** Every task is completed or abandoned: nothing left to do. */
export function closed(phases: TodoPhase[]): boolean {
  return phases.every((p) => p.tasks.every((t) => t.status === 'completed' || t.status === 'abandoned'))
}

/** Identifies a list's content, to tell whether it changed. */
export function snapshot(phases: TodoPhase[]): string {
  return JSON.stringify(phases)
}

/**
 * omp's invariant after every change: at most one task in progress, and
 * when none is, the first pending one starts.
 */
function normalize(phases: TodoPhase[]): TodoPhase[] {
  let active = false
  for (const p of phases)
    for (const t of p.tasks)
      if (t.status === 'in_progress') {
        if (active) t.status = 'pending'
        active = true
      }
  if (!active) {
    const first = phases.flatMap((p) => p.tasks).find((t) => t.status === 'pending')
    if (first) first.status = 'in_progress'
  }
  return phases
}

function copy(phases: TodoPhase[]): TodoPhase[] {
  return phases.map((p) => ({ name: p.name, tasks: p.tasks.map((t) => ({ ...t })) }))
}

/** The list with one task's status changed, for set_todos. */
export function withStatus(phases: TodoPhase[], phase: number, task: number, status: TodoStatus): TodoPhase[] {
  const next = copy(phases)
  const t = next[phase]?.tasks[task]
  if (!t) return next
  if (status === 'in_progress') for (const p of next) for (const o of p.tasks) if (o.status === 'in_progress') o.status = 'pending'
  t.status = status
  return normalize(next)
}

/**
 * The list with one task's text changed, for set_todos; undefined when the
 * text is empty or another task has it (omp finds tasks by their text).
 */
export function withContent(phases: TodoPhase[], phase: number, task: number, content: string): TodoPhase[] | undefined {
  const text = content.trim()
  if (!text) return undefined
  const clash = phases.some((p, pi) => p.tasks.some((t, ti) => t.content === text && !(pi === phase && ti === task)))
  if (clash) return undefined
  const next = copy(phases)
  const t = next[phase]?.tasks[task]
  if (!t) return undefined
  t.content = text
  return next
}

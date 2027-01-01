// omp's background jobs: what /jobs prints, and the message a finished one
// comes back to the agent with. omp has no event for a job.

/** A row of /jobs, in omp's order; indent is the width of what omp draws to its left, for the jobs of a subagent. */
export type JobRow =
  | {
      kind: 'job'
      indent: number
      id: string
      type: string
      status: string
      duration: string
      /** the subagent a task job runs, when the job's id is another */
      agent: string
      /** what the job is for, or its command; "" when omp gives only the id */
      label: string
    }
  | { kind: 'agent'; indent: number; id: string }

/** The jobs /jobs lists, and how many of them run. */
export type JobsList = { running: number; rows: JobRow[] }

/** /jobs, read: its list; or its text as it came, without jobs or when it is not the list pipa knows. */
export type JobsReport = JobsList | { text: string }

// What omp draws before a nested row: the lines of the levels above, then its branch.
const GUIDE = String.raw`(?:[│| ]*[├└|'\`+][─-]+ )?`
const JOB = new RegExp(String.raw`^(${GUIDE})\[([^\]\s]+)\] (\S+) \((\w+)\) — (\S+)(?: (.+))?$`)
const AGENT = new RegExp(String.raw`^(${GUIDE})(\S+)$`)

/**
 * Whether a tool's end says it left a job running: a command's & (backgroundJobs),
 * or the call itself gone to the background (async: a long bash, a task).
 */
export function startsJob(ev: { type?: string; result?: { details?: unknown } } | null | undefined): boolean {
  if (ev?.type !== 'tool_execution_end') return false
  const d = ev.result?.details as { backgroundJobs?: unknown; async?: { state?: unknown } } | null | undefined
  return (Array.isArray(d?.backgroundJobs) && d.backgroundJobs.length > 0) || d?.async?.state === 'running'
}

export function parseJobs(text: string): JobsReport {
  const raw = { text: text.trim() }
  const m = /^Background Jobs\nRunning: (\d+)\n+(`{3,})text\n([\s\S]*?)\n\2\s*$/.exec(raw.text)
  if (!m) return raw
  const rows: JobRow[] = []
  for (const line of m[3].split('\n')) {
    const job = JOB.exec(line)
    if (job) {
      const [, guide, id, type, status, duration, agent = ''] = job
      rows.push({ kind: 'job', indent: guide.length, id, type, status, duration, agent, label: '' })
      continue
    }
    const agent = AGENT.exec(line)
    if (agent) {
      rows.push({ kind: 'agent', indent: agent[1].length, id: agent[2] })
      continue
    }
    // Anything else is the label of the job above, under the same lines, set in by up to two columns more than it.
    const last = rows.at(-1)
    if (last?.kind !== 'job') return raw
    const label = line.replace(new RegExp(`^[│| ]{0,${last.indent + 2}}`), '')
    last.label = last.label ? `${last.label}\n${label}` : label
  }
  return rows.some((r) => r.kind === 'job') ? { running: Number(m[1]), rows } : raw
}

/** A /tan's job, whose id is not its agent's: omp labels it with the command. */
const isTan = (row: JobRow) => row.kind === 'job' && row.type === 'task' && row.label.startsWith('/tan ')

/**
 * The list without the jobs that run the subagents `known` names, or a /tan, which show
 * on their own. What one of them left running stays, under its name.
 */
export function withoutSubagents(list: JobsList, known: (id: string) => boolean): JobsList {
  const rows: JobRow[] = []
  let running = list.running
  // From the end: a row above keeps its place as a name only when something under it stayed.
  for (const row of list.rows.toReversed()) {
    const id = row.kind === 'agent' ? row.id : row.agent || row.id
    if (row.kind === 'job' && !(row.type === 'task' && known(id)) && !isTan(row)) {
      rows.push(row)
      continue
    }
    if (row.kind === 'job' && row.status === 'running') running--
    const under = rows.at(-1)
    if (under && under.indent > row.indent) rows.push({ kind: 'agent', indent: row.indent, id })
  }
  return { running, rows: rows.toReversed() }
}

/** The custom message omp gives the agent the results of finished jobs with. */
export const ASYNC_RESULT = 'async-result'

/** A finished job, as its result's message records it. */
export interface FinishedJob {
  id: string
  type: string
  status: string
  /** what it was for, its command, or its id */
  name: string
  exitCode?: number
  durationMs?: number
}

/** The part of a message an async-result is told by. */
interface ResultMessage {
  role?: string
  customType?: string
  details?: { jobs?: { jobId?: string; type?: string; status?: string; intent?: string; label?: string; exitCode?: number; durationMs?: number }[] }
}

/** The jobs an async-result message tells of; undefined for another message, or one without them. */
export function finishedJobs(m: ResultMessage | null | undefined): FinishedJob[] | undefined {
  const jobs = m?.role === 'custom' && m.customType === ASYNC_RESULT ? m.details?.jobs : undefined
  if (!Array.isArray(jobs) || !jobs.length) return undefined
  return jobs.map((j) => ({
    id: j.jobId ?? '',
    type: j.type ?? '',
    status: j.status ?? '',
    name: j.intent || j.label || j.jobId || '',
    exitCode: j.exitCode,
    durationMs: j.durationMs,
  }))
}

/** The jobs a result's card shows: a task's agents have the subagents panel. */
export function cardJobs(jobs: FinishedJob[]): FinishedJob[] {
  return jobs.filter((j) => j.type !== 'task')
}

/** An async-result's text without what omp wraps it in for the model. */
export function resultOf(content: string): string {
  return content
    .trim()
    .replace(/^<system-notice>\n/, '')
    .replace(/\n?<\/system-notice>$/, '')
    .replace(/^(?:Background job .* has completed\.|\d+ background jobs have completed\.) ?\n?Resume your work using the results? below\.\n+/, '')
    .trim()
}

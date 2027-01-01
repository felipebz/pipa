// omp's /tan: an agent in the background that starts on a copy of the
// conversation and never holds it. omp tells of one in custom messages: one as
// it starts, one the user sees as it ends, with its report, and one for the
// model only. During a reply omp keeps them all until its end: until then the
// agent's own events are all there is.

/** What omp calls the agent of a /tan. */
export const TAN = 'tan'
const DISPATCH = 'background-tan-dispatch'
const RESULT = 'tan-result'
/** What omp gives as the report of one that said nothing: cancelled, or its model failed, it is the same. */
const SILENT = '(no output)'

/** A /tan, as its card shows it. */
export interface TanRun {
  /** its agent's id */
  id: string
  /** what the user asked */
  work: string
  /** how it ended, once omp told */
  end?: { failed: boolean; report: string; durationMs?: number; cost?: number }
}

/** The part of a message a /tan is told by. */
interface TanMessage {
  role?: string
  customType?: string
  display?: boolean
  details?: unknown
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** What a message of omp's tells the user of a /tan; null for any other, the one for the model included. */
export function tanOf(m: TanMessage | null | undefined): TanRun | null {
  if (m?.role !== 'custom' || m.display === false || (m.customType !== DISPATCH && m.customType !== RESULT)) return null
  const d = (m.details ?? {}) as Record<string, unknown>
  if (typeof d.agentId !== 'string' || !d.agentId) return null
  const run: TanRun = { id: d.agentId, work: typeof d.work === 'string' ? d.work : '' }
  if (m.customType === DISPATCH) return run
  const report = typeof d.report === 'string' && d.report !== SILENT ? d.report : ''
  return { ...run, end: { failed: d.failed === true, report, durationMs: num(d.durationMs), cost: num(d.cost) } }
}

/** What a typed /tan asks for; "" for anything else. */
export function tanWork(typed: string): string {
  return /^\/tan(?:[\s:])([\s\S]*)$/.exec(typed.trim())?.[1].trim() ?? ''
}

/** Whether a command's output only says that a /tan started, which its card does. */
export const saysDispatched = (output: string) => /^Dispatched background tan \S+$/.test(output.trim())

/** Whether a command's output is a /tan's that failed to start: it comes at any time, past the answer to the command. */
export const saysFailed = (output: string) => output.startsWith('/tan failed: ')

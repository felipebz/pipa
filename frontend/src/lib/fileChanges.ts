// The files a shell command or an eval changed, which omp lists in its result (tools/file-changes.ts):
// each as the edit or write call that would have made the change, so its card is that of one.
import { isInside } from './paths'
import type { ToolRun } from './transcript'

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)

/** From this many files on, a command has one line for all, as in omp. */
export const BATCH_MIN = 10
/** The name of the run that stands for them all: one no tool can have. */
export const BATCH = '(changes)'

/** What a command's result says of the files it changed. */
interface Reported {
  changes?: unknown
  changesOmitted?: unknown
}

/** A path as shown: relative inside the folder, whole outside it. */
function shown(path: string, cwd: string): string {
  return cwd && isInside(path, cwd) ? path.slice(cwd.length).replace(/^[\\/]+/, '') : path
}

/** What an ended command says of the files it changed. */
function reported(run: ToolRun | undefined): Reported | undefined {
  if (!run || (run.name !== 'bash' && run.name !== 'eval') || (run.status !== 'done' && run.status !== 'error')) return undefined
  return isRec(run.result?.details) ? run.result.details : undefined
}

/** The fields of an edit's or a write's details that its card reads, those of the type they should be. */
function detailsOf(inner: unknown): Rec {
  if (!isRec(inner)) return {}
  const out: Rec = {}
  for (const k of ['diff', 'path', 'resolvedPath', 'sourcePath', 'move', 'op']) if (typeof inner[k] === 'string') out[k] = inner[k]
  if (inner.diffOmitted === true) out.diffOmitted = true
  return out
}

/** The files an ended command changed, each as the run of the edit or write that would have; what is not in the form known is left out. */
export function changeRuns(run: ToolRun | undefined, cwd = ''): ToolRun[] {
  const changes = reported(run)?.changes
  if (!Array.isArray(changes)) return []
  return changes.flatMap((c: unknown, i): ToolRun[] => {
    if (!isRec(c) || (c.tool !== 'edit' && c.tool !== 'write') || !isRec(c.args) || typeof c.args.path !== 'string' || !c.args.path) return []
    const details = detailsOf(c.inner)
    const args: Rec = { path: shown(c.args.path, cwd) }
    if (c.tool === 'write' && typeof c.args.content === 'string') args.content = c.args.content
    if (typeof details.move === 'string') args.rename = shown(details.move, cwd)
    return [{ id: `${run!.id}:change:${i}`, name: c.tool, args, status: 'done', result: { content: [], details } }]
  })
}

/** How many more files an ended command changed than omp lists. */
export function changesOmitted(run: ToolRun | undefined): number {
  const n = reported(run)?.changesOmitted
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
}

/** The cards below a command's: one for each file, or one for them all. */
export function changeCards(run: ToolRun | undefined, cwd = ''): ToolRun[] {
  const runs = changeRuns(run, cwd)
  return runs.length < BATCH_MIN ? runs : [{ id: `${run!.id}:changes`, name: BATCH, args: { changes: runs }, status: 'done' }]
}

/** What the session records of a command that ended in the background, whose own result is from before that. */
export interface JobChanges extends Reported {
  toolCallId: string
}

/** Gives each such command the files it changed; one still shown as running has ended. */
export function addJobChanges(tools: Record<string, ToolRun>, jobs: JobChanges[]) {
  for (const { toolCallId, changes, changesOmitted } of jobs) {
    const run = tools[toolCallId]
    const details = run?.result?.details
    if (!run?.result || details?.changes || details?.changesOmitted) continue
    run.result = { ...run.result, details: { ...details, changes, changesOmitted } }
    if (run.status === 'running') run.status = 'done'
  }
}

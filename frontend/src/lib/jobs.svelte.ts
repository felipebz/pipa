import type { CommandOutputs } from './commandOutput'
import { modesOf } from './context'
import { has, t } from './i18n.svelte'
import { parseJobs, withoutSubagents, type JobsList, type JobsReport } from './jobs'
import { within } from './within'

/** How often /jobs is read again with the panel closed, while jobs run: omp has no event for one. */
const FOLDED_POLL_MS = 10_000

/** A reading this fresh still says whether jobs run, for whoever is about to end their omp. */
const FRESH_MS = 2000

/** How long omp may take to list its jobs, and to cancel them, before it is ended without its answer. */
const LIST_WAIT_MS = 1500
const KILL_WAIT_MS = 2000

/** A job's status in words; one pipa does not know, as omp says it. */
export function jobStatus(status: string): string {
  const key = `jobs.status.${status}`
  return has(key) ? t(key) : status
}

/** What the jobs state reads from its tab. */
export type JobsDeps = {
  outputs: CommandOutputs
  /** the tab's session is closed, or has not started */
  closed: () => boolean
  /** the commands omp offers */
  commands: () => Parameters<typeof modesOf>[0]
  toast: (level: string, text: string) => void
  /** the tab's subagents: one in the background is a job of omp's too */
  agents: () => { readonly running: number; readonly awaited: number; has: (id: string) => boolean }
}

/**
 * omp's background jobs: whether the run waits for them, and /jobs. Jobs only
 * watched (a command's &) do not hold the run, so /jobs is read as the session
 * settles, and again while any runs, the agent at work or not; before that,
 * only while the panel is open.
 */
export class JobsState {
  /** the turn is over and only jobs can wake the agent again */
  waiting = $state(false)
  /** /jobs, last read */
  report = $state.raw<JobsReport | null>(null)
  /** the job being cancelled, by id, or "all" */
  killing = $state('')
  /** the session just settled and /jobs has not answered yet: jobs may run that no reading has shown */
  checking = $state(false)
  private opened = $state(false)
  private reading: Promise<void> | null = null
  /** a job started while a reading was under way, one that may be from before it */
  private again = false
  /** counts the stops, so a reading one overtook is dropped */
  private gone = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  /** when `check` last asked omp, answered or not */
  private checkedAt = 0

  constructor(private readonly d: JobsDeps) {}

  /** The panel above the composer is open: it reads /jobs at its own pace. */
  get open(): boolean {
    return this.opened
  }
  set open(open: boolean) {
    this.opened = open
    // Not at once: the panel folds as it leaves the page, where Svelte reads the state as it was before.
    queueMicrotask(() => this.schedule())
  }

  /** How many jobs run, once /jobs was read. */
  get running(): number {
    return this.report && 'rows' in this.report ? this.report.running : 0
  }

  /** The list without the subagents' own jobs, which have a box of their own; null when /jobs gave no list. */
  readonly others: JobsList | null = $derived.by(() => (this.report && 'rows' in this.report ? withoutSubagents(this.report, (id) => this.d.agents().has(id)) : null))

  /** How many run beside the subagents, which are told of apart. */
  get beside(): number {
    return this.others?.running ?? 0
  }

  /** Nothing but subagents runs, as far as the last reading says. */
  get onlyAgents(): boolean {
    if (this.others?.running) return false
    return this.d.agents().awaited > 0 || this.running > 0
  }

  /** The running ones of the list this session can cancel: what a subagent runs is its own. */
  get cancellable(): string[] {
    return this.others?.rows.flatMap((r) => (r.kind === 'job' && r.status === 'running' && !r.indent ? [r.id] : [])) ?? []
  }

  /** The agent goes on, or is done: a list without jobs running is out of date, the others are read again. */
  resumed() {
    this.waiting = false
    if (!this.opened && !this.running) this.report = null
  }

  /** The session settled: jobs that did not hold it may still run. */
  sessionSettled() {
    this.resumed()
    // An omp without the command would take it as a prompt.
    if (!modesOf(this.d.commands(), 'jobs')) return
    this.checking = true
    void this.load().finally(() => (this.checking = false))
  }

  /** A tool left a job running, the agent still at work: the list is read now, not when the session settles. */
  started() {
    if (!modesOf(this.d.commands(), 'jobs')) return
    if (this.reading) this.again = true
    void this.load()
  }

  /** The omp of the tab is gone, and its jobs with it: an answer still to come is not for the next one. */
  stop() {
    this.gone++
    this.again = false
    this.opened = false
    this.waiting = false
    this.report = null
    this.checkedAt = 0
    clearTimeout(this.timer)
  }

  /** Reads /jobs again; a read under way is the one. */
  load(): Promise<void> {
    if (this.d.closed()) return Promise.resolve()
    return (this.reading ??= this.read().finally(() => {
      this.reading = null
      if (this.again) {
        this.again = false
        void this.load()
      } else this.schedule()
    }))
  }

  private async read() {
    const gone = this.gone
    const text = await this.d.outputs.text('/jobs')
    if (gone !== this.gone) return
    this.report = text == null ? null : parseJobs(text)
  }

  private schedule() {
    clearTimeout(this.timer)
    if (this.running && !this.opened) this.timer = setTimeout(() => void this.load(), FOLDED_POLL_MS)
  }

  /** Cancels running jobs, or "all" of them, says what omp answered and reads the list again. */
  async kill(...targets: string[]) {
    if (this.d.closed() || this.killing || !targets.length) return
    this.killing = targets.length > 1 ? 'all' : targets[0]
    try {
      for (const target of targets) {
        const text = await this.d.outputs.text(`/jobs kill ${target}`)
        if (text) this.d.toast('info', text)
      }
      // A read sent before the cancel still has the job running.
      await this.reading
      await this.load()
    } finally {
      this.killing = ''
    }
  }

  /** Cancels every job of the list; one by one while subagents run, whom omp's "all" would stop too. */
  killAll(): Promise<void> {
    return this.d.agents().running ? this.kill(...this.cancellable) : this.kill('all')
  }

  /** How many jobs run, asked of omp when no fresh reading says: for whoever is about to end it. */
  async check(): Promise<number> {
    if (this.running || this.d.closed() || !modesOf(this.d.commands(), 'jobs')) return this.running
    if (Date.now() - this.checkedAt < FRESH_MS) return 0
    await within(this.load(), LIST_WAIT_MS)
    this.checkedAt = Date.now()
    return this.running
  }

  /**
   * Cancels every job before their omp ends: it leaves a command's & running
   * when it exits, where the next one neither lists nor cancels it. An omp
   * that does not answer is not waited for.
   */
  async endAll() {
    if (await this.check()) await within(this.d.outputs.text('/jobs kill all'), KILL_WAIT_MS)
  }
}

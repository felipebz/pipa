import type { CommandOutputs } from './commandOutput'
import { modesOf } from './context'
import { has, t } from './i18n.svelte'
import { parseJobs, type JobsReport } from './jobs'

/** How often /jobs is read again with the panel closed, while jobs run: omp has no event for one. */
const FOLDED_POLL_MS = 10_000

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
  /** counts the stops, so a reading one overtook is dropped */
  private gone = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private d: JobsDeps) {}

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

  /** The omp of the tab is gone, and its jobs with it: an answer still to come is not for the next one. */
  stop() {
    this.gone++
    this.opened = false
    this.waiting = false
    this.report = null
    clearTimeout(this.timer)
  }

  /** Reads /jobs again; a read under way is the one. */
  load(): Promise<void> {
    if (this.d.closed()) return Promise.resolve()
    return (this.reading ??= this.read().finally(() => {
      this.reading = null
      this.schedule()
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

  /** Cancels a running job, or "all" of them, says what omp answered and reads the list again. */
  async kill(target: string) {
    if (this.d.closed() || this.killing) return
    this.killing = target
    try {
      const text = await this.d.outputs.text(`/jobs kill ${target}`)
      if (text) this.d.toast('info', text)
      // A read sent before the cancel still has the job running.
      await this.reading
      await this.load()
    } finally {
      this.killing = ''
    }
  }
}

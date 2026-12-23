import type { CommandOutputs } from './commandOutput'
import type { modesOf } from './context'

/** What omp answered to a command, and whether that says it worked. */
export interface CommandResult {
  ok: boolean
  text: string
}

/** What a screen over omp's commands reads from its tab. */
export type ScreenDeps = {
  outputs: CommandOutputs
  /** the tab's session is closed, restarting or not started */
  closed: () => boolean
  /** the commands omp offers */
  commands: () => Parameters<typeof modesOf>[0]
  /** omp starts again on the session once the tab is free; endJobs: even with background jobs running, which end */
  reload: (endJobs: boolean) => void
  /** that restart is asked for and waits */
  reloading: () => boolean
}

/**
 * A screen over omp's own commands for something omp reads when it starts: the
 * MCP servers, the plugins. omp keeps them; the screen shows what its commands
 * print, and what changed there may only apply once omp starts again.
 */
export abstract class OmpScreen<D extends ScreenDeps = ScreenDeps> {
  /** the screen is open */
  open = $state(false)
  /** what it lists is being read */
  loading = $state(false)
  /** a command runs: the actions wait for it, as omp answers in order */
  busy = $state(false)
  /** something changed that the omp that is running does not have, or not all of it */
  changed = $state(false)

  constructor(protected d: D) {}

  /** omp offers its commands, and the tab can run them. */
  abstract available(): boolean

  /** Opens the screen clean: what the last opening showed is gone, and the lists are read again. */
  abstract show(): void

  hide() {
    this.open = false
  }

  /** omp is starting again: it reads them as they are. */
  started() {
    this.changed = false
  }

  /** Starts omp again on this conversation, when nothing runs, so it uses them as they are now; endJobs: the user agreed to end the jobs running. */
  applyNow(endJobs = false) {
    if (!this.changed || this.d.reloading()) return
    this.open = false
    this.d.reload(endJobs)
  }
}

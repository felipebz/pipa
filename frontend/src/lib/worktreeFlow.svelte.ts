import { tick } from 'svelte'
import { focusComposer } from './focus'
import type { TabState } from './tab.svelte'
import { addNote } from './transcript'
import type { Workspace } from './workspace.svelte'

/** What the worktree dialog is about, from its opening to the move. */
export type WorktreeAsk = {
  /** a new conversation in a worktree, or the one of the tab moved to one */
  kind: 'new' | 'move'
  /** the tab on show when it was asked */
  from: TabState
  /** the conversation /wt runs in: a new one opens with the first try, and the next ones use it */
  tab: TabState | null
  running: boolean
  /** omp has the command, which nothing takes back */
  sent: boolean
  /** why the last try failed, in omp's words */
  error: string
}

/** The two ways to a worktree without typing /wt: the dialog asks for the branch, and omp does the rest. */
export class WorktreeFlow {
  ask = $state<WorktreeAsk | null>(null)

  constructor(
    private workspace: Pick<Workspace, 'open' | 'close' | 'find' | 'activeId'>,
    /** a new conversation nobody used yet */
    private untouched: (tab: TabState) => boolean,
  ) {}

  start(kind: WorktreeAsk['kind'], from: TabState) {
    this.ask = { kind, from, tab: kind === 'move' ? from : null, running: false, sent: false, error: '' }
  }

  /** Runs /wt with what was typed; the dialog closes once the conversation is in the worktree. */
  async confirm(branch: string) {
    const a = this.ask
    if (!a || a.running) return
    a.running = true
    a.error = ''
    const { cwd, profile } = a.from
    a.tab ??= (await this.workspace.open(cwd, '', profile)) ?? null
    const tab = a.tab
    if (!tab) {
      // omp did not start: the window says why, with the way out it has for that.
      if (this.ask === a) this.ask = null
      return
    }
    // Cancelled while omp started.
    if (this.ask !== a) return this.discard(a)
    a.sent = true
    const error = await tab.toWorktree(branch)
    a.running = a.sent = false
    if (this.ask === a) {
      if (error !== null) {
        a.error = error
        return
      }
      this.ask = null
      if (a.kind === 'new') void tick().then(focusComposer)
    } else if (error !== null) {
      // The dialog was closed meanwhile.
      if (a.kind === 'new' && this.workspace.activeId === tab.id && this.untouched(tab)) {
        this.discard(a)
        a.from.toast('error', error)
      } else addNote(tab.transcript, 'error', error)
    }
  }

  /** The dialog closes. A new conversation left where it was goes too; what omp was already told to do goes on. */
  cancel() {
    const a = this.ask
    this.ask = null
    if (a && !a.running) this.discard(a)
  }

  /** Closes the conversation opened only for this, and the tab before it shows again. */
  private discard(a: WorktreeAsk) {
    if (a.kind !== 'new' || !a.tab) return
    if (this.workspace.activeId === a.tab.id && this.workspace.find(a.from.id)) this.workspace.activeId = a.from.id
    void this.workspace.close(a.tab.id, false)
  }
}

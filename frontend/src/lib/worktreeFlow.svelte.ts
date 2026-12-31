import { tick } from 'svelte'
import { errorText } from './bridge'
import { focusComposer } from './focus'
import { t } from './i18n.svelte'
import type { Lists } from './lists.svelte'
import { samePath } from './paths'
import type { Suggestion } from './suggestions'
import type { TabState } from './tab.svelte'
import { addNote } from './transcript'
import type { Workspace } from './workspace.svelte'

/** What the worktree dialog is about, from its opening to the move. */
export type WorktreeAsk = {
  /** a new conversation in a worktree, or the one of the tab moved to one */
  kind: 'new' | 'move'
  /** moving: a copy of the conversation goes, and the tab's stays */
  copy: boolean
  /** a new one: what the agent suggested it for */
  suggestion: Suggestion | null
  /** the tab on show when it was asked */
  from: TabState
  /** the conversation opened for this, a new one or the copy: with the first try, and the next ones use it */
  tab: TabState | null
  /** the copy, as it was made */
  made: { file: string; turns: number } | null
  running: boolean
  /** omp has the command, which nothing takes back */
  sent: boolean
  /** why the last try failed, in omp's words */
  error: string
}

const turns = (tab: TabState) => tab.transcript.messages.filter((m) => m.role === 'user' || m.role === 'assistant').length

/** Why the conversation cannot be copied now, or null: one copied already does not matter. */
export const copyBlock = (a: WorktreeAsk): string | null => (a.tab ? null : a.from.branchBlock)

/** The ways to a worktree without typing /wt: the dialog asks for the branch, and omp does the rest. */
export class WorktreeFlow {
  ask = $state<WorktreeAsk | null>(null)

  constructor(
    private readonly workspace: Pick<Workspace, 'open' | 'openCopy' | 'close' | 'find' | 'activeId'>,
    /** a new conversation nobody used yet */
    private readonly untouched: (tab: TabState) => boolean,
    private readonly lists: Pick<Lists, 'canTrash' | 'deleteSession'>,
  ) {}

  start(kind: WorktreeAsk['kind'], from: TabState, suggestion: Suggestion | null = null) {
    this.ask = { kind, copy: false, suggestion, from, tab: null, made: null, running: false, sent: false, error: '' }
  }

  /** Runs /wt with what was typed; the dialog closes once the conversation is in the worktree. */
  async confirm(branch: string) {
    const a = this.ask
    if (!a || a.running || (a.copy && copyBlock(a))) return
    a.running = true
    a.error = ''
    const opens = a.kind === 'new' || a.copy
    if (opens && !a.tab && !(await this.open(a))) return
    // Cancelled before omp was told anything.
    if (this.ask !== a) return void this.discard(a)
    const tab = a.tab ?? a.from
    a.sent = true
    const error = await tab.toWorktree(branch)
    a.running = a.sent = false
    if (error === null && a.suggestion) tab.takeSuggestion(a.suggestion)
    if (this.ask === a) {
      if (error !== null) {
        a.error = error
        return
      }
      this.ask = null
      if (opens) void tick().then(focusComposer)
    } else if (error !== null) {
      // The dialog was closed meanwhile.
      if (a.kind === 'new' && this.workspace.activeId === tab.id && this.untouched(tab)) {
        void this.discard(a)
        a.from.toast('error', error)
      } else addNote(tab.transcript, 'error', error)
    }
  }

  /** Opens the conversation /wt runs in; false when there is none, which is said. */
  private async open(a: WorktreeAsk): Promise<boolean> {
    if (a.copy) {
      const copy = await a.from.forkHere()
      if (typeof copy === 'string') {
        a.running = false
        if (this.ask === a) a.error = copy
        else a.from.toast('error', copy)
        return false
      }
      a.made = { file: copy.file, turns: 0 }
      // Cancelled meanwhile: the copy goes without being opened.
      if (this.ask === a) a.tab = (await this.workspace.openCopy(a.from, copy)) ?? null
      if (a.tab) a.made.turns = turns(a.tab)
    } else a.tab = (await this.workspace.open(a.from.cwd, '', a.from.profile, a.suggestion ? (a.from.approval.info.own ?? '') : '')) ?? null
    if (a.tab) return true
    // omp did not start: the window says why, with the way out it has for that.
    if (this.ask === a) this.ask = null
    void this.discard(a)
    return false
  }

  /** The dialog closes. A conversation opened for it and left where it was goes too; what omp was already told to do goes on. */
  cancel() {
    const a = this.ask
    this.ask = null
    if (a && !a.running) void this.discard(a)
  }

  /** Closes the conversation opened only for this, and the tab before it shows again; a copy's file goes to the trash. */
  private async discard(a: WorktreeAsk) {
    const { tab, made, from } = a
    // Used, it is the user's.
    if (made && tab && (tab.closeRisks.length || turns(tab) !== made.turns)) return
    // omp goes on in another file when it finds this one taken: then it is not only the dialog's.
    const elsewhere = !!made && !!tab && !samePath(tab.localSession, made.file)
    if (tab) {
      if (this.workspace.activeId === tab.id && this.workspace.find(from.id)) this.workspace.activeId = from.id
      await this.workspace.close(tab.id, false)
    }
    if (!made) return
    if (elsewhere) return from.toast('warning', t('worktree.copyKept', { error: t('worktree.copyElsewhere') }))
    try {
      // A system that cannot say is asked for the trash, as in the sidebar: failing there loses nothing.
      if (await this.lists.canTrash(made).catch(() => true)) await this.lists.deleteSession(made, false)
      else from.toast('warning', t('worktree.noTrash'))
    } catch (e) {
      from.toast('error', t('worktree.copyKept', { error: errorText(e) }))
    }
  }
}

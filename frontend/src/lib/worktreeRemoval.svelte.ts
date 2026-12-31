import { tick } from 'svelte'
import { errorText, svc, type WorktreeRemoval as Removal, type WorktreeState } from './bridge'
import { focusComposer } from './focus'
import { folderErrorText } from './folderError'
import { t, tn } from './i18n.svelte'
import type { TabState } from './tab.svelte'
import { addNote } from './transcript'

/** What the dialog that removes a worktree is about. */
export type RemovalAsk = {
  tab: TabState
  /** the worktree, as last read: what the user agrees to remove */
  state: WorktreeState | null
  checking: boolean
  running: boolean
  /** it was another one when the user confirmed: this one shows since */
  changed: boolean
  /** why it could not be read, or the conversation did not move */
  error: string
}

/** Removes the worktree a conversation works in: the Go side looks, moves the conversation out and has git remove it. */
export class WorktreeRemoval {
  ask = $state<RemovalAsk | null>(null)

  constructor(
    private readonly tabs: () => TabState[],
    /** the conversation is in another folder: the lists read theirs again */
    private readonly refreshLists: () => void,
  ) {}

  start(tab: TabState) {
    this.ask = { tab, state: null, checking: false, running: false, changed: false, error: '' }
    void this.check()
  }

  /** The tabs that have not started, which the Go side does not know. */
  private waiting() {
    return this.tabs()
      .filter((x) => x.dormant && !x.host)
      .map((x) => ({ id: x.id, cwd: x.cwd }))
  }

  /** The names of the other tabs open in the worktree. */
  names(a: RemovalAsk): string[] {
    return (a.state?.tabs ?? []).map((id) => this.tabs().find((x) => x.id === id)?.label ?? id)
  }

  /** What goes on in the tab, in words. */
  work(a: RemovalAsk): string[] {
    const risks = a.tab.closeRisks.filter((r) => r !== 'draft')
    if (!risks.length && (!a.tab.free || a.state?.busy)) return [t('removal.work.other')]
    return risks.map((r) => (r === 'jobs' ? tn('removal.work.jobs', a.tab.jobs.running) : t(`removal.work.${r}`)))
  }

  blocked(a: RemovalAsk): boolean {
    const s = a.state
    if (!s) return true
    const w = s.tree
    return !!(w.changed.count || w.hidden.count || w.detached || w.locked || w.submodules || w.inner?.length || s.tabs?.length || this.work(a).length)
  }

  /** Reads the worktree again. */
  async check() {
    const a = this.ask
    if (!a || a.checking || a.running) return
    a.checking = true
    a.changed = false
    a.error = ''
    try {
      await a.tab.jobs.check()
      a.state = await svc.Worktree(a.tab.id, this.waiting())
    } catch (e) {
      a.state = null
      a.error = folderErrorText(errorText(e), a.tab.cwd)
    }
    a.checking = false
  }

  async confirm() {
    const a = this.ask
    if (!a?.state || a.running || a.checking || this.blocked(a)) return
    a.running = true
    a.changed = false
    a.error = ''
    a.tab.held++
    let r: Removal
    try {
      r = await svc.RemoveWorktree(a.tab.id, a.state.tree.print, this.waiting()).finally(() => a.tab.held--)
    } catch (e) {
      a.running = false
      a.error = t('removal.notMoved', { error: errorText(e) })
      if (this.ask !== a) addNote(a.tab.transcript, 'error', a.error)
      return
    }
    if (r.state) {
      a.running = false
      a.state = r.state
      a.changed = true
      if (this.ask !== a) a.tab.toast('warning', t('removal.changedClosed'))
      return
    }
    await a.tab.broughtTo(r.cwd)
    a.running = false
    this.refreshLists()
    for (const w of r.warnings ?? []) addNote(a.tab.transcript, 'command', w)
    const root = a.state.tree.root
    if (r.error) {
      const remains = r.listed ? 'removal.kept' : 'removal.partly'
      const said = t(r.left ? remains : 'removal.failed', { path: r.left || root })
      addNote(a.tab.transcript, 'error', `${said}\n\n${r.error}`)
    } else a.tab.toast('info', t('removal.done', { path: root, branch: a.state.tree.branch }))
    if (this.ask !== a) return
    this.ask = null
    void tick().then(focusComposer)
  }

  /** The dialog closes; what was confirmed goes on. */
  cancel() {
    this.ask = null
  }
}

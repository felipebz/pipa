import { untrack } from 'svelte'
import { appToasts } from './appToasts.svelte'
import { errorText, svc, type DroppedTab, type HostSessions, type TabInfo } from './bridge'
import { t } from './i18n.svelte'
import { basename, samePath } from './paths'
import { noModel } from './noModel'
import { hostError, hostErrorText, unsure } from './hostError'
import { folderErrorText, folderGone } from './folderError'
import type { Stranded } from './elsewhere.svelte'
import { TabState, reloadFreeTabs, type SessionCopy } from './tab.svelte'
import { closedTab, dormantTab, dormantTabs, reopenedTab, snapshot, type ClosedTab } from './restore'
import type { AttentionEvent } from './attention'
import type { Suggestion } from './suggestions'
import { prefs } from './prefs.svelte'
import { Sleeper } from './sleep.svelte'

/** What the workspace asks of the app. */
export type WorkspaceDeps = {
  /** an event of a tab that needs you; the app decides where it shows */
  onAttention: (tab: TabState, e: AttentionEvent) => void
  /** an open goes ahead: the folder's conversations, if they show, make way for the tab */
  leaveChooser: () => void
  /** what went wrong opening a tab, said in the window and on the tab on show; "" as an open starts */
  report: (error: string) => void
  /** a new conversation nobody used yet: a saved one opened now takes its place */
  untouched: (tab: TabState) => boolean
  /** the title the list knows for a saved conversation, for the opening screen */
  knownTitle: (sessionFile: string) => string | undefined
  /** a conversation's folder is gone: the one the user says it goes on in, null for none */
  elsewhere: (s: Stranded) => Promise<string | null>
  /** the conversations changed: the lists read them again */
  refreshLists: () => void
}

/** How long a tab that sleeps has to wake for what is scheduled in it. */
const WAKE_WAIT_MS = 120_000

type HostSession = NonNullable<HostSessions['sessions']>[number]
const titleOf = (s: HostSession) => s.title || s.preview

/** A tab being opened: omp starting and, for a saved conversation, reading it. */
// A tab connecting again (`tab`) shows it itself; `wakes` is the reopened tab that starts.
export type Opening = { cwd: string; file: string; title: string; host: string; tab?: string; wakes?: string }

/**
 * The open tabs and which one shows, the frames for them, and their saving:
 * after each change, for the next start to reopen them, not only at exit,
 * which a crash or a shutdown skips. Made while a component starts: its
 * effects live as long as it does.
 */
export class Workspace {
  tabs = $state<TabState[]>([])
  activeId = $state<string | null>(null)
  readonly active = $derived(this.tabs.find((t) => t.id === this.activeId))
  /** the saved tabs are back in the window: saving before would forget them */
  restored = $state(false)
  /** what went wrong bringing back the last run's tabs, said once a tab shows */
  restoreNotice = $state('')
  private savedTabs = ''
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  // Frames for tabs that are still opening are held until the tab exists.
  private readonly pending = new Map<string, any[]>()
  /** settles when the last run's tabs are back, and the folders of the command line open */
  private restoring: Promise<void> = Promise.resolve()
  /** the tab being opened */
  opening = $state<Opening | null>(null)
  /** the conversations of the folder being opened on another machine, while the user has not said which to open */
  choosing = $state<HostSessions | null>(null)
  /** settles when the open under way ends: an open asked for meanwhile waits for it */
  private openEnded: Promise<void> = Promise.resolve()
  private endOpen = () => {}
  /** why a reopened tab failed to start, by tab id: it waits for a retry */
  wakeFailed = $state<Record<string, string>>({})
  /** the reopened tabs that failed because their folder is gone, by tab id */
  wakeGone = $state<Record<string, boolean>>({})
  /** the reopened tabs whose omp before may go on there, by tab id: they open all the same only if told to */
  wakeUnsure = $state<Record<string, boolean>>({})
  /** the reopened tabs whose omp starts behind the tab on show, for what is scheduled in them, by tab id */
  private behind = $state<Record<string, boolean>>({})
  /** those starts, by the conversation's file: another omp on it meanwhile would split it */
  private readonly behindOn = new Map<string, Promise<unknown>>()
  /** the id each reopened tab got as it started */
  private readonly became = new Map<string, string>()
  /** the open that failed for want of a model to start omp with: it runs again once an account is logged in */
  failedOpen = $state<{ cwd: string; file: string; profile: string; approval: string; to: string } | null>(null)
  /** the tabs closed in this run, the last one last, for Ctrl+Shift+T */
  private readonly closedTabs: ClosedTab[] = []
  private reopened = 0

  constructor(private readonly d: WorkspaceDeps) {
    $effect(() => {
      const data = JSON.stringify(snapshot(this.tabs, this.activeId))
      if (!this.restored || data === this.savedTabs) return
      clearTimeout(this.saveTimer)
      this.saveTimer = setTimeout(() => void this.save(), 500)
      return () => clearTimeout(this.saveTimer)
    })
    // Each tab whose profile's credentials changed, or whose omp was updated,
    // starts omp again on its session once nothing runs in it: a reply in
    // progress would be lost.
    $effect(() => reloadFreeTabs(this.tabs))
    // A reopened tab starts its omp the first time it shows; one on another
    // machine waits for the user to connect.
    $effect(() => {
      const tab = this.active
      if (tab?.dormant && !tab.host && !this.opening && !this.wakeFailed[tab.id] && !this.behind[tab.id]) untrack(() => void this.wake(tab))
    })
    new Sleeper({ tabs: () => this.tabs, active: () => this.active, after: () => prefs.sleepAfter, sleep: (id) => svc.SleepTab(id) })
    $effect(() => {
      const tab = this.active
      if (tab?.sleeping) untrack(() => void tab.wake())
    })
  }

  /** The tab of an id, or the one a reopened tab of that id became as it started. */
  find(id: string): TabState | undefined {
    const now = this.became.get(id) ?? id
    return this.tabs.find((t) => t.id === now)
  }

  private isOpen(id: string): boolean {
    const now = this.became.get(id) ?? id
    return this.tabs.some((t) => t.id === now)
  }

  /**
   * Why a tab has no omp until it shows, or until the user connects it, for the
   * sidebar's mark; null for one that has it, starts it or failed to.
   */
  resting(tab: TabState): 'asleep' | 'notConnected' | null {
    if (tab.sleeping) return 'asleep'
    if (!tab.dormant || this.wakeFailed[tab.id] || this.starts(tab)) return null
    return tab.host ? 'notConnected' : 'asleep'
  }

  /**
   * The tool approval mode of a profile may have changed (its config was
   * written): each started tab of it reads its own again, but for one that
   * already did.
   */
  readApproval(profile: string, but?: TabState) {
    // The config written is this machine's: a tab on another one has its own.
    for (const t of this.tabs) if (!t.host && t.profile === profile && t !== but && !t.dormant && !t.sleeping) void t.approval.load()
  }

  /** A tab's frames; held for a tab still opening. */
  route(id: string, frames: any[]) {
    const tab = this.find(id)
    if (!tab) {
      this.pending.set(id, [...(this.pending.get(id) ?? []), ...frames])
      return
    }
    for (const f of frames) tab.handle(f)
  }

  /** A tab for a started omp, given the frames that came before it. */
  adopt(r: TabInfo): TabState {
    const tab = new TabState(r.id, r.cwd, r.state, r.profile, r.host, r.accounts)
    tab.onAttention = (e) => this.d.onAttention(tab, e)
    for (const f of this.pending.get(r.id) ?? []) tab.handle(f)
    this.pending.delete(r.id)
    void tab.approval.load()
    void tab.loadCommands()
    return tab
  }

  async save() {
    clearTimeout(this.saveTimer)
    const data = snapshot(this.tabs, this.activeId)
    const text = JSON.stringify(data)
    if (!this.restored || text === this.savedTabs) return
    this.savedTabs = text
    try {
      await svc.SaveTabs(data)
    } catch {
      this.savedTabs = ''
    }
  }

  /**
   * Puts back the tabs open at the last exit, each in its place but none
   * started: the one on show starts now, the others when they first show.
   * Folders on the command line open after them.
   */
  restore(): Promise<void> {
    this.restoring = this.bringBack()
    return this.restoring
  }

  private async bringBack() {
    let failure = ''
    const r = await svc.RestoreTabs().catch((e) => ((failure = errorText(e)), null))
    const saved = r ? dormantTabs(r) : []
    this.tabs.push(...saved)
    const folders = (await svc.StartupFolders()) ?? []
    if (!folders.length && r && r.active >= 0) this.activeId = saved[r.active]?.id ?? null
    if (failure) this.restoreNotice = t('restore.unreadable', { error: failure })
    else if (r?.dropped?.length) this.restoreNotice = t('restore.dropped', { tabs: r.dropped.map(droppedText).join('; ') })
    // Saved tabs that could not be read are written over only once something changes after
    // the start (an open, a close, a tab switch): not with an empty list, nor with what the start opened.
    if (!failure) this.restored = true
    for (const dir of folders) await this.open(dir, '', await svc.FolderProfile(dir))
    if (failure) {
      this.savedTabs = JSON.stringify(snapshot(this.tabs, this.activeId))
      this.restored = true
    }
  }

  /** Opens the folders of a later launch, after the last run's tabs. */
  async openLaunched() {
    await this.restoring.catch(() => {})
    for (const dir of (await svc.StartupFolders()) ?? []) await this.open(dir, '', await svc.FolderProfile(dir))
  }

  /** Shows a tab is opening; an open asked for meanwhile waits for endOpening. */
  private startOpening(o: Opening) {
    this.opening = o
    this.openEnded = new Promise((resolve) => (this.endOpen = resolve))
  }

  /** Waits for the open under way, if any; one that waits for the user to choose a conversation is given up. */
  private async free() {
    while (this.opening) {
      this.leaveChoice()
      await this.openEnded
    }
  }

  /** The user goes elsewhere while a folder on another machine shows its conversations: the connection ends. */
  leaveChoice() {
    if (!this.choosing) return
    this.choosing = null
    void svc.CancelOpen()
  }

  private endOpening() {
    this.choosing = null
    this.opening = null
    this.endOpen()
  }

  /** What the window waits for, over the tab on show. */
  get shownOpening(): Opening | null {
    if (this.opening) return this.opening.tab ? null : this.opening
    const tab = this.active
    return tab?.dormant && this.behind[tab.id] ? { cwd: tab.cwd, file: tab.localSession, title: tab.title, host: '' } : null
  }

  /** Whether the omp of a tab that rests is being started. */
  starts(tab: TabState): boolean {
    return tab.waking || !!this.behind[tab.id] || this.opening?.wakes === tab.id
  }

  /**
   * Starts the omp of a tab of this machine that rests without showing the tab,
   * nor keeping the user from opening others. Gives why it did not start, '' when
   * it did or the tab is gone.
   */
  async wakeBehind(tab: TabState): Promise<string> {
    if (tab.asleep) {
      const file = tab.localSession
      const up = await Promise.race([tab.ready(), new Promise<false>((r) => setTimeout(() => r(false), WAKE_WAIT_MS))])
      if (!up) return this.isOpen(tab.id) ? tab.closed || t('notify.stopped') : ''
      await tab.checkSplit(file)
      return ''
    }
    if (!tab.dormant || tab.host || this.starts(tab)) return ''
    this.retryWake(tab)
    this.behind = { ...this.behind, [tab.id]: true }
    const { cwd, session = '' } = tab.dormant
    try {
      const starting = this.start(tab)
      this.behindOn.set(session, starting)
      const woken = await starting
      if (!woken) return this.wakeFailed[tab.id] ?? ''
      await woken.checkSplit(session, cwd)
      return ''
    } finally {
      this.behindOn.delete(session)
      const { [tab.id]: _, ...rest } = this.behind
      this.behind = rest
    }
  }

  /** Starts the omp of a reopened tab, over the tab on show, while no other opens. */
  private async wake(tab: TabState, anyway = false, to = '') {
    const s = tab.dormant!
    this.startOpening({ cwd: to || s.cwd, file: s.session ?? '', title: tab.title, host: tab.host, wakes: tab.id })
    try {
      // The tab closed as it started behind, and reopened.
      await this.behindOn.get(s.session ?? '')
      await this.start(tab, anyway, to)
    } finally {
      this.endOpening()
    }
  }

  /** Starts the omp of a reopened tab, with what it had: its session, profile and own approval mode. to: in this folder, as its own is gone. Gives the tab it is then, if it is one. */
  private async start(tab: TabState, anyway = false, to = ''): Promise<TabState | undefined> {
    const s = tab.dormant!
    try {
      const r = to
        ? await svc.ContinueSession(to, s.session ?? '', s.profile, s.approval ?? '')
        : await svc.OpenTab(s.cwd, s.session ?? '', s.profile, s.approval ?? '', s.host ?? '', s.accounts ?? '', anyway)
      const woken = this.adopt(r)
      woken.side = tab.side
      woken.draft.copyFrom(tab.draft)
      woken.suggested = tab.suggested
      woken.attention = tab.attention
      woken.told = tab.told
      const i = this.tabs.findIndex((x) => x.id === tab.id)
      if (i < 0) {
        // Closed while it started. Until its omp ends, it has the conversation.
        await svc.CloseTab(r.id)
        return
      }
      // Said before it shows: what waits for the tab to be free waits for this too.
      woken.loading = !!s.session
      this.became.set(tab.id, woken.id)
      this.tabs[i] = woken
      if (this.activeId === tab.id) this.activeId = woken.id
      void woken.checkSplit(s.session ?? '', s.cwd)
      if (s.session) {
        await woken.keepEdit()
        await woken.loadHistory()
        woken.noteReopened()
        woken.noteMoveLost(r.moveLost)
        woken.notePlanLost(r.planLost)
      } else void woken.refresh()
      return woken
    } catch (e) {
      const raw = errorText(e)
      this.wakeUnsure = { ...this.wakeUnsure, [tab.id]: unsure(raw) }
      // Whatever went wrong in another folder, its own is still gone.
      this.wakeGone = { ...this.wakeGone, [tab.id]: !!to || (!tab.host && folderGone(raw)) }
      this.wakeFailed = { ...this.wakeFailed, [tab.id]: tab.host ? hostErrorText(raw, tab.host, s.cwd) : folderErrorText(raw, to || s.cwd) }
    } finally {
      this.d.refreshLists()
    }
  }

  retryWake(tab: TabState) {
    const { [tab.id]: _, ...rest } = this.wakeFailed
    this.wakeFailed = rest
  }

  /** A tab of this machine that stopped, or did not start, because its folder is gone goes on in the one the user says. */
  async goElsewhere(tab: TabState) {
    const to = await this.d.elsewhere({ dir: tab.cwd, file: tab.localSession })
    if (!to) return
    await this.free()
    if (!this.isOpen(tab.id)) return
    if (tab.dormant) await this.wake(tab, false, to)
    else if (tab.closed) await tab.continueIn(to)
  }

  /** Connects a reopened tab to its machine: the user asked. anyway: even if the omp before may go on there. */
  async connect(tab: TabState, anyway = false) {
    await this.free()
    if (!tab.dormant || !this.isOpen(tab.id)) return
    this.retryWake(tab)
    await this.wake(tab, anyway)
  }

  /** Connects a tab again whose connection was lost, with what it shows; anyway is as in connect. */
  async reconnect(tab: TabState, anyway = false) {
    if (tab.reconnecting) return
    tab.reconnecting = true
    await this.free()
    let opening = false
    try {
      if (!tab.closed || !this.isOpen(tab.id)) return
      this.startOpening({ cwd: tab.cwd, file: '', title: tab.title, host: tab.host, tab: tab.id })
      opening = true
      await svc.ReconnectTab(tab.id, tab.accounts, anyway)
    } catch (e) {
      tab.onReconnectFailed(errorText(e))
    } finally {
      tab.reconnecting = false
      if (opening) this.endOpening()
    }
  }

  /**
   * An account of this profile is logged in: what failed for want of a model
   * starts again, the reopened tabs that did not wake and the open that did not
   * make a tab. The accounts are this machine's, and so are those.
   */
  retryNoModel(profile: string) {
    for (const tab of this.tabs) {
      if (tab.dormant && !tab.host && tab.dormant.profile === profile && noModel(this.wakeFailed[tab.id] ?? '')) this.retryWake(tab)
    }
    const f = this.failedOpen
    if (f?.profile === profile) {
      this.failedOpen = null
      this.d.report('')
      void this.open(f.cwd, f.file, f.profile, f.approval, '', '', '', f.to)
    }
  }

  /**
   * approval: the tab's own mode ("" lets Go use the one chosen for the conversation before, else the profile's).
   * host: the machine it is on, '' for this one; accounts: those it uses there (lib/lent).
   * planLost: why plan mode, on where the conversation was copied from, is not on in it.
   * to: the folder a conversation goes on in, cwd being gone; without it the user is asked for one.
   * Gives the tab opened, if one was.
   */
  async open(cwd: string, sessionFile = '', profile = '', approval = '', host = '', accounts = '', planLost = '', to = ''): Promise<TabState | undefined> {
    // One open at a time: one asked for meanwhile (Ctrl+T while a tab starts) runs after it.
    await this.free()
    this.d.leaveChooser()
    const existing = sessionFile && this.tabs.find((t) => t.host === host && t.state?.sessionFile === sessionFile)
    if (existing) {
      this.activeId = existing.id
      return
    }
    // A past conversation opened over a new one nobody used yet takes its place. Decided
    // now: the draft in the composer is the active tab's until the new tab shows.
    const prev = this.active
    const replace = !!sessionFile && !!prev && !prev.dormant && this.d.untouched(prev)
    this.startOpening({ cwd: to || cwd, file: sessionFile, title: (sessionFile && this.d.knownTitle(sessionFile)) || basename(cwd), host })
    this.d.report('')
    let stranded = false
    try {
      if (!host) await this.behindOn.get(sessionFile)
      const r = to ? await svc.ContinueSession(to, sessionFile, profile, approval) : await svc.OpenTab(cwd, sessionFile, profile, approval, host, accounts, false)
      const shown = this.show(r, !!sessionFile, replace ? prev : undefined, planLost)
      void this.find(r.id)?.checkSplit(sessionFile, cwd)
      const tab = await shown
      this.failedOpen = null
      return tab
    } catch (e) {
      const raw = errorText(e)
      // Given up by the user: nothing to say.
      if (hostError(raw)?.reason === 'cancelled') return
      const error = host ? hostErrorText(raw, host, cwd) : folderErrorText(raw, to || cwd)
      this.failedOpen = noModel(error) && !host ? { cwd, file: sessionFile, profile, approval, to } : null
      stranded = !!sessionFile && !host && !to && folderGone(raw)
      if (!stranded) this.d.report(error)
    } finally {
      this.endOpening()
      this.d.refreshLists()
    }
    if (!stranded) return
    const chosen = await this.d.elsewhere({ dir: cwd, file: sessionFile })
    if (chosen) return this.open(cwd, sessionFile, profile, approval, host, accounts, planLost, chosen)
  }

  /** Opens a copy of a tab's conversation beside it, in the tool approval mode chosen in that tab. */
  openCopy(of: TabState, copy: SessionCopy) {
    return this.open(of.cwd, copy.file, of.profile, of.approval.info.own ?? '', of.host, of.accounts, copy.planLost)
  }

  /** Opens a conversation the agent of a tab suggested, as that tab is, with the prompt in the composer: the user sends it. */
  async openSuggested(from: TabState, s: Suggestion) {
    const tab = await this.open(from.cwd, '', from.profile, from.approval.info.own ?? '')
    tab?.takeSuggestion(s)
  }

  /** Shows the tab of r, just opened, with what a conversation has of before; it takes the place of prev in the same folder. */
  private async show(r: TabInfo, history: boolean, prev?: TabState, planLost = ''): Promise<TabState> {
    const tab = this.adopt(r)
    this.tabs.push(tab)
    this.activeId = tab.id
    if (history) {
      await tab.loadHistory()
      tab.noteReopened()
      tab.noteMoveLost(r.moveLost)
      tab.notePlanLost(r.planLost || (tab.state?.planModeEnabled ? '' : planLost))
    } else void tab.refresh()
    if (prev && prev.host === tab.host && samePath(prev.cwd, tab.cwd)) void this.close(prev.id, false)
    return tab
  }

  /**
   * Opens a folder on another machine: once connected, its conversations show (choosing) for the user to say
   * which to open (choose), unless it has none. All over one connection, which may have cost a password.
   */
  async openHostFolder(cwd: string, profile: string, host: string, accounts: string) {
    await this.free()
    this.d.leaveChooser()
    this.chosen = null
    const prev = this.active
    const replace = !!prev && !prev.dormant && this.d.untouched(prev)
    this.startOpening({ cwd, file: '', title: basename(cwd), host })
    this.d.report('')
    try {
      const r = await svc.OpenHostFolder(cwd, profile, host, accounts)
      await this.show(r, !!this.chosen, this.chosen && replace ? prev : undefined)
    } catch (e) {
      const raw = errorText(e)
      if (hostError(raw)?.reason === 'cancelled') return
      const s = this.chosen as HostSession | null
      const error = hostErrorText(raw, host, cwd)
      if (s && unsure(raw)) {
        // The omp before may go on with it: a tab waits with why, and with the choice to open it all the same.
        const tab = dormantTab({ host, accounts, cwd, profile, session: s.file, title: titleOf(s), approval: '', panel: '' }, `unsure-${++this.reopened}`)
        this.wakeUnsure = { ...this.wakeUnsure, [tab.id]: true }
        this.wakeFailed = { ...this.wakeFailed, [tab.id]: error }
        this.tabs.push(tab)
        this.activeId = tab.id
      } else this.d.report(error)
    } finally {
      this.endOpening()
      this.d.refreshLists()
    }
  }

  /** The conversation chosen on another machine, null for a new one. */
  private chosen: HostSession | null = null

  /** Opens one of the conversations of choosing, or a new one for null; a copy of one another omp has open. */
  choose(s: HostSession | null) {
    const l = this.choosing
    if (!l || !this.opening) return
    // One with a tab here is shown.
    const existing = s && this.tabs.find((t) => t.host === l.host && t.state?.sessionFile === s.file)
    if (existing) {
      this.leaveChoice()
      this.activeId = existing.id
      return
    }
    this.chosen = s
    this.choosing = null
    this.opening = { ...this.opening, file: s?.file ?? '', title: s ? titleOf(s) : this.opening.title }
    void svc.ChooseHostSession(l.id, s?.file ?? '', !!s?.held)
  }

  /** Closes a tab, the commands it left running first; `remember` keeps it for Ctrl+Shift+T, with its draft. */
  async close(id: string, remember = true) {
    await this.find(id)?.endCommands()
    // It may have started meanwhile.
    id = this.find(id)?.id ?? id
    const i = this.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    if (remember) {
      this.closedTabs.push(closedTab(this.tabs[i]))
      if (this.closedTabs.length > 20) this.closedTabs.shift()
    }
    this.tabs[i].jobs.stop()
    this.tabs.splice(i, 1)
    if (this.activeId === id) this.activeId = this.tabs[Math.min(i, this.tabs.length - 1)]?.id ?? null
    void svc.Withdraw(id)
    await svc.CloseTab(id)
    this.d.refreshLists()
  }

  /** The other tab here that has the conversation a tab went on in a copy of. */
  holder(tab: TabState): TabState | undefined {
    const of = tab.splitCopy?.of
    return of ? this.tabs.find((t) => t !== tab && !t.host && !t.dormant && !t.asleep && !t.closed && t.state?.sessionId === of) : undefined
  }

  /** Whether another omp still has the conversation; no when that is not known, as opening it again tells. */
  async stillHeld(tab: TabState): Promise<boolean> {
    const s = tab.splitCopy
    if (!s) return false
    return !!(await svc.SessionSplit(tab.id, s.asked).catch(() => null))?.of
  }

  /**
   * Opens the conversation asked for again, in the place of the tab on a copy
   * of it and with its draft. The copy goes first, if nothing was sent in it:
   * omp would open it again, as it has all that the other has.
   */
  async openOriginal(tab: TabState) {
    await this.free()
    const s = tab.splitCopy
    if (!s || !this.isOpen(tab.id)) return
    const copy = tab.localSession
    this.startOpening({ cwd: s.cwd, file: s.asked, title: tab.title, host: '' })
    try {
      await tab.endCommands()
      tab.jobs.stop()
      void svc.Withdraw(tab.id)
      await svc.CloseTab(tab.id)
      await this.discardCopy(copy, s.asked)
      const i = this.tabs.findIndex((t) => t.id === tab.id)
      if (i < 0) return
      const c = closedTab(tab)
      // The message edited is in both: the edit goes on in the other.
      const back = reopenedTab({ ...c, saved: { ...c.saved, cwd: s.cwd, session: s.asked, title: tab.title }, edit: c.edit && { ...c.edit, session: s.of } }, `closed-${++this.reopened}`)
      this.tabs[i] = back
      // On show, it starts once the opening ends.
      if (this.activeId === tab.id) this.activeId = back.id
    } catch (e) {
      tab.toast('error', errorText(e))
    } finally {
      this.endOpening()
    }
  }

  /** Shows the tab that has the conversation, and closes the one on a copy of it, whose draft goes along unless both have one. */
  async goToHolder(tab: TabState) {
    const to = this.holder(tab)
    const s = tab.splitCopy
    if (!to || !s) return
    const { draft } = tab
    const stays = draft.keeps || !!draft.edit || (!draft.empty && !to.draft.empty)
    if (!stays && !draft.empty) to.draft.copyFrom(draft)
    this.activeId = to.id
    if (stays) return
    const copy = tab.localSession
    await this.close(tab.id, false)
    await this.discardCopy(copy, s.asked)
  }

  /** The Go side has the last word on whether anything was sent in it. */
  private async discardCopy(file: string, asked: string) {
    try {
      await svc.DiscardCopy(file, asked)
    } catch (e) {
      // Of the window: the tab on the copy is gone, and the other may be starting.
      appToasts.push('error', t('worktree.copyKept', { error: errorText(e) }))
    }
  }

  /** Ctrl+Shift+T: the last tab closed in this run, with its draft; its omp starts as it shows. */
  reopenClosed() {
    const c = this.closedTabs.pop()
    if (!c) return
    const tab = reopenedTab(c, `closed-${++this.reopened}`)
    this.tabs.push(tab)
    this.activeId = tab.id
  }
}

function droppedText(d: DroppedTab): string {
  const name = d.title || basename(d.cwd)
  return `${name} (${t(`restore.reason.${d.reason === 'profile' || d.reason === 'session' ? d.reason : 'folder'}`, { profile: d.profile })})`
}

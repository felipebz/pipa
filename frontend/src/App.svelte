<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { t, tn, useSystemLocale } from './lib/i18n.svelte'
  import {
    svc,
    call,
    onFrames,
    onClosed,
    onRestarting,
    onRestarted,
    onFilesDropped,
    onCloseRequested,
    onActivateTab,
    onFocusChanged,
    onSessionsChanged,
    errorText,
    type AppInfo,
    type DroppedTab,
    type SearchHit,
    type SessionSummary,
    type TabInfo,
  } from './lib/bridge'
  import { TabState, reloadFreeTabs, type SidePanel } from './lib/tab.svelte'
  import StatusDot from './components/StatusDot.svelte'
  import { motion } from './lib/motion.svelte'
  import { ompUpdates, reloadAfterUpdate, type UpdateNotice } from './lib/ompUpdate.svelte'
  import { closedTab, dormantTabs, reopenedTab, snapshot, type ClosedTab } from './lib/restore'
  import { basename, dirname, samePath, shortPath } from './lib/paths'
  import { transferFiles } from './lib/files'
  import { showProfiles, type Profile } from './lib/profiles'
  import { route, type AttentionEvent } from './lib/attention'
  import { loadPrefs, prefs, setPrefs, stepUiScale } from './lib/prefs.svelte'
  import { truncate } from './lib/format'
  import Sidebar from './components/Sidebar.svelte'
  import Chat from './components/Chat.svelte'
  import Composer from './components/Composer.svelte'
  import Dialogs from './components/Dialogs.svelte'
  import SubagentPanel from './components/SubagentPanel.svelte'
  import ChangesPanel from './components/ChangesPanel.svelte'
  import BtwPanel from './components/BtwPanel.svelte'
  import UsagePanel from './components/UsagePanel.svelte'
  import { limitText } from './lib/usage'
  import Welcome from './components/Welcome.svelte'
  import FolderScreen from './components/FolderScreen.svelte'
  import BranchTree from './components/BranchTree.svelte'
  import ProfileBadge from './components/ProfileBadge.svelte'
  import ProfilePicker from './components/ProfilePicker.svelte'
  import ConfirmClose from './components/ConfirmClose.svelte'
  import Kite from './components/Kite.svelte'
  import Settings from './components/Settings.svelte'
  import { settingsDialog, openSettings, closeSettings } from './lib/settings.svelte'
  import { accounts } from './lib/accounts.svelte'
  import Icon from './components/Icon.svelte'
  import ApprovalMenu from './components/ApprovalMenu.svelte'
  import { layer, openModal } from './lib/layers'
  import { shed } from './lib/fit'

  let tabs = $state<TabState[]>([])
  let activeId = $state<string | null>(null)
  let sessions = $state<any[]>([])
  /** the last read of the conversations failed: the list is the one before, if any */
  let sessionsError = $state('')
  let recent = $state<{ dir: string; profile: string }[]>([])
  let profiles = $state<Profile[]>([])
  /** a folder waiting for its profile to be picked */
  let picking = $state<{ folder: string; initial: string } | null>(null)
  /** a folder just opened, showing its conversations before anything starts */
  let chooser = $state<{ dir: string; profile: string; sessions: any[] } | null>(null)
  const multiProfile = $derived(showProfiles(profiles))
  let info = $state<Partial<AppInfo>>({})
  /** the tab being opened: omp starting and, for a saved conversation, reading it */
  let opening = $state<{ cwd: string; file: string; title: string } | null>(null)
  /** settles when the open under way ends: an open asked for meanwhile waits for it */
  let openEnded: Promise<void> = Promise.resolve()
  let endOpen = () => {}
  /** Shows a tab is opening; an open asked for meanwhile waits for endOpening. */
  function startOpening(o: NonNullable<typeof opening>) {
    opening = o
    openEnded = new Promise((resolve) => (endOpen = resolve))
  }
  function endOpening() {
    opening = null
    endOpen()
  }
  let globalError = $state('')
  let sidebarOpen = $state(true)
  /** the conversation tree of the active tab is open */
  let treeOpen = $state(false)
  /** the header's "⋯" menu, in a narrow header */
  let headMore = $state(false)
  /** the user tried to close the window while these tabs were working */
  let closing = $state<TabState[] | null>(null)
  /** the tab asked about before it closes: it holds something closing would lose */
  let closingTab = $state<TabState | null>(null)
  /** the tabs closed in this run, the last one last, for Ctrl+Shift+T */
  const closedTabs: ClosedTab[] = []
  let reopened = 0
  /** the window has the focus: events of the tab on show need no mark */
  let focused = $state(true)

  const active = $derived(tabs.find((t) => t.id === activeId))
  /** the toasts of the tab on show: none while a folder's conversations or a reopened tab starting show instead */
  const tabToasts = $derived(!chooser && active && !active.dormant ? active.toasts : null)

  function updateText(n: UpdateNotice): string {
    switch (n.kind) {
      case 'available':
        return t('update.available', { version: n.version })
      case 'updating':
        return t('update.updating', { version: n.version })
      case 'updated':
        return t('update.updated', { version: n.version })
      case 'failed':
        return t('update.failed', { error: n.message })
    }
  }

  function showUpdateDetails() {
    ompUpdates.dismiss()
    openSettings('about')
  }

  // Closing the window ends every conversation: ask first when one would lose
  // something, as closing its tab would.
  function closeRequested() {
    void svc.CloseSeen()
    const atRisk = tabs.filter((t) => t.closeRisks.length)
    if (atRisk.length) closing = atRisk
    else void quit()
  }

  async function quit() {
    await saveTabs()
    void svc.Quit()
  }

  // The open tabs are saved after each change, for the next start to reopen
  // them: not only at exit, which a crash or a shutdown skips.
  /** the saved tabs are back in the window: saving before would forget them */
  let restored = $state(false)
  let savedTabs = ''
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  $effect(() => {
    const data = JSON.stringify(snapshot(tabs, activeId))
    if (!restored || data === savedTabs) return
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => void saveTabs(), 500)
    return () => clearTimeout(saveTimer)
  })

  async function saveTabs() {
    clearTimeout(saveTimer)
    const data = snapshot(tabs, activeId)
    const text = JSON.stringify(data)
    if (!restored || text === savedTabs) return
    savedTabs = text
    try {
      await svc.SaveTabs(data)
    } catch {
      savedTabs = ''
    }
  }

  /** what went wrong bringing back the last run's tabs, said once a tab shows */
  let restoreNotice = $state('')
  $effect(() => {
    if (!restoreNotice || !restored) return
    if (active && !active.dormant) active.toast('warning', restoreNotice)
    else if (tabs.length) return
    else globalError = restoreNotice
    restoreNotice = ''
  })

  function droppedText(d: DroppedTab): string {
    const name = d.title || basename(d.cwd)
    return `${name} (${t(`restore.reason.${d.reason === 'profile' || d.reason === 'session' ? d.reason : 'folder'}`, { profile: d.profile })})`
  }

  // Frames for tabs that are still opening are held until the tab exists.
  const pending = new Map<string, any[]>()

  async function refreshLists() {
    try {
      sessions = (await svc.Sessions(200)) ?? []
      sessionsError = ''
    } catch (e) {
      // The list read before stays: a failed read is not an empty list.
      sessionsError = errorText(e)
    }
    try {
      recent = (await svc.RecentProjects()) ?? []
    } catch {
      recent = []
    }
    await refreshProfiles()
  }

  /** omp answered or not: the welcome says what was tried; the update check needs one that answers. */
  function ompChecked(i: AppInfo) {
    info = i
    if (!i.ompError) void ompUpdates.start(i.ompVersion)
  }

  async function retryOmp() {
    ompChecked(await svc.Info())
  }

  /** Picks the omp executable; pipa keeps it and checks again with it. A file that is no omp says why. */
  async function locateOmp() {
    try {
      if (await svc.LocateOmp(t('omp.locateTitle'))) await retryOmp()
    } catch (e) {
      info = { ...info, ompError: errorText(e) }
    }
  }

  async function renameTab(tab: TabState, title: string) {
    if (tab.dormant) {
      // Not started: its saved conversation takes the name.
      if (!tab.dormant.session) return
      const named = await svc.RenameSession(tab.dormant.session, title)
      tab.dormant = { ...tab.dormant, title: named || title }
    } else {
      await call(tab.id, 'set_session_name', { name: title })
      await tab.refresh()
    }
    void refreshLists()
  }

  async function renameSession(s: any, title: string) {
    await svc.RenameSession(s.file, title)
    await refreshLists()
  }

  // A row stands for its family: the branches folded into it go too.
  async function deleteSession(s: any) {
    await svc.DeleteSessions([s.file, ...(s.family ?? [])])
    await refreshLists()
  }

  async function refreshProfiles() {
    try {
      profiles = (await svc.Profiles()) ?? []
    } catch {
      profiles = []
    }
  }

  onMount(() => {
    void refreshLists()
    void svc.Info().then((i) => {
      useSystemLocale(i.locale)
      ompChecked(i)
    })
    void reopenTabs()
    void loadPrefs()
    void refreshFocus()
    const offFrames = onFrames((id, frames) => {
      const tab = tabs.find((t) => t.id === id)
      if (!tab) {
        pending.set(id, [...(pending.get(id) ?? []), ...frames])
        return
      }
      for (const f of frames) tab.handle(f)
    })
    const offClosed = onClosed((id, reason) => tabs.find((t) => t.id === id)?.onClosed(reason))
    const offRestarting = onRestarting((id, attempt, max, reason) => tabs.find((t) => t.id === id)?.onRestarting(attempt, max, reason))
    const offRestarted = onRestarted((id, state, newSession) => void tabs.find((t) => t.id === id)?.onRestarted(state, newSession))
    const offDropped = onFilesDropped((files) => void active?.attachDropped(files))
    const offClose = onCloseRequested(closeRequested)
    const offActivate = onActivateTab(showTab)
    const offFocus = onFocusChanged(refreshFocus)
    window.addEventListener('focus', refreshFocus)
    window.addEventListener('blur', refreshFocus)
    // The Go side watches the session folders.
    const offSessions = onSessionsChanged(refreshLists)
    // A login or logout reaches a running omp only when it starts again: see the effect below.
    const offAccounts = accounts.onCredentialsChanged((profile) => {
      for (const t of tabs) if (t.profile === profile && !t.dormant) t.reloadWanted = { kind: 'credentials' }
    })
    // So does a new omp; the version About shows changes too.
    const offUpdated = ompUpdates.onUpdated((version) => {
      reloadAfterUpdate(tabs, version)
      void svc.Info().then((i) => (info = i))
    })
    return () => {
      offAccounts()
      offUpdated()
      ompUpdates.stop()
      offFrames()
      offClosed()
      offRestarting()
      offRestarted()
      offDropped()
      offClose()
      offActivate()
      offFocus()
      window.removeEventListener('focus', refreshFocus)
      window.removeEventListener('blur', refreshFocus)
      offSessions()
    }
  })

  // Each tab whose profile's credentials changed, or whose omp was updated,
  // starts omp again on its session once nothing runs in it: a reply in
  // progress would be lost.
  $effect(() => reloadFreeTabs(tabs))

  /**
   * Puts back the tabs open at the last exit, each in its place but none
   * started: the one on show starts now, the others when they first show.
   * Folders on the command line open after them.
   */
  async function reopenTabs() {
    let failure = ''
    const r = await svc.RestoreTabs().catch((e) => ((failure = errorText(e)), null))
    const saved = r ? dormantTabs(r) : []
    tabs.push(...saved)
    const folders = (await svc.StartupFolders()) ?? []
    if (!folders.length && r && r.active >= 0) activeId = saved[r.active]?.id ?? null
    if (failure) restoreNotice = t('restore.unreadable', { error: failure })
    else if (r?.dropped?.length) restoreNotice = t('restore.dropped', { tabs: r.dropped.map(droppedText).join('; ') })
    // Saved tabs that could not be read are written over only once something changes after
    // the start (an open, a close, a tab switch): not with an empty list, nor with what the start opened.
    if (!failure) restored = true
    for (const dir of folders) await openTab(dir, '', await svc.FolderProfile(dir))
    if (failure) {
      savedTabs = JSON.stringify(snapshot(tabs, activeId))
      restored = true
    }
  }

  /** A tab for a started omp, given the frames that came before it. */
  function adopt(r: TabInfo): TabState {
    const tab = new TabState(r.id, r.cwd, r.state, r.profile)
    tab.onAttention = (e) => void attend(tab, e)
    for (const f of pending.get(r.id) ?? []) tab.handle(f)
    pending.delete(r.id)
    void tab.approval.load()
    return tab
  }

  /** why a reopened tab failed to start, by tab id: it waits for a retry */
  let wakeFailed = $state<Record<string, string>>({})

  // A reopened tab starts its omp the first time it shows.
  $effect(() => {
    const tab = active
    if (tab?.dormant && !opening && !wakeFailed[tab.id]) untrack(() => void wake(tab))
  })

  /** Starts the omp of a reopened tab, with what it had: its session, profile and own approval mode. */
  async function wake(tab: TabState) {
    const s = tab.dormant!
    startOpening({ cwd: s.cwd, file: s.session ?? '', title: tab.title })
    try {
      const r = await svc.OpenTab(s.cwd, s.session ?? '', s.profile, s.approval ?? '')
      const woken = adopt(r)
      woken.side = tab.side
      woken.draft = tab.draft
      woken.attachments = tab.attachments
      woken.files = tab.files
      const i = tabs.findIndex((x) => x.id === tab.id)
      if (i < 0) {
        // Closed while it started.
        void svc.CloseTab(r.id)
        return
      }
      tabs[i] = woken
      if (activeId === tab.id) activeId = woken.id
      if (s.session) await woken.loadHistory()
      else void woken.refresh()
    } catch (e) {
      wakeFailed = { ...wakeFailed, [tab.id]: errorText(e) }
    } finally {
      endOpening()
      void refreshLists()
    }
  }

  function retryWake(tab: TabState) {
    const { [tab.id]: _, ...rest } = wakeFailed
    wakeFailed = rest
  }

  /** approval: the tab's own mode ("" lets Go use the one chosen for the conversation before, else the profile's) */
  async function openTab(cwd: string, sessionFile = '', profile = '', approval = '') {
    // One open at a time: one asked for meanwhile (Ctrl+T while a tab starts) runs after it.
    while (opening) await openEnded
    chooser = null
    const existing = sessionFile && tabs.find((t) => t.state?.sessionFile === sessionFile)
    if (existing) {
      activeId = existing.id
      return
    }
    // A past conversation opened over a new one nobody used yet takes its place. Decided
    // now: the draft in the composer is the active tab's until the new tab shows.
    const prev = active
    const replace = !!sessionFile && !!prev && !prev.dormant && untouched(prev)
    const known = sessionFile ? sessions.find((s) => samePath(s.file, sessionFile)) : undefined
    startOpening({ cwd, file: sessionFile, title: known?.title || known?.preview || basename(cwd) })
    globalError = ''
    try {
      const r = await svc.OpenTab(cwd, sessionFile, profile, approval)
      const tab = adopt(r)
      tabs.push(tab)
      activeId = tab.id
      if (sessionFile) await tab.loadHistory()
      else void tab.refresh()
      if (replace && samePath(prev!.cwd, tab.cwd)) void closeTab(prev!.id, false)
    } catch (e) {
      globalError = errorText(e)
      if (active) active.toast('error', globalError)
    } finally {
      endOpening()
      void refreshLists()
    }
  }

  /** Opens a conversation the search found and shows the query at the message it was found in. */
  let findSeq = 0
  async function openResult(s: SessionSummary, hit: SearchHit, query: string) {
    await openTab(s.cwd, s.file, s.profile)
    const tab = tabs.find((t) => samePath(t.state?.sessionFile ?? '', s.file))
    if (!tab) return
    activeId = tab.id
    tab.find = { query, role: hit.role, timestamp: hit.timestamp, seq: ++findSeq }
  }

  /** The active tab is a new conversation with nothing in it: no message, draft, image, work or question. */
  function untouched(tab: TabState): boolean {
    const draft = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')?.value ?? ''
    return tab.transcript.messages.length === 0 && !tab.attachments.length && !tab.files.length && !tab.working && !tab.ui.length && !draft.trim()
  }

  async function openFolder() {
    try {
      const dir = await svc.PickFolder(t('app.pickFolder'))
      if (dir) await chooseIn(dir, await svc.FolderProfile(dir))
    } catch (e) {
      globalError = errorText(e)
    }
  }

  /** Shows dir's conversations to resume one, as omp --resume does; with none, starts a new one. */
  async function chooseIn(dir: string, profile: string) {
    let found: any[] = []
    try {
      found = ((await svc.Sessions(0)) ?? []).filter((s: any) => samePath(s.cwd, dir))
    } catch {
      // Listing failed: a new conversation is still possible.
    }
    if (found.length) chooser = { dir, profile, sessions: found }
    else await startProject(dir, profile)
  }

  /** Opens a new conversation in dir, asking for the profile when there is a choice. */
  async function startProject(dir: string, initial: string) {
    chooser = null
    await refreshProfiles()
    if (showProfiles(profiles)) picking = { folder: dir, initial }
    else await openTab(dir, '', initial)
  }

  function newConversation() {
    if (chooser) void startProject(chooser.dir, chooser.profile)
    else if (active) void startProject(active.cwd, active.profile)
    else void openFolder()
  }

  /** Closes a tab, after asking when it holds something closing would lose. */
  function requestClose(id: string) {
    const tab = tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.closeRisks.length) closingTab = tab
    else void closeTab(id)
  }

  /** What Ctrl+Shift+T brings back of a tab closed now, for its warning: its text, images and files; "" for nothing. */
  function recoverable(tab: TabState): string {
    const parts: string[] = []
    if (tab.draft.text.trim() || tab.draft.chips.length) parts.push(t('closeTab.what.text'))
    const n = tab.attachments.length
    if (n) parts.push(tn('closeTab.what.images', n, { names: tab.attachments.map((a, i) => a.name || `#${i + 1}`).join(', ') }))
    const f = tab.files.length
    if (f) parts.push(tn('closeTab.what.files', f, { names: tab.files.map((x) => x.name).join(', ') }))
    return parts.length ? t('closeTab.recover', { what: parts.join(t('closeTab.what.and')) }) : ''
  }

  async function closeTab(id: string, remember = true) {
    const i = tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    if (remember) {
      closedTabs.push(closedTab(tabs[i]))
      if (closedTabs.length > 20) closedTabs.shift()
    }
    tabs.splice(i, 1)
    if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null
    void svc.Withdraw(id)
    await svc.CloseTab(id)
    void refreshLists()
  }

  /** Ctrl+Shift+T: the last tab closed in this run, with its draft; its omp starts as it shows. */
  function reopenClosed() {
    const c = closedTabs.pop()
    if (!c) return
    const tab = reopenedTab(c, `closed-${++reopened}`)
    tabs.push(tab)
    activeId = tab.id
  }

  // A tab needs you: attention.ts decides where that shows, given the focus;
  // the Go side shows it outside the window.
  async function refreshFocus() {
    const was = focused
    focused = await svc.WindowFocused()
    // Back from an editor or a terminal: the files may have changed there.
    if (focused && !was) active?.changes.refresh()
  }

  // The tab on show reads its changes when it shows.
  $effect(() => {
    activeId
    untrack(() => active?.changes.refresh(0))
  })

  async function attend(tab: TabState, e: AttentionEvent) {
    await refreshFocus()
    const r = route(e, focused, tab.id === activeId && !chooser, prefs.notify)
    if (!r.mark) return
    tab.attention = e.kind
    if (r.system) void svc.Notify(tab.id, tab.title, attentionText(e)).catch(() => {})
    if (r.taskbar) void svc.RequestAttention()
  }

  function attentionText(e: AttentionEvent): string {
    const detail = truncate(e.detail, 160)
    if (e.kind === 'done') return t(e.goal === 'complete' ? 'notify.goalComplete' : e.goal === 'budget-limited' ? 'notify.goalBudget' : 'notify.done')
    if (e.kind === 'waiting') {
      if (e.approval) return t('notify.approval', { what: detail })
      return detail ? t('notify.question', { what: detail }) : t('notify.answer')
    }
    if (e.stopped && !detail) return t('notify.stopped')
    return detail ? t('notify.error', { error: detail }) : t('notify.errorPlain')
  }

  /** A notification was clicked: show its tab. */
  function showTab(id: string) {
    if (!tabs.some((t) => t.id === id)) return
    chooser = null
    activeId = id
    void refreshFocus()
  }

  // Looking at a tab clears what it had for you.
  $effect(() => {
    if (active?.attention && focused && !chooser) {
      active.attention = null
      void svc.Withdraw(active.id)
    }
  })

  // The title, "(2) pipa", and the taskbar count: how many tabs need you.
  let pendingShown = 0
  $effect(() => {
    const n = tabs.filter((t) => t.attention).length
    if (n !== pendingShown) {
      pendingShown = n
      void svc.SetPending(n)
    }
  })

  /** Settings > Accounts: the provider's usage, in the panel of the tab on show. */
  function showUsage(provider: { id: string; name: string }) {
    if (!active) return
    closeSettings()
    active.usage.focus = provider
    openPanel('usage')
  }

  function openSubagent(id: string) {
    openPanel('subagents')
    if (active) active.subagents.selected = id
  }

  // Room: the conversation keeps MIN_CENTER px. Short of it, the side panel
  // gives way first, then the sidebar; each comes back when the window grows,
  // and its button shows it meanwhile over the conversation.
  const MIN_CENTER = 520
  const SIDEBAR = 256
  /** the window's width; 0 until measured, when everything fits */
  let appW = $state(0)
  /** the panel on show's width, and each panel's last one */
  let panelW = $state(0)
  let panelWidths = $state<Partial<Record<SidePanel, number>>>({})
  /** the sidebar stepped aside for a panel the user opened */
  let sidebarYield = $state(false)
  /** a panel, or the sidebar, shown over the conversation: asked for with no room */
  let panelOverlay = $state(false)
  let sidebarOverlay = $state(false)
  // A tab or a conversation picked from the sidebar over the conversation closes it.
  $effect(() => {
    void activeId
    void chooser
    untrack(() => (sidebarOverlay = false))
  })

  const side = $derived(active && !active.dormant && !chooser ? active.side : null)
  /** A panel's width before it shows: its CSS clamp() at this window width. */
  function panelWidth(p: SidePanel): number {
    const known = panelWidths[p]
    if (known) return known
    const vw = appW / 100
    if (p === 'subagents') return Math.min(340, Math.max(280, 23 * vw))
    if (p === 'changes') return Math.min(300, Math.max(220, 18 * vw))
    return Math.min(420, Math.max(300, 27 * vw))
  }
  const fits = (used: number) => !appW || appW - used >= MIN_CENTER
  const wantW = $derived(side ? panelWidth(side) : 0)
  const sidebarWanted = $derived(sidebarOpen && (!sidebarYield || fits(SIDEBAR + wantW)))
  const panelInline = $derived(!!side && fits((sidebarWanted ? SIDEBAR : 0) + wantW))
  const panelShown = $derived(panelInline || (!!side && panelOverlay))
  const sidebarInline = $derived(sidebarWanted && fits(SIDEBAR + (panelInline ? wantW : 0)))
  const sidebarShown = $derived(sidebarInline || sidebarOverlay)

  /**
   * What leaves the conversation's header for "⋯" when it has no room, first
   * to last. What says which work this is (its name, folder, state and
   * approval mode) never leaves; the panels with something in them go last.
   */
  type HeadItem = 'newSession' | 'tree' | 'btw' | 'changes' | 'subagents' | 'bell' | 'statuses'
  const changesCount = $derived(active ? (active.changes.status?.repo ? active.changes.shown.length : active.changes.touched.size) : 0)
  const headOrder = $derived.by<HeadItem[]>(() => {
    const subs = active?.subagents.list.length ?? 0
    const statuses = !!active && (!!active.usage.limit || Object.keys(active.statuses).length > 0)
    return [
      'newSession',
      'tree',
      'btw',
      ...(changesCount ? [] : (['changes'] as const)),
      ...(subs ? [] : (['subagents'] as const)),
      'bell',
      ...(statuses ? (['statuses'] as const) : []),
      ...(changesCount ? (['changes'] as const) : []),
      ...(subs ? (['subagents'] as const) : []),
    ]
  })
  let headOutN = $state(0)
  const headOut = $derived(new Set(headOrder.slice(0, headOutN)))
  let headEl = $state<HTMLElement>()
  let titlesEl = $state<HTMLElement>()
  /** How much the header lacks: what goes past its edge, and what its name, state and folder are cut below their least. */
  const headExcess = () =>
    Math.max(0, (headEl?.scrollWidth ?? 0) - (headEl?.clientWidth ?? 0)) + Math.max(0, (titlesEl?.scrollWidth ?? 0) - (titlesEl?.clientWidth ?? 0))
  /** the folder's path, cut in its middle: the folder's own name always shows */
  const headPath = $derived.by(() => {
    const p = active ? shortPath(active.cwd, info.home ?? '') : ''
    const cut = p.replace(/[\\/]+$/, '').search(/[^\\/]+$/)
    return cut > 0 ? { dir: p.slice(0, cut), name: p.slice(cut) } : { dir: '', name: p }
  })

  /** Shows a panel the user asked for: the sidebar steps aside if that makes room, else it shows over the conversation. */
  function openPanel(p: SidePanel) {
    if (!active) return
    active.side = p
    makeRoom(panelWidth(p))
  }

  function makeRoom(w: number) {
    panelOverlay = false
    if (fits((sidebarOpen ? SIDEBAR : 0) + w)) return
    if (sidebarOpen && fits(w)) sidebarYield = true
    else panelOverlay = true
  }

  function togglePanel(p: SidePanel) {
    if (!active) return
    if (active.side === p && panelShown) active.side = null
    else openPanel(p)
  }

  // A closed panel gives the room back.
  $effect(() => {
    if (side) return
    sidebarYield = false
    panelOverlay = false
  })
  // Shown where it fits, a panel or the sidebar is no longer over the conversation.
  $effect(() => {
    if (panelInline) panelOverlay = false
  })
  $effect(() => {
    if (sidebarInline) sidebarOverlay = false
  })
  // A panel that widens (a diff opens) makes room as one just opened.
  $effect(() => {
    const w = panelW
    untrack(() => {
      if (!side || !w) return
      const before = panelWidths[side]
      const wasInline = panelInline
      const withSidebar = sidebarInline
      panelWidths[side] = w
      if (before && w > before && wasInline && !fits((withSidebar ? SIDEBAR : 0) + w)) makeRoom(w)
    })
  })

  /** The sidebar's button: back where it fits, else over the conversation. */
  function showSidebar() {
    sidebarOpen = true
    sidebarYield = false
    if (!fits(SIDEBAR)) sidebarOverlay = true
  }

  function toggleSidebar() {
    if (sidebarShown) {
      sidebarOpen = false
      sidebarOverlay = false
    } else showSidebar()
  }

  function keydown(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey
    if (!mod) return
    const k = e.key.toLowerCase()
    // The interface's size, anywhere (Settings shows it change).
    if (k === '=' || k === '+' || k === '-' || k === '0') {
      stepUiScale(k === '0' ? 0 : k === '-' ? -1 : 1)
      e.preventDefault()
      return
    }
    // A modal holds the shortcuts; Ctrl+, still closes the settings.
    if (openModal() && !(k === ',' && settingsDialog.section)) return
    if (k === ',') {
      if (settingsDialog.section) closeSettings()
      else openSettings()
    } else if (k === 't' && e.shiftKey) {
      reopenClosed()
    } else if (k === 't') {
      newConversation()
    } else if (k === 'o') {
      void openFolder()
    } else if (k === 'w' && activeId) {
      requestClose(activeId)
    } else if (k === 'b') {
      toggleSidebar()
    } else if (k === 'j' && active) {
      togglePanel('subagents')
    } else if (/^[1-9]$/.test(k) && tabs[Number(k) - 1]) {
      activeId = tabs[Number(k) - 1].id
    } else {
      return
    }
    e.preventDefault()
  }

  // A tab that asks for a panel (/btw in the composer) shows it.
  $effect(() => {
    const want = active?.sideRequest
    if (!want) return
    openPanel(want)
    active!.sideRequest = null
  })

  // Files dropped on the conversation go to the active tab's draft. WebView2
  // gives the page the files: the handlers below take them and stop the
  // event before the Wails runtime's own listeners on <html>. WebKitGTK gives
  // the page only file URIs, so there Wails takes the drop natively (the
  // data-file-drop-target on <main>, EnableFileDrop) and the Go side reads
  // the files (TabState.attachDropped).
  let dragDepth = 0
  let dragging = $state(false)
  const fileDrag = (e: DragEvent) => !!active && !active.dormant && !chooser && !!e.dataTransfer?.types.includes('Files')

  function dragEnter(e: DragEvent) {
    if (!fileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepth++
    dragging = true
  }
  function dragOver(e: DragEvent) {
    if (!fileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer!.dropEffect = 'copy'
  }
  function dragLeave(e: DragEvent) {
    if (!fileDrag(e)) return
    e.stopPropagation()
    if (--dragDepth <= 0) {
      dragDepth = 0
      dragging = false
    }
  }
  function drop(e: DragEvent) {
    if (!fileDrag(e)) return
    e.preventDefault()
    e.stopPropagation()
    dragDepth = 0
    dragging = false
    const files = transferFiles(e.dataTransfer)
    if (files.length) void active!.attach(files)
  }
</script>

<!-- Nothing dropped may navigate the page away from the app. -->
<svelte:window bind:innerWidth={appW} onkeydown={keydown} ondragover={(e) => e.preventDefault()} ondrop={(e) => e.preventDefault()} />

{#snippet sidebar()}
  <Sidebar
    {tabs}
    active={activeId}
    opening={opening?.file ?? null}
    {sessions}
    folder={active?.cwd ?? ''}
    bucket={dirname(active?.state?.sessionFile ?? '')}
    home={info.home ?? ''}
    {profiles}
    version={info.ompVersion ?? ''}
    onSettings={() => openSettings()}
    onSelect={(id) => {
      activeId = id
      chooser = null
      sidebarOverlay = false
    }}
    onClose={requestClose}
    onNew={newConversation}
    onOpenFolder={openFolder}
    onOpenSession={(s) => openTab(s.cwd, s.file, s.profile)}
    onRenameTab={renameTab}
    onRenameSession={renameSession}
    onDeleteSession={deleteSession}
    onOpenResult={openResult}
    listError={sessionsError}
    onRetryList={refreshLists}
  />
{/snippet}

{#snippet sidebarButton(floating: boolean)}
  <button class="chip sidebar-toggle" class:floating onclick={showSidebar} title={t('app.showSidebar')} aria-label={t('app.showSidebar')}>
    <Icon name="panel" />
  </button>
{/snippet}

<div class="app">
  {#if sidebarShown}
    {#if !sidebarInline}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="side-scrim" onclick={() => (sidebarOverlay = false)}></div>
      <span hidden use:layer={{ close: () => (sidebarOverlay = false) }}></span>
    {/if}
    <div class="sidebar-slot" class:over={!sidebarInline}>{@render sidebar()}</div>
  {/if}

  <main data-file-drop-target ondragenter={dragEnter} ondragover={dragOver} ondragleave={dragLeave} ondrop={drop}>
    {#if !sidebarShown && !(active && !active.dormant && !chooser)}{@render sidebarButton(true)}{/if}
    {#if chooser}
      <FolderScreen
        dir={chooser.dir}
        home={info.home ?? ''}
        sessions={chooser.sessions}
        openFiles={new Set(tabs.map((t) => t.state?.sessionFile).filter((f): f is string => !!f))}
        {multiProfile}
        canGoBack={!!active}
        onNew={newConversation}
        onOpen={(s) => openTab(s.cwd, s.file, s.profile)}
        onOpenResult={openResult}
        onBack={() => (chooser = null)}
      />
    {:else if active?.dormant}
      <!-- A reopened tab starting its omp: the opening overlay shows; a failed start waits here for a retry. -->
      {#if wakeFailed[active.id]}
        <div class="closed wake">
          <span class="selectable">{t('restore.failed', { error: wakeFailed[active.id] })}</span>
          <button class="btn" onclick={() => retryWake(active)}>{t('app.reopen')}</button>
        </div>
      {/if}
    {:else if active}
      <header class="head" bind:this={headEl} use:shed={{ max: () => headOrder.length, set: (n) => (headOutN = n), excess: headExcess }}>
        {#if !sidebarShown}{@render sidebarButton(false)}{/if}
        {#if multiProfile || active.profile}<ProfileBadge name={active.profile} />{/if}
        <div class="titles" bind:this={titlesEl}>
          <div class="title-row">
            <span class="title ellipsis" title={active.title} style:--title-min="{Math.min(active.title.length, 8)}ch">{active.title}</span>
            {#if active.phase !== 'idle'}
              <span class="phase" role="status"
                ><StatusDot state={active.phase} named />{t(`phase.${active.phase}`)}{#if active.phase === 'needsYou' && active.subagents.running}<span class="faint">
                    · {tn('phase.subagents', active.subagents.running)}</span
                  >{/if}</span
              >
            {/if}
          </div>
          <div class="path faint mono" title={active.cwd}>
            {#if headPath.dir}<span class="dir ellipsis">{headPath.dir}</span>{/if}<span class="name">{headPath.name}</span>
          </div>
        </div>
        <span class="spacer"></span>
        {#if !headOut.has('statuses')}
          {#each Object.entries(active.statuses) as [k, v] (k)}
            <span class="status faint ellipsis" title={k}>{v}</span>
          {/each}
          {#if active.usage.limit}
            {@const limit = limitText(active.usage.limit)}
            <button class="chip limit ellipsis" onclick={() => openPanel('usage')} title={limit}>{limit}</button>
          {/if}
        {/if}
        {#if !headOut.has('tree')}<button class="chip" onclick={() => (treeOpen = true)} title={t('tree.openHint')}>{t('tree.open')}</button>{/if}
        {#if !headOut.has('newSession')}<button class="chip" onclick={() => active.newSession()} title={t('app.newSessionHint')}>{t('app.newSession')}</button>{/if}
        {#if headOut.size}
          <div class="pop">
            <button class="chip" class:on={headMore} onclick={() => (headMore = !headMore)} title={t('app.more')} aria-label={t('app.more')} aria-haspopup="menu" aria-expanded={headMore}>⋯</button>
            {#if headMore}
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <div class="backdrop" onclick={() => (headMore = false)}></div>
              <div class="hmenu" role="menu" tabindex="-1" use:layer={{ close: () => (headMore = false) }}>
                {#each headOrder.filter((x) => headOut.has(x)) as item (item)}
                  {#if item === 'newSession'}
                    <button class="item" role="menuitem" title={t('app.newSessionHint')} onclick={() => ((headMore = false), active.newSession())}>{t('app.newSession')}</button>
                  {:else if item === 'tree'}
                    <button class="item" role="menuitem" title={t('tree.openHint')} onclick={() => ((headMore = false), (treeOpen = true))}>{t('tree.open')}</button>
                  {:else if item === 'btw'}
                    <button class="item" role="menuitem" title={t('btw.hint')} onclick={() => ((headMore = false), togglePanel('btw'))}>
                      <span>{t('btw.chip')}</span>{#if active.btwRunning}<span class="count">…</span>{/if}<kbd>/btw</kbd>
                    </button>
                  {:else if item === 'changes'}
                    <button class="item" role="menuitem" title={t('changes.hint')} onclick={() => ((headMore = false), togglePanel('changes'))}>
                      <span>{t('changes.title')}</span>{#if changesCount}<span class="faint">{changesCount}</span>{/if}
                    </button>
                  {:else if item === 'subagents'}
                    <button class="item" role="menuitem" title={t('app.subagentsHint')} onclick={() => ((headMore = false), togglePanel('subagents'))}>
                      <span>{t('app.subagents')}</span>{#if active.subagents.running}<span class="count">{active.subagents.running}</span>{:else if active.subagents.list.length}<span class="faint">{active.subagents.list.length}</span>{/if}<kbd>Ctrl+J</kbd>
                    </button>
                  {:else if item === 'bell'}
                    <button class="item" role="menuitemcheckbox" aria-checked={prefs.notify.enabled} onclick={() => ((headMore = false), void setPrefs({ notify: { ...prefs.notify, enabled: !prefs.notify.enabled } }))}>
                      <Icon name={prefs.notify.enabled ? 'bell' : 'bellOff'} size={13} /><span>{t(prefs.notify.enabled ? 'notify.turnOff' : 'notify.turnOn')}</span>
                    </button>
                  {:else if item === 'statuses'}
                    {#each Object.entries(active.statuses) as [k, v] (k)}
                      <div class="item faint" title={k}>{v}</div>
                    {/each}
                    {#if active.usage.limit}
                      <button class="item limit" role="menuitem" onclick={() => ((headMore = false), openPanel('usage'))}>{limitText(active.usage.limit)}</button>
                    {/if}
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/if}
        {#if !headOut.has('btw')}
          <button class="chip" class:on={panelShown && active.side === 'btw'} onclick={() => togglePanel('btw')} title={t('btw.hint')}>
            {t('btw.chip')}
            {#if active.btwRunning}<span class="count">…</span>{/if}
          </button>
        {/if}
        <!-- Activity shows in the chips (a count, a short pulse as it grows); a panel opens only when asked. -->
        {#if !headOut.has('changes')}
          <button class="chip" class:on={panelShown && active.side === 'changes'} onclick={() => togglePanel('changes')} title={t('changes.hint')}>
            {t('changes.title')}
            {#if changesCount}
              {#key changesCount}<span class="faint" class:pulse={!motion.reduced}>{changesCount}</span>{/key}
            {/if}
          </button>
        {/if}
        {#if !headOut.has('subagents')}
          <button class="chip" class:on={panelShown && active.side === 'subagents'} onclick={() => togglePanel('subagents')} title={t('app.subagentsHint')}>
            {t('app.subagents')}
            {#key active.subagents.list.length}
              {#if active.subagents.running}<span class="count" class:pulse={!motion.reduced}>{active.subagents.running}</span>{:else if active.subagents.list.length}<span class="faint" class:pulse={!motion.reduced}>{active.subagents.list.length}</span>{/if}
            {/key}
          </button>
        {/if}
        {#key active.id}
          <ApprovalMenu tab={active} onProfileChanged={() => tabs.filter((x) => x !== active && x.profile === active.profile).forEach((x) => x.approval.load())} />
        {/key}
        {#if !headOut.has('bell')}
          <button
            class="chip"
            aria-pressed={prefs.notify.enabled}
            aria-label={t('notify.toggle')}
            title={t(prefs.notify.enabled ? 'notify.turnOff' : 'notify.turnOn')}
            onclick={() => void setPrefs({ notify: { ...prefs.notify, enabled: !prefs.notify.enabled } })}
          >
            <Icon name={prefs.notify.enabled ? 'bell' : 'bellOff'} />
          </button>
        {/if}
      </header>
      <div class="body">
        <div class="center">
          {#key active.id}
            <!-- A fork keeps the mode chosen in the tab it came from. -->
            <Chat tab={active} onOpenSubagent={openSubagent} onFork={(file) => openTab(active.cwd, file, active.profile, active.approval.info.own ?? '')} />
          {/key}
          <Dialogs tab={active} />
          {#if active.restarting}
            <div class="restarting" role="status">
              <span class="line">
                <Kite size={10} flying />
                {active.restarting.reason
                  ? t('app.restarting', { attempt: active.restarting.attempt, max: active.restarting.max })
                  : t('app.restartingManual')}
              </span>
              {#if active.restarting.reason}
                <details>
                  <summary>{t('app.restartDetails')}</summary>
                  <pre class="mono selectable">{active.restarting.reason}</pre>
                </details>
              {/if}
            </div>
          {:else if active.closed}
            <div class="closed">
              <span>{t('app.processExited')}</span>
              <button class="btn" onclick={() => active.reopen()}>{t('app.reopen')}</button>
            </div>
          {/if}
          {#key active.id}<Composer tab={active} />{/key}
        </div>
        {#if panelShown}
          <!-- One element either way: going over the conversation keeps the panel's state (an open diff). -->
          <div class="side-slot" class:over={!panelInline} bind:clientWidth={panelW}>
            {#if active.side === 'subagents'}
              <SubagentPanel tab={active} bind:selected={active.subagents.selected} onClose={() => (active.side = null)} />
            {:else if active.side === 'changes'}
              {#key active.id}
                <ChangesPanel tab={active} onClose={() => (active.side = null)} />
              {/key}
            {:else if active.side === 'btw'}
              {#key active.id}
                <BtwPanel tab={active} onClose={() => (active.side = null)} />
              {/key}
            {:else if active.side === 'usage'}
              {#key active.id}
                <UsagePanel tab={active} onClose={() => (active.side = null)} />
              {/key}
            {/if}
          </div>
          {#if !panelInline}<span hidden use:layer={{ close: () => (active.side = null) }}></span>{/if}
        {/if}
      </div>
    {:else}
      <Welcome
        {recent}
        home={info.home ?? ''}
        error={globalError}
        omp={info.ompError ? { path: info.ompPath ?? '', from: info.ompFrom ?? '', error: info.ompError } : null}
        onOpenFolder={openFolder}
        onOpenProject={(r) => chooseIn(r.dir, r.profile)}
        onLocateOmp={locateOmp}
        onRetryOmp={retryOmp}
        onOpenUrl={(url) => void svc.OpenURL(url)}
      />
    {/if}
    {#if ompUpdates.notice || (tabToasts && tabToasts.length)}
      <div class="toasts">
        {#if ompUpdates.notice}
          {@const n = ompUpdates.notice}
          <div class="toast" class:error={n.kind === 'failed'} role="status">
            {#if n.kind === 'updating'}<Kite size={10} flying />{/if}
            <span class="selectable">{updateText(n)}</span>
            {#if n.kind === 'available'}<button class="btn" onclick={() => void ompUpdates.install(true)}>{t('update.install')}</button>{/if}
            {#if n.kind === 'failed'}<button class="btn" onclick={showUpdateDetails}>{t('update.details')}</button>{/if}
            {#if n.kind !== 'updating'}<button class="x" onclick={() => ompUpdates.dismiss()} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>{/if}
          </div>
        {/if}
        {#each tabToasts ?? [] as toast (toast.id)}
          <div class="toast {toast.level}">
            <span class="selectable">{toast.text}</span>
            {#if toast.url}<button class="btn" onclick={() => svc.OpenURL(toast.url!)}>{t('app.openLink')}</button>{/if}
            {#if toast.action}
              {@const a = toast.action}
              <button
                class="btn"
                onclick={() => {
                  a.run()
                  active?.dismiss(toast.id)
                }}>{a.label}</button
              >
            {/if}
            <button class="x" onclick={() => active?.dismiss(toast.id)} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>
          </div>
        {/each}
      </div>
    {/if}
    {#if picking}
      <ProfilePicker
        folder={picking.folder}
        home={info.home ?? ''}
        {profiles}
        initial={picking.initial}
        onPick={(name) => {
          const dir = picking!.folder
          picking = null
          void openTab(dir, '', name)
        }}
        onCancel={() => (picking = null)}
      />
    {/if}
    {#if treeOpen && active && !active.dormant && !chooser}
      <BranchTree tab={active} onClose={() => (treeOpen = false)} />
    {/if}
    {#if closing}
      <ConfirmClose
        title={t('close.title')}
        text={t('close.text')}
        groups={closing.map((tab) => ({ name: tab.title, items: tab.closeRisks.map((r) => t(`closeTab.${r}`)) }))}
        confirm={t('close.discard')}
        stay={t('close.back')}
        onConfirm={() => void quit()}
        onCancel={() => (closing = null)}
      />
    {/if}
    {#if closingTab}
      {@const tab = closingTab}
      <ConfirmClose
        title={t('closeTab.title', { tab: tab.title })}
        text={tab.closeRisks.some((r) => r !== 'draft') ? t('closeTab.losing') : ''}
        items={tab.closeRisks.filter((r) => r !== 'draft').map((r) => t(`closeTab.${r}`))}
        note={recoverable(tab)}
        confirm={t('close.quit')}
        stay={t('closeTab.stay')}
        onConfirm={() => {
          const id = tab.id
          closingTab = null
          void closeTab(id)
        }}
        onCancel={() => (closingTab = null)}
      />
    {/if}
    {#if settingsDialog.section}
      <Settings
        {info}
        section={settingsDialog.section}
        profile={active?.profile ?? ''}
        onUsage={active && !active.dormant && active.usage.available() ? showUsage : undefined}
        onOmpChanged={() => void retryOmp()}
        onClose={closeSettings}
      />
    {/if}
    {#if opening}
      <!-- omp starts and reads the conversation: on a large one this takes seconds. -->
      <div class="opening" role="status">
        <Kite size={22} flying />
        <div class="title ellipsis">{opening.file ? t('app.openingConversation', { title: opening.title }) : t('app.starting')}</div>
        <div class="faint mono small ellipsis">{shortPath(opening.cwd, info.home ?? '')}</div>
      </div>
    {/if}
    {#if active && !chooser}
      <div class="dropzone" class:show={dragging}>
        <span>{active.imagesAllowed ? t('composer.dropHere') : t('composer.imagesUnsupported')}</span>
      </div>
    {/if}
  </main>
</div>

<style>
  .app {
    display: flex;
    height: 100%;
    position: relative;
  }
  main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 44px;
    padding: 0 10px 0 20px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
  }
  .titles {
    /* it gives way; below its content's least (a few letters of the name, the state, the folder's own name) things go to "⋯" instead */
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
    line-height: 1.2;
  }
  /* What stays in the header keeps its size; the name and the path give way, and the rest goes to "⋯". */
  .head > :global(*:not(.titles):not(.spacer):not(.status):not(.limit)) {
    flex: none;
  }
  .pop {
    position: relative;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .hmenu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 200px;
    padding: 4px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
  }
  .hmenu:focus {
    outline: none;
  }
  .hmenu .item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 5px 10px;
    border-radius: var(--radius);
    white-space: nowrap;
  }
  .hmenu .item kbd {
    margin-left: auto;
    padding-left: 16px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .hmenu .item.limit {
    color: var(--warn);
  }
  .hmenu .item:hover {
    background: var(--hover-bg);
  }
  .side-scrim {
    position: absolute;
    inset: 0;
    z-index: 79;
    background: rgba(0, 0, 0, 0.35);
  }
  .sidebar-slot {
    display: flex;
    flex: none;
    min-height: 0;
  }
  .sidebar-slot.over {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    z-index: 80;
    box-shadow: 12px 0 30px rgba(0, 0, 0, 0.45);
  }
  .side-slot {
    display: flex;
    flex: none;
    min-height: 0;
  }
  /* A panel asked for with no room shows over the conversation. */
  .side-slot.over {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 45;
    background: var(--bg);
    box-shadow: -12px 0 30px rgba(0, 0, 0, 0.45);
  }
  /* ...but not over a pending request: its answers stay in view. */
  .body:has(> .side-slot.over) :global(.dialog) {
    position: relative;
    z-index: 46;
  }
  .sidebar-toggle.floating {
    position: absolute;
    top: 10px;
    left: 10px;
    z-index: 5;
  }
  .title {
    font-weight: 600;
  }
  .title-row {
    display: flex;
    align-items: baseline;
    min-width: 0;
  }
  /* the name gives way down to a few letters (all of a short one) */
  .title-row .title {
    min-width: min(6em, var(--title-min));
    flex: 0 1 auto;
  }
  .phase {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: 10px;
    font-weight: 400;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .path {
    display: flex;
    min-width: 0;
    font-size: var(--fs-xs);
    white-space: nowrap;
  }
  /* the middle of the path gives way; its end, the folder's own name, does not */
  .path .dir {
    min-width: 1.5em;
    flex: 0 1 auto;
  }
  .path .name {
    flex: none;
  }
  .spacer {
    flex: 1;
  }
  .status {
    font-size: var(--fs-xs);
    max-width: 220px;
    min-width: 3em;
  }
  .chip.limit {
    max-width: 280px;
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  .dropzone {
    position: absolute;
    inset: 8px;
    display: none;
    align-items: center;
    justify-content: center;
    border: 2px dashed var(--focus-ring);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    color: var(--text);
    font-size: var(--fs-prose);
    z-index: 70;
    /* the drop lands on main, not on the overlay */
    pointer-events: none;
  }
  /* show: a drag the page sees; the class: one Wails tracks natively (Linux) */
  .dropzone.show,
  main:global(.file-drop-target-active) > .dropzone {
    display: flex;
  }
  .chip.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
  }
  /* What runs behind a chip (subagents, a side question): teal, the colour of things that run. */
  .count {
    font-size: var(--fs-xs);
    color: var(--accent-ink);
    background: var(--running);
    border-radius: var(--radius);
    padding: 0 5px;
    font-weight: 700;
  }
  /* A count that grows draws the eye once (not with reduced motion); the panel stays as the user left it. */
  .pulse {
    animation: pulse 0.9s ease-out;
  }
  @keyframes pulse {
    0% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--running) 70%, transparent);
    }
    100% {
      box-shadow: 0 0 0 6px transparent;
    }
  }
  .body {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
  }
  .center {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .closed {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--err);
    padding: 6px;
    font-size: var(--fs-sm);
  }
  .closed.wake {
    margin: auto;
  }
  .restarting {
    max-width: 804px;
    width: calc(100% - 56px);
    margin: 0 auto 6px;
    color: var(--text-dim);
    font-size: var(--fs-sm);
  }
  .restarting .line {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .restarting summary {
    cursor: pointer;
    color: var(--text-faint);
    font-size: var(--fs-xs);
    margin-top: 2px;
  }
  .restarting pre {
    margin: 4px 0 0;
    padding: 6px 8px;
    max-height: 160px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: var(--fs-xs);
    background: var(--bg-elev);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
  }
  .toasts {
    position: absolute;
    top: 52px;
    right: 16px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 50;
    max-width: 420px;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-left: 3px solid var(--text-faint);
    border-radius: var(--radius);
    padding: 8px 10px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    font-size: var(--fs-sm);
  }
  .toast.error {
    border-left-color: var(--err);
  }
  .toast.warning {
    border-left-color: var(--warn);
  }
  .toast .x {
    color: var(--text-faint);
    margin-left: auto;
  }
  .opening {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 0 40px;
    background: color-mix(in srgb, var(--bg) 88%, transparent);
    z-index: 60;
  }
  .opening .title {
    max-width: 100%;
    font-size: var(--fs-prose);
  }
  .opening .small {
    max-width: 100%;
    font-size: var(--fs-xs);
  }
</style>

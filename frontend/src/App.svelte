<script lang="ts">
  import { isMac, mod } from './lib/mac'
  import { onMount, setContext, untrack } from 'svelte'
  import { t, tn, useSystemLocale } from './lib/i18n.svelte'
  import {
    svc,
    call,
    onFrames,
    onClosed,
    onRestarting,
    onRestarted,
    onSlept,
    onWoke,
    onFilesDropped,
    onCloseRequested,
    onActivateTab,
    onLaunched,
    onFocusChanged,
    onSessionsChanged,
    onHostSessions,
    onSSHQuestion,
    onGateway,
    errorText,
    type AppInfo,
    type SearchHit,
    type SessionSummary,
    type SSHQuestion,
  } from './lib/bridge'
  import { TabState, type CloseRisk } from './lib/tab.svelte'
  import { Workspace } from './lib/workspace.svelte'
  import { WorktreeFlow } from './lib/worktreeFlow.svelte'
  import { WorktreeRemoval } from './lib/worktreeRemoval.svelte'
  import { ompUpdates, reloadAfterUpdate } from './lib/ompUpdate.svelte'
  import { pipaUpdates } from './lib/pipaUpdate.svelte'
  import { dirname, homeFolder, samePath, shortPath, type HomeFolder } from './lib/paths'
  import { transferFiles } from './lib/files'
  import { Lists } from './lib/lists.svelte'
  import { SessionFamilies } from './lib/sessionFamily.svelte'
  import { Elsewhere } from './lib/elsewhere.svelte'
  import { Room } from './lib/room.svelte'
  import { route, toldAfter, type AttentionEvent, type Told } from './lib/attention'
  import { loadPrefs, prefs, stepUiScale } from './lib/prefs.svelte'
  import { truncate } from './lib/format'
  import Sidebar from './components/Sidebar.svelte'
  import Chat from './components/Chat.svelte'
  import Composer from './components/Composer.svelte'
  import SplitNote from './components/SplitNote.svelte'
  import Dialogs from './components/Dialogs.svelte'
  import SubagentPanel from './components/SubagentPanel.svelte'
  import ChangesPanel from './components/ChangesPanel.svelte'
  import BtwPanel from './components/BtwPanel.svelte'
  import PinsPanel from './components/PinsPanel.svelte'
  import UsagePanel from './components/UsagePanel.svelte'
  import Welcome from './components/Welcome.svelte'
  import Toasts from './components/Toasts.svelte'
  import FolderScreen from './components/FolderScreen.svelte'
  import BranchTree from './components/BranchTree.svelte'
  import ProfilePicker from './components/ProfilePicker.svelte'
  import HostDialog from './components/HostDialog.svelte'
  import WorktreeDialog from './components/WorktreeDialog.svelte'
  import ElsewhereDialog from './components/ElsewhereDialog.svelte'
  import WorktreeRemovalDialog from './components/WorktreeRemovalDialog.svelte'
  import SSHDialog from './components/SSHDialog.svelte'
  import ConfirmClose from './components/ConfirmClose.svelte'
  import McpDialog from './components/McpDialog.svelte'
  import PluginsDialog from './components/PluginsDialog.svelte'
  import Kite from './components/Kite.svelte'
  import ResizeBorder from './components/ResizeBorder.svelte'
  import Settings from './components/Settings.svelte'
  import { settingsDialog, openSettings, closeSettings } from './lib/settings.svelte'
  import { accounts } from './lib/accounts.svelte'
  import { conversationOpener, findConversation, type ConversationOpener } from './lib/conversations.svelte'
  import { sameSuggestion, suggestionOpener, type SuggestionOpener } from './lib/suggestions'
  import Icon from './components/Icon.svelte'
  import ConversationHeader from './components/ConversationHeader.svelte'
  import { layer, layerOpen, openModal } from './lib/layers'
  import { focusSideQuestion } from './lib/focus'
  import { noModel } from './lib/noModel'
  import { lentProfile } from './lib/lent'
  import { loginTerm } from './lib/loginTerm.svelte'
  import LoginDialog from './components/LoginDialog.svelte'
  import SessionMenu from './components/SessionMenu.svelte'
  import FileViewer from './components/FileViewer.svelte'
  import { viewer } from './lib/viewer.svelte'
  import { Scheduler } from './lib/scheduler.svelte'
  import { followSchedules, scheduleOf } from './lib/schedules.svelte'

  const workspace = new Workspace({
    onAttention: (tab, e) => heed(tab, e),
    leaveChooser: () => (chooser = null),
    report: (error) => {
      globalError = error
      if (!error || !active) return
      // omp has no model to start with: its words stay, and a way out beside them.
      const profile = workspace.failedOpen?.profile
      if (noModel(error) && profile !== undefined) active.toast('error', error, undefined, { label: t('noModel.login'), run: () => logIn(profile) })
      else active.toast('error', error)
    },
    untouched,
    knownTitle: (file) => {
      const s = lists.sessions.find((s) => samePath(s.file, file))
      return s?.title || s?.preview
    },
    elsewhere: (s) => elsewhere.where(s),
    refreshLists: () => void lists.refresh(),
  })
  new Scheduler({
    tabs: () => workspace.tabs,
    ready: () => workspace.restored,
    starts: (tab) => workspace.starts(tab),
    wake: (tab) => workspace.wakeBehind(tab),
    onAttention: (tab, e) => heed(tab, e),
  })
  const lists = new Lists()
  const families = new SessionFamilies()
  const elsewhere: Elsewhere = new Elsewhere(families, () => active)
  const worktree = new WorktreeFlow(workspace, untouched, lists)
  const removal = new WorktreeRemoval(
    () => workspace.tabs,
    () => void lists.refresh(),
  )
  /** the login dialog for a profile with no model; once it ends well, what failed for want of one starts again */
  const logIn = (profile: string) => loginTerm.start(profile, () => workspace.retryNoModel(profile))
  /** a folder waiting for its profile to be picked */
  let picking = $state<{ folder: string; initial: string } | null>(null)
  /** a folder just opened, showing its conversations before anything starts */
  let chooser = $state<{ dir: string; profile: string; sessions: any[] } | null>(null)
  /** a folder's conversations show, here or of another machine, over the tab */
  const choosing = $derived(!!chooser || !!workspace.choosing)
  /** the machine and folder being asked for */
  let askingHost = $state(false)
  /** those last asked for: a failed connection is tried again without typing them */
  let lastPlace = $state({ host: '', dir: '', profile: '', accounts: '' })
  /** what ssh waits for an answer to, the first first */
  let sshQuestions = $state<SSHQuestion[]>([])
  let info = $state<Partial<AppInfo>>({})
  setContext<HomeFolder>(homeFolder, () => info.home ?? '')
  setContext<ConversationOpener>(conversationOpener, (url) => void openMentioned(url))
  setContext<SuggestionOpener>(suggestionOpener, {
    get busy() {
      return !!workspace.opening
    },
    worktreeOffered: (from) => !!workspace.find(from)?.worktreeOffered,
    tabOf: (s) => workspace.tabs.find((t) => sameSuggestion(t.suggested, s))?.id,
    open: (s, id, inWorktree) => {
      const from = workspace.find(id)
      if (!from) return
      if (inWorktree) worktree.start('new', from, s)
      else void workspace.openSuggested(from, s)
    },
    show: showTab,
    here: (s, id) => workspace.find(id)?.draft.write(s.prompt),
  })
  let globalError = $state('')
  /** the conversation tree of the active tab is open */
  let treeOpen = $state(false)
  /** Takes the conversation's view to a message. Over the conversation, a side panel would hide it. */
  function goToMessage(tab: TabState, key: string) {
    if (!room.panelInline) tab.side = null
    tab.jumpTo = key
  }
  /** the user tried to close the window while these tabs were working */
  let closing = $state<TabState[] | null>(null)
  /** the tab asked about before it closes: it holds something closing would lose. close: what closes it; back: Ctrl+Shift+T brings it back */
  let closingTab = $state.raw<{ tab: TabState; close: () => Promise<void>; back: boolean } | null>(null)
  /** the window has the focus: events of the tab on show need no mark */
  let focused = $state(true)

  const active = $derived(workspace.active)
  /** the tab on show when it is on this machine: the settings are this machine's */
  const here = $derived(active?.host ? undefined : active)
  /** the tab whose toasts show: none while a folder's conversations or a reopened tab starting show instead */
  const toastTab = $derived(!choosing && active && !active.dormant ? active : null)

  function showUpdateDetails() {
    ompUpdates.dismiss()
    openSettings('about')
  }

  // Closing the window ends every conversation: ask first when one would lose
  // something, as closing its tab would.
  async function closeRequested() {
    void svc.CloseSeen()
    await Promise.all(workspace.tabs.map((t) => t.jobs.check()))
    const atRisk = workspace.tabs.filter((t) => t.closeRisks.length)
    if (atRisk.length) closing = atRisk
    else void quit()
  }

  async function quit() {
    closing = null
    await Promise.all(workspace.tabs.map((t) => t.endCommands()))
    await workspace.save()
    void svc.Quit()
  }

  function riskText(tab: TabState, risk: CloseRisk): string {
    return risk === 'jobs' ? tn('closeTab.jobs', tab.jobs.beside) : t(`closeTab.${risk}`)
  }

  // What went wrong bringing back the last run's tabs shows once a tab does.
  $effect(() => {
    if (!workspace.restoreNotice || !workspace.restored) return
    if (active && !active.dormant) active.toast('warning', workspace.restoreNotice)
    else if (workspace.tabs.length) return
    else globalError = workspace.restoreNotice
    workspace.restoreNotice = ''
  })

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
      if (tab.host) throw new Error(t('host.unavailable', { host: tab.host }))
      const named = await svc.RenameSession(tab.dormant.session, title)
      tab.dormant = { ...tab.dormant, title: named || title }
    } else if (tab.sleeping) {
      // Its omp need not start for this.
      const named = await svc.RenameSession(tab.localSession, title)
      tab.state = { ...tab.state, sessionName: named || title }
    } else {
      await call(tab.id, 'set_session_name', { name: title })
      await tab.refresh()
    }
    void lists.refresh()
  }

  onMount(() => {
    void lists.refresh()
    void svc.Info().then((i) => {
      useSystemLocale(i.locale)
      ompChecked(i)
    })
    void workspace.restore()
    void loadPrefs()
    void refreshFocus()
    pipaUpdates.start()
    const offFrames = onFrames((id, frames) => workspace.route(id, frames))
    const offClosed = onClosed((id, reason) => workspace.find(id)?.onClosed(reason))
    const offRestarting = onRestarting((id, attempt, max, reason) => workspace.find(id)?.onRestarting(attempt, max, reason))
    const offRestarted = onRestarted((id, state, newSession, planLost, moveLost) => void workspace.find(id)?.onRestarted(state, newSession, planLost, moveLost))
    const offSlept = onSlept((id) => workspace.find(id)?.onSlept())
    const offWoke = onWoke((id, state, changed, newSession, planLost) => void workspace.find(id)?.onWoke(state, changed, newSession, planLost))
    const offDropped = onFilesDropped((files) => void active?.draft.attachDropped(files))
    const offClose = onCloseRequested(closeRequested)
    const offActivate = onActivateTab(showTab)
    const sshOver = (id: number) => (sshQuestions = sshQuestions.filter((q) => q.id !== id))
    const offGateway = onGateway((tabs, up, detail) => tabs.forEach((id) => workspace.find(id)?.onGateway(up, detail)))
    const offSchedules = followSchedules()
    const offSSH = onSSHQuestion((q) => sshQuestions.push(q), sshOver)
    const offHostSessions = onHostSessions((l) => {
      if (workspace.opening) workspace.choosing = l
    })
    const offLaunched = onLaunched(() => void workspace.openLaunched())
    const offFocus = onFocusChanged(refreshFocus)
    window.addEventListener('focus', refreshFocus)
    window.addEventListener('blur', refreshFocus)
    // The Go side watches the session folders.
    const offSessions = onSessionsChanged(() => void lists.refresh())
    // A login or logout reaches a running omp only when it starts again: see the effect below.
    const offAccounts = accounts.onCredentialsChanged((profile) => {
      for (const t of workspace.tabs) if (!t.host && t.profile === profile && !t.dormant && !t.sleeping) t.reloadWanted = { kind: 'credentials' }
    })
    // So does a new omp; the version About shows changes too. Both are this machine's.
    const offUpdated = ompUpdates.onUpdated((version) => {
      reloadAfterUpdate(
        workspace.tabs.filter((t) => !t.host),
        version,
      )
      void svc.Info().then((i) => (info = i))
    })
    return () => {
      offAccounts()
      offUpdated()
      ompUpdates.stop()
      pipaUpdates.stop()
      offFrames()
      offClosed()
      offRestarting()
      offRestarted()
      offSlept()
      offWoke()
      offDropped()
      offClose()
      offActivate()
      offLaunched()
      offSSH()
      offSchedules()
      offHostSessions()
      offGateway()
      offFocus()
      window.removeEventListener('focus', refreshFocus)
      window.removeEventListener('blur', refreshFocus)
      offSessions()
    }
  })

  /** Opens a conversation the search found and shows the query at the message it was found in. */
  let findSeq = 0
  async function openResult(s: SessionSummary, hit: SearchHit, query: string) {
    // Continued in another folder, its file is another one too.
    const tab = (await workspace.open(s.cwd, s.file, s.profile)) ?? workspace.tabs.find((t) => samePath(t.localSession, s.file))
    if (!tab) return
    workspace.activeId = tab.id
    tab.find = { query, role: hit.role, timestamp: hit.timestamp, seq: ++findSeq }
  }

  /** Opens the conversation a message mentions, or shows the tab it is in. Every saved one is looked at: the list has the latest only. */
  async function openMentioned(url: string) {
    const from = active
    try {
      const s = findConversation((await svc.Sessions(0)) ?? [], url)
      const tab = s && workspace.tabs.find((t) => samePath(t.localSession, s.file))
      if (tab) workspace.activeId = tab.id
      else if (s) await workspace.open(s.cwd, s.file, s.profile)
      else from?.toast('error', t('message.conversationGone'))
    } catch (e) {
      from?.toast('error', errorText(e))
    }
  }

  /** The active tab is a new conversation with nothing in it: no message, draft, image, work or question. */
  function untouched(tab: TabState): boolean {
    const draft = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]')?.value ?? ''
    return tab.transcript.messages.length === 0 && !tab.loading && !tab.draft.edit && !tab.draft.images.length && !tab.draft.files.length && !tab.working && !tab.ui.length && !draft.trim()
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
    workspace.leaveChoice()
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
    await lists.refreshProfiles()
    if (lists.multiProfile) picking = { folder: dir, initial }
    else await workspace.open(dir, '', initial)
  }

  function openOnHost(p: typeof lastPlace) {
    askingHost = false
    lastPlace = p
    void workspace.openHostFolder(p.dir, p.profile, p.host, p.accounts)
  }

  /** A recent folder there opens with the accounts last chosen for its machine. */
  async function openRecentOnHost(r: { host: string; dir: string; profile: string }) {
    const known = await svc.HostAccounts().catch(() => null)
    openOnHost({ ...r, accounts: known?.last?.[r.host] ?? '' })
  }

  /** A recent folder, here or there, shows its conversations. */
  const openProject = (r: { host: string; dir: string; profile: string }) => (r.host ? openRecentOnHost(r) : chooseIn(r.dir, r.profile))

  function newConversation() {
    if (workspace.choosing) workspace.choose(null)
    else if (chooser) void startProject(chooser.dir, chooser.profile)
    else if (active?.host) void workspace.open(active.cwd, '', active.profile, '', active.host, active.accounts)
    else if (active) void startProject(active.cwd, active.profile)
    else void openFolder()
  }

  /** Something is scheduled in the tab's conversation, and does not run without the tab. */
  function stops(tab: TabState): boolean {
    const s = scheduleOf(tab)
    return !!s && !s.paused
  }

  /** Closes a tab, after asking when it holds something closing would lose. */
  async function requestClose(id: string) {
    const tab = workspace.find(id)
    if (!tab) return
    await tab.jobs.check()
    const close = () => workspace.close(id)
    if (tab.closeRisks.length || stops(tab)) closingTab = { tab, close, back: true }
    else void close()
  }

  /** Leaves a tab on a copy, whose draft goes along: only what else would be lost is asked about. */
  async function leaveCopy(tab: TabState, close: () => Promise<void>) {
    await tab.jobs.check()
    if (tab.closeRisks.some((r) => r !== 'draft')) closingTab = { tab, close, back: false }
    else await close()
  }

  async function retryOriginal(tab: TabState) {
    if (await workspace.stillHeld(tab)) tab.toast('warning', t('split.still'))
    else await leaveCopy(tab, () => workspace.openOriginal(tab))
  }

  /** What Ctrl+Shift+T brings back of a tab closed now, for its warning: its text, images and files; "" for nothing. */
  function recoverable(tab: TabState): string {
    const parts: string[] = []
    const all = tab.draft.all
    if (all.some((c) => c.text.trim() || c.chips.length)) parts.push(t('closeTab.what.text'))
    const images = all.flatMap((c) => c.images)
    if (images.length) parts.push(tn('closeTab.what.images', images.length, { names: images.map((a, i) => a.name || `#${i + 1}`).join(', ') }))
    const files = all.flatMap((c) => c.files)
    if (files.length) parts.push(tn('closeTab.what.files', files.length, { names: files.map((x) => x.name).join(', ') }))
    return parts.length ? t('closeTab.recover', { what: parts.join(t('closeTab.what.and')) }) : ''
  }

  // A tab needs you: attention.ts decides where that shows, given the focus;
  // the Go side shows it outside the window.
  async function refreshFocus() {
    const was = focused
    focused = await svc.WindowFocused()
    // Back from an editor or a terminal: the files may have changed there, and omp's config with them.
    if (focused && !was) lookAgain()
  }

  /**
   * What the tab on show reads again when it may have changed out of pipa: its changes, its tool
   * approval mode, and omp's state, which follows its config with no event. A reply reads it as it goes.
   */
  function lookAgain(wait?: number) {
    if (!active) return
    active.changes.refresh(wait)
    if (!active.dormant) void active.approval.load()
    if (active.idle) void active.refresh()
  }

  // The tab on show reads them when it shows.
  $effect(() => {
    workspace.activeId
    untrack(() => lookAgain(0))
  })

  /** the events in the order they came: what one shows depends on those before */
  let attending = Promise.resolve()
  /** what goes to the system, one call after another: a tab has one notification, the last */
  let outside: Promise<unknown> = Promise.resolve()
  function tellSystem(what: () => Promise<unknown>) {
    outside = outside.then(what).catch(() => {})
  }

  function heed(tab: TabState, e: AttentionEvent) {
    const next = () => attend(tab, e)
    attending = attending.then(next, next)
  }

  async function attend(tab: TabState, e: AttentionEvent) {
    await refreshFocus()
    const r = route(e, focused, tab.id === workspace.activeId && !choosing, prefs.notify)
    if (!r.mark) return
    // omp still waits for you: that matters more. The end of a /tan, which nothing else tells, shows beside it.
    const waits = e.kind === 'message' && tab.attention === 'waiting' && tab.ui.length > 0
    if (waits && !e.tan) return
    if (e.tan) e = { ...e, detail: t(`notify.tan.${e.tan}`, { work: truncate(e.detail.replace(/\s+/g, ' '), 120) }) }
    const told = toldAfter(tab.told, e)
    tab.told = told
    if (waits) return
    // How the conversation stands is not for a /tan to change.
    const stands = e.tan && (tab.attention === 'done' || tab.attention === 'error') ? tab.attention : null
    tab.attention = stands ?? e.kind
    if (r.system) {
      const [label, text] = [tab.label, attentionText(e, told, stands)]
      tellSystem(() => svc.Notify(tab.id, label, text))
    }
    if (r.taskbar) void svc.RequestAttention()
  }

  /** stands: how the conversation already stood, for the end of a /tan */
  function attentionText(e: AttentionEvent, told: Told | null, stands: 'done' | 'error' | null): string {
    const short = (s: string) => truncate(s.replace(/\s+/g, ' '), 160)
    const lines = (agent: boolean) => [...(agent && told?.text ? [short(told.text)] : []), ...(told?.tans ?? []).slice(-3)]
    if (e.kind === 'message') return [...lines(true), ...(stands ? [t(stands === 'done' ? 'notify.done' : 'notify.errorPlain')] : [])].join('\n')
    const detail = truncate(e.detail, 160)
    if (e.kind === 'done') {
      const done = t(e.goal === 'complete' ? 'notify.goalComplete' : e.goal === 'budget-limited' ? 'notify.goalBudget' : 'notify.done')
      // Over what was told, whose notification this one takes the place of.
      return [...lines(prefs.notify.message), done].join('\n')
    }
    if (e.kind === 'waiting') {
      if (e.approval) return t('notify.approval', { what: detail })
      return detail ? t('notify.question', { what: detail }) : t('notify.answer')
    }
    if (e.schedule) return t(`schedule.why.${e.schedule}`)
    if (e.stopped && !detail) return t('notify.stopped')
    return detail ? t('notify.error', { error: detail }) : t('notify.errorPlain')
  }

  /** A tab shows in place of a folder's conversations. */
  function leaveChoosers() {
    chooser = null
    workspace.leaveChoice()
  }

  /** A notification was clicked: show its tab. */
  function showTab(id: string) {
    const tab = workspace.find(id)
    if (!tab) return
    leaveChoosers()
    workspace.activeId = tab.id
    void refreshFocus()
  }

  // Looking at a tab clears what it had for you.
  $effect(() => {
    if (active?.attention && focused && !choosing) {
      active.attention = null
      active.told = null
      const id = active.id
      tellSystem(() => svc.Withdraw(id))
    }
  })

  // The title, "(2) pipa", and the taskbar count: how many tabs need you.
  let pendingShown = 0
  $effect(() => {
    const n = workspace.tabs.filter((t) => t.attention).length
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
    room.openPanel('usage')
  }

  function openSubagent(id: string) {
    room.openPanel('subagents')
    if (active) active.subagents.selected = id
  }

  // Room: the conversation keeps its width; the side panel, then the sidebar, give way (lib/room).
  const room = new Room({
    side: () => (active && !active.dormant && !choosing ? active.side : null),
    diff: () => active?.side === 'changes' && active.changesFile !== null,
    active: () => active,
    screen: () => [workspace.activeId, choosing],
  })

  function keydown(e: KeyboardEvent) {
    // Alt+M: the active tab's model picker (the chip's hint); pressed again, it closes it. On a Mac, Option types another character.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (isMac ? e.code === 'KeyM' : e.key.toLowerCase() === 'm')) {
      if (!active || active.dormant || choosing || (!active.modelPickerOpen && layerOpen())) return
      active.modelPickerOpen = !active.modelPickerOpen
      e.preventDefault()
      return
    }
    if (!mod(e)) return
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
      workspace.reopenClosed()
    } else if (k === 't') {
      newConversation()
    } else if (k === 'o') {
      void openFolder()
    } else if (k === 'w' && workspace.activeId) {
      requestClose(workspace.activeId)
    } else if (k === 'b') {
      room.toggleSidebar()
    } else if (k === 'j' && active) {
      room.togglePanel('subagents')
    } else if (/^[1-9]$/.test(k) && workspace.tabs[Number(k) - 1]) {
      workspace.activeId = workspace.tabs[Number(k) - 1].id
    } else {
      return
    }
    e.preventDefault()
  }

  // A tab that asks for a panel (/btw in the composer) shows it.
  $effect(() => {
    const want = active?.sideRequest
    if (!want) return
    room.openPanel(want)
    if (want === 'btw') focusSideQuestion()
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
  const fileDrag = (e: DragEvent) => !!active && !active.dormant && !choosing && !!e.dataTransfer?.types.includes('Files')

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
    if (files.length) void active!.draft.attach(files)
  }
</script>

<!-- Nothing dropped may navigate the page away from the app. -->
<svelte:window bind:innerWidth={room.width} onkeydown={keydown} ondragover={(e) => e.preventDefault()} ondrop={(e) => e.preventDefault()} />

{#snippet sidebar()}
  <Sidebar
    tabs={workspace.tabs}
    resting={(t) => workspace.resting(t)}
    active={workspace.activeId}
    opening={workspace.opening?.file ?? null}
    sessions={lists.sessions}
    folder={active?.host ? '' : (active?.cwd ?? '')}
    bucket={dirname(active?.localSession ?? '')}
    profile={active?.profile ?? ''}
    repo={!!active?.changes.inRepo}
    {families}
    home={info.home ?? ''}
    profiles={lists.profiles}
    version={info.ompVersion ?? ''}
    onSettings={() => openSettings()}
    onSelect={(id) => {
      leaveChoosers()
      workspace.activeId = id
      room.closeSidebar()
    }}
    onClose={requestClose}
    onNew={newConversation}
    recent={lists.recent}
    onFolderMenu={() => void lists.refreshRecent()}
    onOpenFolder={() => {
      room.closeSidebar()
      void openFolder()
    }}
    onNewWorktree={active?.worktreeOffered && !choosing
      ? () => {
          room.closeSidebar()
          worktree.start('new', active)
        }
      : undefined}
    onOpenHost={() => {
      room.closeSidebar()
      askingHost = true
    }}
    onOpenProject={(r) => {
      room.closeSidebar()
      void openProject(r)
    }}
    onOpenSession={(s) => workspace.open(s.cwd, s.file, s.profile)}
    onRenameTab={renameTab}
    onRenameSession={(s, title) => lists.renameSession(s, title)}
    canTrash={(s) => lists.canTrash(s)}
    onDeleteSession={(s, permanent) => lists.deleteSession(s, permanent)}
    onOpenResult={openResult}
    listError={lists.error}
    onRetryList={() => lists.refresh()}
  />
{/snippet}

{#snippet sidebarButton(floating: boolean)}
  <button class={['chip sidebar-toggle', { floating }]} onclick={() => room.showSidebar()} title={t('app.showSidebar')} aria-label={t('app.showSidebar')}>
    <Icon name="panel" />
  </button>
{/snippet}

<div class="app">
  {#if room.sidebarShown}
    {#if !room.sidebarInline}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="side-scrim" onclick={() => room.closeSidebar()}></div>
      <span hidden {@attach layer(() => room.closeSidebar())}></span>
    {/if}
    <div class={['sidebar-slot', { over: !room.sidebarInline }]} style:width="{room.sidebarW}px">
      {@render sidebar()}
      <ResizeBorder {room} border="sidebar" grows="right" left="calc(100% - 1px)" label={t('app.sidebarWidth')} />
    </div>
  {/if}

  <main data-file-drop-target ondragenter={dragEnter} ondragover={dragOver} ondragleave={dragLeave} ondrop={drop}>
    {#if !room.sidebarShown && !(active && !active.dormant && !choosing)}{@render sidebarButton(true)}{/if}
    {#if workspace.choosing}
      {const l = $derived(workspace.choosing)}
      {#key l.id}
        <FolderScreen
          host={l.host}
          dir={l.dir}
          home=""
          sessions={l.sessions ?? []}
          more={l.more}
          problem={l.error}
          openFiles={new Set(workspace.tabs.filter((t) => t.host === l.host).map((t) => String(t.state?.sessionFile ?? '')))}
          multiProfile={false}
          canGoBack
          onNew={() => workspace.choose(null)}
          onOpenHost={() => {}}
          onOpen={(s) => workspace.choose(s)}
          onOpenResult={() => {}}
          onBack={() => workspace.leaveChoice()}
        />
      {/key}
    {:else if chooser}
      <FolderScreen
        dir={chooser.dir}
        home={info.home ?? ''}
        sessions={chooser.sessions}
        openFiles={new Set(workspace.tabs.map((t) => t.localSession).filter(Boolean))}
        multiProfile={lists.multiProfile}
        canGoBack={!!active}
        onNew={newConversation}
        onOpenHost={() => (askingHost = true)}
        onOpen={(s) => workspace.open(s.cwd, s.file, s.profile)}
        onOpenResult={openResult}
        onBack={() => (chooser = null)}
      />
    {:else if active?.dormant}
      <!-- A reopened tab starting its omp: the opening overlay shows; a failed start waits here for a retry. -->
      {#if active.host}
        <div class="away">
          <div class="title ellipsis">{active.title}</div>
          <div class="faint mono ellipsis">{active.host}:{active.cwd}</div>
          <p class="dim">{t('host.dormant', { host: active.host })}</p>
          {#if workspace.wakeFailed[active.id]}<p class="err selectable" role="alert">{workspace.wakeFailed[active.id]}</p>{/if}
          <button class="btn primary" onclick={() => void workspace.connect(active)}>{t(workspace.wakeUnsure[active.id] ? 'host.tryAgain' : 'host.connect')}</button>
          {#if workspace.wakeUnsure[active.id]}
            <button class="btn" onclick={() => void workspace.connect(active, true)}>{t('host.openAnyway')}</button>
            <p class="faint">{t('host.anywayHint')}</p>
          {/if}
        </div>
      {:else if workspace.wakeFailed[active.id]}
        {const gone = $derived(workspace.wakeGone[active.id])}
        <div class="closed wake">
          <span class="selectable">{gone ? workspace.wakeFailed[active.id] : t('restore.failed', { error: workspace.wakeFailed[active.id] })}</span>
          {#if gone}<button class="btn primary" onclick={() => void workspace.goElsewhere(active)}>{t('gone.elsewhere')}</button>{/if}
          {#if noModel(workspace.wakeFailed[active.id])}<button class="btn primary" onclick={() => logIn(active.dormant?.profile ?? '')}>{t('noModel.login')}</button>{/if}
          <button class="btn" onclick={() => workspace.retryWake(active)}>{t(gone ? 'gone.retry' : 'app.reopen')}</button>
        </div>
      {/if}
    {:else if active}
      <ConversationHeader
        tab={active}
        {room}
        home={info.home ?? ''}
        multiProfile={lists.multiProfile}
        {sidebarButton}
        onOpenTree={() => (treeOpen = true)}
        onWorktree={() => worktree.start('move', active)}
        onRemoveWorktree={() => removal.start(active)}
        onProfileChanged={() => workspace.readApproval(active.profile, active)}
      />
      <div class="body">
        <div class="center">
          {#key active.id}
            <Chat tab={active} onOpenSubagent={openSubagent} onFork={(file, planLost) => workspace.openCopy(active, { file, planLost })} />
          {/key}
          <Dialogs tab={active} />
          {#if active.splitCopy}
            <SplitNote
              inTab={!!workspace.holder(active)}
              onRetry={() => retryOriginal(active)}
              onGo={() => void leaveCopy(active, () => workspace.goToHolder(active))}
              onDismiss={() => active.dismissSplit()}
            />
          {/if}
          {#if active.mcp.open}<McpDialog tab={active} home={info.home ?? ''} />{/if}
          {#if active.plugins.open}<PluginsDialog tab={active} home={info.home ?? ''} />{/if}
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
              {#if active.reconnecting}
                <span role="status">{t('host.connecting', { host: active.host })}</span>
                <button class="btn" onclick={() => void svc.CancelOpen()}>{t('host.cancel')}</button>
              {:else if active.host}
                <span>{t(active.unsure ? 'host.anywayHint' : 'host.stopped', { host: active.host })}</span>
                <button class="btn primary" onclick={() => void workspace.reconnect(active)}>{t(active.unsure ? 'host.tryAgain' : 'host.reconnect')}</button>
                {#if active.unsure}<button class="btn" onclick={() => void workspace.reconnect(active, true)}>{t('host.openAnyway')}</button>{/if}
              {:else if active.folderGone}
                <span>{t('gone.stopped')}</span>
                <button class="btn primary" onclick={() => void workspace.goElsewhere(active)}>{t('gone.elsewhere')}</button>
                <button class="btn" onclick={() => active.reopen()}>{t('gone.retry')}</button>
              {:else}
                <span>{t('app.processExited')}</span>
                <button class="btn" onclick={() => active.reopen()}>{t('app.reopen')}</button>
              {/if}
            </div>
          {/if}
          {#key active.id}<Composer tab={active} home={info.home ?? ''} onOpenSubagent={openSubagent} />{/key}
        </div>
        {#if room.panelShown}
          <!-- One element either way: going over the conversation keeps the panel's state (an open diff). -->
          <div class={['side-slot', { over: !room.panelInline }]} style:width="{room.panelW}px">
            <ResizeBorder {room} border="panel" grows="left" left="0" label={t('app.panelWidth')} />
            {#if active.side === 'changes' && active.changesFile !== null}
              <ResizeBorder {room} border="list" grows="right" left="{room.listW}px" label={t('app.listWidth')} />
            {/if}
            {#if active.side === 'subagents'}
              <SubagentPanel tab={active} bind:selected={active.subagents.selected} onClose={() => (active.side = null)} />
            {:else if active.side === 'changes'}
              {#key active.id}
                <ChangesPanel tab={active} home={info.home ?? ''} listWidth={room.listW} diffWidth={room.diffW} onClose={() => (active.side = null)} />
              {/key}
            {:else if active.side === 'btw'}
              {#key active.id}
                <BtwPanel tab={active} onClose={() => (active.side = null)} />
              {/key}
            {:else if active.side === 'pins'}
              {#key active.id}
                <PinsPanel
                  tab={active}
                  onClose={() => (active.side = null)}
                  onGoTo={(key) => goToMessage(active, key)}
                />
              {/key}
            {:else if active.side === 'usage'}
              {#key active.id}
                <UsagePanel tab={active} onClose={() => (active.side = null)} />
              {/key}
            {/if}
          </div>
          {#if !room.panelInline}<span hidden {@attach layer(() => (active.side = null))}></span>{/if}
        {/if}
      </div>
    {:else}
      <Welcome
        recent={lists.recent}
        home={info.home ?? ''}
        error={globalError}
        onLogin={noModel(globalError) && workspace.failedOpen ? () => logIn(workspace.failedOpen!.profile) : null}
        omp={info.ompError ? { path: info.ompPath ?? '', from: info.ompFrom ?? '', error: info.ompError } : null}
        onOpenFolder={openFolder}
        onOpenHost={() => (askingHost = true)}
        onOpenProject={openProject}
        onLocateOmp={locateOmp}
        onRetryOmp={retryOmp}
        onOpenUrl={(url) => void svc.OpenURL(url)}
      />
    {/if}
    <Toasts tab={toastTab} onUpdateDetails={showUpdateDetails} />
    {#if loginTerm.open}<LoginDialog />{/if}
    <SessionMenu />
    {#if viewer.file}<FileViewer file={viewer.file} />{/if}
    {#if picking}
      <ProfilePicker
        folder={picking.folder}
        home={info.home ?? ''}
        profiles={lists.profiles}
        initial={picking.initial}
        onPick={(name) => {
          const dir = picking!.folder
          picking = null
          void workspace.open(dir, '', name)
        }}
        onCancel={() => (picking = null)}
      />
    {/if}
    {#if askingHost}<HostDialog initial={lastPlace} profiles={lists.multiProfile ? lists.profiles : []} onOpen={openOnHost} onCancel={() => (askingHost = false)} />{/if}
    {#if worktree.ask}<WorktreeDialog flow={worktree} bind:ask={worktree.ask} />{/if}
    {#if removal.ask}<WorktreeRemovalDialog flow={removal} ask={removal.ask} home={info.home ?? ''} />{/if}
    {#if elsewhere.ask}<ElsewhereDialog flow={elsewhere} ask={elsewhere.ask} home={info.home ?? ''} />{/if}
    {#if treeOpen && active && !active.dormant && !choosing}
      <BranchTree
        tab={active}
        onClose={() => (treeOpen = false)}
        onGoTo={(key) => {
          treeOpen = false
          goToMessage(active, key)
        }}
      />
    {/if}
    {#if closing}
      <ConfirmClose
        title={t('close.title')}
        text={t('close.text')}
        groups={closing.map((tab) => ({ name: tab.label, items: tab.closeRisks.map((r) => riskText(tab, r)) }))}
        confirm={t('close.discard')}
        stay={t('close.back')}
        onConfirm={() => void quit()}
        onCancel={() => (closing = null)}
      />
    {/if}
    {#if closingTab}
      {const tab = $derived(closingTab.tab)}
      <ConfirmClose
        title={t('closeTab.title', { tab: tab.title })}
        text={tab.closeRisks.some((r) => r !== 'draft') ? t('closeTab.losing') : ''}
        items={tab.closeRisks.filter((r) => r !== 'draft').map((r) => riskText(tab, r))}
        note={closingTab.back ? [stops(tab) && t('closeTab.schedule'), recoverable(tab)].filter(Boolean).join(' ') : ''}
        confirm={t('close.quit')}
        stay={t('closeTab.stay')}
        onConfirm={() => {
          const { close } = closingTab!
          closingTab = null
          void close()
        }}
        onCancel={() => (closingTab = null)}
      />
    {/if}
    {#if settingsDialog.section}
      <Settings
        {info}
        section={settingsDialog.section}
        profile={here?.profile ?? lentProfile(active?.accounts ?? '') ?? ''}
        tabId={here && !here.dormant ? here.id : ''}
        preset={here?.presets.active ?? ''}
        onUsage={active && !active.dormant && active.usage.available() ? showUsage : undefined}
        onOmpChanged={() => void retryOmp()}
        onConfigWritten={() => workspace.readApproval(here?.profile ?? '')}
        onClose={closeSettings}
      />
    {/if}
    {#if workspace.shownOpening && !workspace.choosing}
      {const opening = $derived(workspace.shownOpening)}
      <!-- omp starts and reads the conversation: on a large one this takes seconds. -->
      <div class="opening" role="status">
        <Kite size={22} flying />
        <div class="title ellipsis">{opening.host && !opening.file ? t('host.connecting', { host: opening.host }) : opening.file ? t('app.openingConversation', { title: opening.title }) : t('app.starting')}</div>
        {#if opening.host}
          <div class="faint mono small ellipsis">{opening.host}:{opening.cwd}</div>
          <button class="btn" onclick={() => void svc.CancelOpen()}>{t('host.cancel')}</button>
        {:else}
          <div class="faint mono small ellipsis">{shortPath(opening.cwd, info.home ?? '')}</div>
        {/if}
      </div>
    {/if}
    {#if sshQuestions.length}
      {#key sshQuestions[0].id}<SSHDialog question={sshQuestions[0]} onDone={() => sshQuestions.shift()} />{/key}
    {/if}
    {#if active && !choosing}
      <div class={['dropzone', { show: dragging }]}>
        <span>{active.draft.imagesAllowed ? t('composer.dropHere') : t('composer.imagesUnsupported')}</span>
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
    position: relative;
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
    position: relative;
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
    padding: 6px 28px;
    font-size: var(--fs-sm);
  }
  .closed .btn {
    flex: none;
  }
  .closed.wake {
    margin: auto;
  }
  .away {
    margin: auto;
    width: 520px;
    max-width: calc(100% - 40px);
    text-align: center;
  }
  .away .err {
    color: var(--err);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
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

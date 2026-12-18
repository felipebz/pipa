<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { t, useSystemLocale } from './lib/i18n.svelte'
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
    type DroppedImage,
    type SearchHit,
    type SessionSummary,
  } from './lib/bridge'
  import { TabState } from './lib/tab.svelte'
  import { basename, dirname, samePath, shortPath } from './lib/paths'
  import { dataUrl, imageFiles } from './lib/images'
  import { showProfiles, type Profile } from './lib/profiles'
  import { defaultNotifySettings, route, type AttentionEvent, type NotifySettings } from './lib/attention'
  import { truncate } from './lib/format'
  import Sidebar from './components/Sidebar.svelte'
  import Chat from './components/Chat.svelte'
  import Composer from './components/Composer.svelte'
  import Dialogs from './components/Dialogs.svelte'
  import SubagentPanel from './components/SubagentPanel.svelte'
  import ChangesPanel from './components/ChangesPanel.svelte'
  import BtwPanel from './components/BtwPanel.svelte'
  import Welcome from './components/Welcome.svelte'
  import FolderScreen from './components/FolderScreen.svelte'
  import BranchTree from './components/BranchTree.svelte'
  import ProfileBadge from './components/ProfileBadge.svelte'
  import ProfilePicker from './components/ProfilePicker.svelte'
  import ConfirmClose from './components/ConfirmClose.svelte'
  import Kite from './components/Kite.svelte'
  import NotifyMenu from './components/NotifyMenu.svelte'
  import ApprovalMenu from './components/ApprovalMenu.svelte'

  let tabs = $state<TabState[]>([])
  let activeId = $state<string | null>(null)
  let sessions = $state<any[]>([])
  let recent = $state<{ dir: string; profile: string }[]>([])
  let profiles = $state<Profile[]>([])
  /** a folder waiting for its profile to be picked */
  let picking = $state<{ folder: string; initial: string } | null>(null)
  /** a folder just opened, showing its conversations before anything starts */
  let chooser = $state<{ dir: string; profile: string; sessions: any[] } | null>(null)
  const multiProfile = $derived(showProfiles(profiles))
  let info = $state<any>({})
  /** the tab being opened: omp starting and, for a saved conversation, reading it */
  let opening = $state<{ cwd: string; file: string; title: string } | null>(null)
  let globalError = $state('')
  /** the side panel on show: subagents, the changes, side questions, or none */
  let side = $state<'subagents' | 'changes' | 'btw' | null>('subagents')
  let selectedSub = $state<string | null>(null)
  let sidebarOpen = $state(true)
  /** the conversation tree of the active tab is open */
  let treeOpen = $state(false)
  /** the user tried to close the window while these tabs were working */
  let closing = $state<TabState[] | null>(null)
  /** the window has the focus: events of the tab on show need no mark */
  let focused = $state(true)
  let notifySettings = $state<NotifySettings>(defaultNotifySettings)

  const active = $derived(tabs.find((t) => t.id === activeId))

  // Closing ends every conversation: ask first when one is working or waits for an answer.
  function closeRequested() {
    void svc.CloseSeen()
    const working = tabs.filter((t) => t.working || t.ui.length > 0)
    if (working.length) closing = working
    else void svc.Quit()
  }

  // Frames for tabs that are still opening are held until the tab exists.
  const pending = new Map<string, any[]>()

  async function refreshLists() {
    try {
      sessions = (await svc.Sessions(200)) ?? []
    } catch {
      sessions = []
    }
    try {
      recent = (await svc.RecentProjects()) ?? []
    } catch {
      recent = []
    }
    await refreshProfiles()
  }

  async function renameTab(tab: TabState, title: string) {
    await call(tab.id, 'set_session_name', { name: title })
    await tab.refresh()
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
      info = i
      useSystemLocale(i.locale)
      if (i.ompError) globalError = i.ompError
    })
    void (async () => {
      for (const dir of (await svc.StartupFolders()) ?? []) await openTab(dir, '', await svc.FolderProfile(dir))
    })()
    void svc.NotifySettings().then((s) => (notifySettings = s))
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
    const offDropped = onFilesDropped((files) => void attachDropped(files))
    const offClose = onCloseRequested(closeRequested)
    const offActivate = onActivateTab(showTab)
    const offFocus = onFocusChanged(refreshFocus)
    window.addEventListener('focus', refreshFocus)
    window.addEventListener('blur', refreshFocus)
    // The Go side watches the session folders.
    const offSessions = onSessionsChanged(refreshLists)
    return () => {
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

  async function openTab(cwd: string, sessionFile = '', profile = '') {
    if (opening) return
    chooser = null
    const existing = sessionFile && tabs.find((t) => t.state?.sessionFile === sessionFile)
    if (existing) {
      activeId = existing.id
      return
    }
    // A past conversation opened over a new one nobody used yet takes its place. Decided
    // now: the draft in the composer is the active tab's until the new tab shows.
    const prev = active
    const replace = !!sessionFile && !!prev && untouched(prev)
    const known = sessionFile ? sessions.find((s) => samePath(s.file, sessionFile)) : undefined
    opening = { cwd, file: sessionFile, title: known?.title || known?.preview || basename(cwd) }
    globalError = ''
    try {
      const r = await svc.OpenTab(cwd, sessionFile, profile)
      const tab = new TabState(r.id, r.cwd, r.state, r.profile)
      tab.onAttention = (e) => void attend(tab, e)
      tabs.push(tab)
      activeId = tab.id
      selectedSub = null
      for (const f of pending.get(r.id) ?? []) tab.handle(f)
      pending.delete(r.id)
      void tab.loadApproval()
      if (sessionFile) await tab.loadHistory()
      else void tab.refresh()
      if (replace && samePath(prev!.cwd, tab.cwd)) void closeTab(prev!.id)
    } catch (e) {
      globalError = errorText(e)
      if (active) active.toast('error', globalError)
    } finally {
      opening = null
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
    return tab.transcript.messages.length === 0 && !tab.attachments.length && !tab.working && !tab.ui.length && !draft.trim()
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

  async function closeTab(id: string) {
    const i = tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    tabs.splice(i, 1)
    if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null
    void svc.Withdraw(id)
    await svc.CloseTab(id)
    void refreshLists()
  }

  // A tab needs you: attention.ts decides where that shows, given the focus;
  // the Go side shows it outside the window.
  async function refreshFocus() {
    const was = focused
    focused = await svc.WindowFocused()
    // Back from an editor or a terminal: the files may have changed there.
    if (focused && !was) active?.refreshChanges()
  }

  // The tab on show reads its changes when it shows.
  $effect(() => {
    activeId
    untrack(() => active?.refreshChanges(0))
  })

  async function attend(tab: TabState, e: AttentionEvent) {
    await refreshFocus()
    const r = route(e, focused, tab.id === activeId && !chooser, notifySettings)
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

  function setNotify(s: NotifySettings) {
    notifySettings = s
    void svc.SetNotifySettings(s)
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

  function openSubagent(id: string) {
    side = 'subagents'
    selectedSub = id
  }

  function keydown(e: KeyboardEvent) {
    const mod = e.ctrlKey || e.metaKey
    if (!mod || picking) return
    const k = e.key.toLowerCase()
    if (k === 't') {
      newConversation()
    } else if (k === 'o') {
      void openFolder()
    } else if (k === 'w' && activeId) {
      void closeTab(activeId)
    } else if (k === 'b') {
      sidebarOpen = !sidebarOpen
    } else if (k === 'j') {
      side = side === 'subagents' ? null : 'subagents'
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
    side = want
    active!.sideRequest = null
  })

  // A tab whose first subagent appears opens the panel once.
  let seenSubs = new Set<string>()
  $effect(() => {
    if (active && active.subagentList.length && !seenSubs.has(active.id)) {
      seenSubs.add(active.id)
      if (side !== 'changes' && side !== 'btw') side = 'subagents'
    }
  })

  // Images dropped on the conversation go to the active tab's draft. WebView2
  // gives the page the files: the handlers below take them and stop the
  // event before the Wails runtime's own listeners on <html>. WebKitGTK gives
  // the page only file URIs, so there Wails takes the drop natively (the
  // data-file-drop-target on <main>, EnableFileDrop) and the Go side sends
  // the files' bytes (attachDropped).
  let dragDepth = 0
  let dragging = $state(false)
  const fileDrag = (e: DragEvent) => !!active && !chooser && !!e.dataTransfer?.types.includes('Files')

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
    const files = imageFiles(e.dataTransfer)
    if (files.length) void active!.attach(files)
    else active!.toast('warning', t('composer.dropImagesOnly'))
  }

  async function attachDropped(files: DroppedImage[]) {
    const tab = active
    if (!tab) return
    const images: File[] = []
    for (const f of files) {
      if (f.error === 'notImage') tab.toast('warning', t('composer.dropImagesOnly'))
      else if (f.error) tab.toast('error', t(f.error === 'tooLarge' ? 'composer.imageTooLarge' : 'composer.imageUnreadable', { name: f.name }))
      else images.push(new File([await (await fetch(dataUrl(f))).blob()], f.name, { type: f.mimeType }))
    }
    await tab.attach(images)
  }
</script>

<!-- Nothing dropped may navigate the page away from the app. -->
<svelte:window onkeydown={keydown} ondragover={(e) => e.preventDefault()} ondrop={(e) => e.preventDefault()} />

<div class="app">
  {#if sidebarOpen}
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
      onSelect={(id) => {
        activeId = id
        selectedSub = null
        chooser = null
      }}
      onClose={closeTab}
      onNew={newConversation}
      onOpenFolder={openFolder}
      onOpenSession={(s) => openTab(s.cwd, s.file, s.profile)}
      onRenameTab={renameTab}
      onRenameSession={renameSession}
      onDeleteSession={deleteSession}
      onOpenResult={openResult}
    />
  {/if}

  <main data-file-drop-target ondragenter={dragEnter} ondragover={dragOver} ondragleave={dragLeave} ondrop={drop}>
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
        onBack={() => (chooser = null)}
      />
    {:else if active}
      <header class="head">
        {#if multiProfile || active.profile}<ProfileBadge name={active.profile} />{/if}
        <div class="titles">
          <div class="title ellipsis">{active.title}</div>
          <div class="path faint mono ellipsis">{shortPath(active.cwd, info.home ?? '')}</div>
        </div>
        <span class="spacer"></span>
        {#each Object.entries(active.statuses) as [k, v] (k)}
          <span class="status faint ellipsis" title={k}>{v}</span>
        {/each}
        <button class="chip" onclick={() => (treeOpen = true)} title={t('tree.openHint')}>{t('tree.open')}</button>
        <button class="chip" onclick={() => active.newSession()} title={t('app.newSessionHint')}>{t('app.newSession')}</button>
        <button class="chip" class:on={side === 'btw'} onclick={() => (side = side === 'btw' ? null : 'btw')} title={t('btw.hint')}>
          {t('btw.chip')}
          {#if active.btwRunning}<span class="count">…</span>{/if}
        </button>
        <button class="chip" class:on={side === 'changes'} onclick={() => (side = side === 'changes' ? null : 'changes')} title={t('changes.hint')}>
          {t('changes.title')}
          {#if active.changes?.repo ? active.shownChanges.length : active.touched.size}<span class="faint">{active.changes?.repo ? active.shownChanges.length : active.touched.size}</span>{/if}
        </button>
        <button class="chip" class:on={side === 'subagents'} onclick={() => (side = side === 'subagents' ? null : 'subagents')} title={t('app.subagentsHint')}>
          {t('app.subagents')}
          {#if active.runningSubagents}<span class="count">{active.runningSubagents}</span>{:else if active.subagentList.length}<span class="faint">{active.subagentList.length}</span>{/if}
        </button>
        {#key active.id}
          <ApprovalMenu tab={active} onProfileChanged={() => tabs.filter((x) => x !== active && x.profile === active.profile).forEach((x) => x.loadApproval())} />
        {/key}
        <NotifyMenu settings={notifySettings} onChange={setNotify} />
      </header>
      <div class="body">
        <div class="center">
          {#key active.id}
            <Chat tab={active} onOpenSubagent={openSubagent} onFork={(file) => openTab(active.cwd, file, active.profile)} />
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
        {#if side === 'subagents'}
          <SubagentPanel tab={active} bind:selected={selectedSub} onClose={() => (side = null)} />
        {:else if side === 'changes'}
          {#key active.id}
            <ChangesPanel tab={active} onClose={() => (side = null)} />
          {/key}
        {:else if side === 'btw'}
          {#key active.id}
            <BtwPanel tab={active} onClose={() => (side = null)} />
          {/key}
        {/if}
      </div>
      <div class="toasts">
        {#each active.toasts as toast (toast.id)}
          <div class="toast {toast.level}">
            <span class="selectable">{toast.text}</span>
            {#if toast.url}<button class="btn" onclick={() => svc.OpenURL(toast.url!)}>{t('app.openLink')}</button>{/if}
            <button class="x" onclick={() => active.dismiss(toast.id)}>✕</button>
          </div>
        {/each}
      </div>
    {:else}
      <Welcome {recent} home={info.home ?? ''} error={globalError} onOpenFolder={openFolder} onOpenProject={(r) => chooseIn(r.dir, r.profile)} />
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
    {#if treeOpen && active && !chooser}
      <BranchTree tab={active} onClose={() => (treeOpen = false)} />
    {/if}
    {#if closing}
      <ConfirmClose busy={closing} onQuit={() => void svc.Quit()} onCancel={() => (closing = null)} />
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
    min-width: 0;
    line-height: 1.2;
  }
  .title {
    font-weight: 600;
  }
  .path {
    font-size: var(--fs-xs);
  }
  .spacer {
    flex: 1;
  }
  .status {
    font-size: var(--fs-xs);
    max-width: 220px;
  }
  .dropzone {
    position: absolute;
    inset: 8px;
    display: none;
    align-items: center;
    justify-content: center;
    border: 2px dashed var(--accent);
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
    color: var(--text);
    background: var(--bg-hover);
  }
  .count {
    font-size: var(--fs-xs);
    color: var(--accent-ink);
    background: var(--accent);
    border-radius: var(--radius);
    padding: 0 5px;
    font-weight: 700;
  }
  .body {
    flex: 1;
    display: flex;
    min-height: 0;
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
    border-left: 3px solid var(--accent);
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

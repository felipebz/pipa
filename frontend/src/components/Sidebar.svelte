<script lang="ts" module>
  let keptFilter = ''
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import { type TabState } from '../lib/tab.svelte'
  import StatusDot from './StatusDot.svelte'
  import { t as tr, tn } from '../lib/i18n.svelte'
  import { relTime } from '../lib/format'
  import { basename, isInside, samePath, shortPath } from '../lib/paths'
  import { inFolder, type SessionFamilies } from '../lib/sessionFamily.svelte'
  import { errorText, type SearchHit, type SessionSummary } from '../lib/bridge'
  import { snippet } from '../lib/search'
  import { sessionTip } from '../lib/sessionRow'
  import { MessageSearch, PAGE, matchesFilter, searchable as canSearch } from '../lib/sessionSearch.svelte'
  import { showProfiles, type Profile } from '../lib/profiles'
  import { progress } from '../lib/todos'
  import FolderMenu from './FolderMenu.svelte'
  import { scheduleOf, scheduleState } from '../lib/schedules.svelte'
  import Icon from './Icon.svelte'
  import { sessionMenu } from '../lib/sessionMenu.svelte'
  import { focusOnMount, selectOnMount } from '../lib/focus'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'

  let {
    tabs,
    resting,
    active,
    opening,
    sessions,
    folder,
    bucket,
    profile,
    repo,
    families,
    home,
    profiles,
    version,
    onSettings,
    onSelect,
    onClose,
    onNew,
    recent,
    onFolderMenu,
    onOpenFolder,
    onNewWorktree,
    onOpenHost,
    onOpenProject,
    onOpenSession,
    onRenameTab,
    onRenameSession,
    canTrash,
    onDeleteSession,
    onOpenResult,
    listError,
    onRetryList,
  }: {
    tabs: TabState[]
    /** why a tab has no omp for now, null when that is not to be said */
    resting: (t: TabState) => 'asleep' | 'notConnected' | null
    active: string | null
    /** the saved conversation being opened, null for none */
    opening: string | null
    sessions: any[]
    folder: string
    /** The folder omp keeps the active tab's sessions in. */
    bucket: string
    /** the active tab's */
    profile: string
    /** the folder is in a git repository, which may have other checkouts */
    repo: boolean
    families: SessionFamilies
    home: string
    profiles: Profile[]
    version: string
    onSettings: () => void
    onSelect: (id: string) => void
    onClose: (id: string) => void
    onNew: () => void
    /** the folders opened last, here and on other machines */
    recent: { host: string; dir: string; profile: string }[]
    /** the folder icon's menu opens: recent is to be read again */
    onFolderMenu: () => void
    onOpenFolder: () => void
    /** a new conversation in a worktree of the folder on show; none when it cannot have one */
    onNewWorktree?: () => void
    /** a folder on another machine */
    onOpenHost: () => void
    onOpenProject: (r: { host: string; dir: string; profile: string }) => void
    onOpenSession: (s: any) => void
    onRenameTab: (t: TabState, title: string) => Promise<void>
    onRenameSession: (s: any, title: string) => Promise<void>
    /** whether deleting a conversation moves it to the trash; false where there is none and it goes for good */
    canTrash: (s: any) => Promise<boolean>
    /** permanent: the user was told there is no trash for it */
    onDeleteSession: (s: any, permanent: boolean) => Promise<void>
    /** opens a conversation found in the search at one of its messages */
    onOpenResult: (s: SessionSummary, hit: SearchHit, query: string) => void
    /** the conversations could not be read again: why; the list is the last one read */
    listError: string
    onRetryList: () => void
  } = $props()

  // One row at a time is renamed or asked about; keys are 'tab:<id>' or a session file.
  let editing = $state<string | null>(null)
  let draft = $state('')
  let confirming = $state<string | null>(null)
  let busy = $state<string | null>(null)
  let failure = $state<{ key: string; message: string } | null>(null)

  function startRename(key: string, title: string) {
    confirming = null
    failure = null
    editing = key
    draft = title
  }

  async function run(key: string, action: () => Promise<void>) {
    busy = key
    failure = null
    try {
      await action()
    } catch (e) {
      failure = { key, message: errorText(e) }
    } finally {
      busy = null
    }
  }

  async function commitRename(key: string, current: string, rename: (title: string) => Promise<void>) {
    const title = draft.trim()
    editing = null
    if (!title || title === current) return
    await run(key, () => rename(title))
  }

  function renameKeys(e: KeyboardEvent, key: string, current: string, rename: (title: string) => Promise<void>) {
    e.stopPropagation()
    if (e.key === 'Enter') {
      // The field goes away: the key would act on what takes the focus.
      e.preventDefault()
      void commitRename(key, current, rename)
    }
    if (e.key === 'Escape') editing = null
  }

  // F2 renames and Delete asks to remove the focused conversation, as in omp's picker.
  /** Enter or Space on the item itself (not a control inside it): it is what a button answers to. */
  function pressed(e: KeyboardEvent) {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return false
    e.preventDefault()
    return true
  }

  function sessionKeys(e: KeyboardEvent, s: any) {
    if (e.target !== e.currentTarget) return
    if (pressed(e)) onOpenSession(s)
    else if (e.key === 'F2') startRename(s.file, s.title || s.preview)
    else if (e.key === 'Delete') askDelete(s)
  }

  /** where the conversation asked about goes: the trash, or nowhere it comes back from; null until the system says */
  let toTrash = $state<boolean | null>(null)

  function askDelete(s: any) {
    editing = null
    failure = null
    confirming = s.file
    toTrash = null
    // A system that cannot say is asked for the trash: failing there loses nothing.
    const told = (ok: boolean) => confirming === s.file && (toTrash = ok)
    canTrash(s).then(told, () => told(true))
  }

  // The active tab's row comes into sight in its list, the keyboard focus staying where it is.
  let openList = $state<HTMLDivElement>()
  $effect(() => {
    void [active, tabs.map((t) => t.id)]
    openList?.querySelector('.item.active')?.scrollIntoView({ block: 'nearest' })
  })

  // The filter is the workspace's, not the sidebar's: hiding the sidebar (Ctrl+B) keeps it.
  let filter = $state(keptFilter)
  let filterInput = $state<HTMLInputElement>()
  function clearFilter() {
    filter = ''
    filterInput?.focus()
  }
  $effect(() => {
    keptFilter = filter
  })
  // 'folder' shows only the active tab's folder, like omp --resume; 'all' every project.
  let scope = $state<'folder' | 'all'>(localStorage.getItem('pipa.scope') === 'all' ? 'all' : 'folder')
  $effect(() => localStorage.setItem('pipa.scope', scope))
  // null: every profile; otherwise one profile's name ("" is the default).
  let profileFilter = $state<string | null>(localStorage.getItem('pipa.profile'))
  $effect(() => {
    if (profileFilter === null) localStorage.removeItem('pipa.profile')
    else localStorage.setItem('pipa.profile', profileFilter)
  })

  const multi = $derived(showProfiles(profiles))
  // A filter on a profile that is gone shows everything.
  const byProfile = $derived(multi && profileFilter !== null && profiles.some((p) => p.name === profileFilter))
  const byFolder = $derived(scope === 'folder' && !!folder)
  // The folder's other checkouts, its repository's worktrees, count as it: they come in once omp said which.
  const place = $derived({ cwd: folder, bucket, profile })
  const family = $derived(families.dirs(place))
  $effect(() => {
    void sessions
    const at = place
    if (byFolder && repo) void untrack(() => families.ask(at))
  })
  const openFiles = $derived(new Set(tabs.map((t) => t.localSession).filter(Boolean)))
  const inScope = (s: SessionSummary) => (!byProfile || (s.profile ?? '') === profileFilter) && (!byFolder || inFolder(s, place) || family.some((d) => isInside(s.file, d)))
  /** a conversation's folder, where the list shows more than one */
  const folderOf = (s: SessionSummary) => (byFolder && inFolder(s, place) ? '' : basename(s.cwd))
  const listed = $derived(sessions.filter((s) => !openFiles.has(s.file) && inScope(s) && matchesFilter(s, filter)))
  // A page at a time: past it, the list says how many more there are.
  let limit = $state(PAGE)
  $effect(() => {
    void [filter, scope, profileFilter, folder]
    limit = PAGE
  })
  const shown = $derived(listed.slice(0, limit))
  /** the folder's conversations are all open in tabs: none other is saved */
  const allOpen = $derived(byFolder && sessions.some((s) => openFiles.has(s.file) && inScope(s)))

  // The filter also searches the messages of every conversation in scope,
  // the far ones included: the Go side reads them a session at a time and
  // sends the results as it finds them.
  const query = $derived(filter.trim())
  const searchable = $derived(canSearch(query))
  const messages = new MessageSearch('sidebar')
  $effect(() => messages.listen())
  $effect(() =>
    messages.run(query, {
      folder: byFolder ? folder : '',
      bucket: byFolder ? bucket : '',
      family: byFolder ? family : [],
      profile: byProfile ? (profileFilter ?? '') : '',
      anyProfile: !byProfile,
    }),
  )
  const found = $derived(messages.found)
  const searching = $derived(messages.searching)
  const searched = $derived(messages.searched)

  /** where the folder icon's menu is, while it is open */
  let folderMenu = $state<{ x: number; y: number } | null>(null)
  function openFolderMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    folderMenu = { x: r.left, y: r.bottom + 4 }
    onFolderMenu()
  }
</script>

<nav class="side">
  <div class="top">
    <span class="brand"><Kite size={11} />pipa</span>
    <span class="spacer"></span>
    <button class="btn ghost icon" onclick={openFolderMenu} title={tr('sidebar.openFolder')} aria-label={tr('sidebar.openFolder')} aria-haspopup="menu" aria-expanded={!!folderMenu}><Icon name="folder" /></button>
    {#if folderMenu}<FolderMenu {recent} {home} at={folderMenu} {onOpenFolder} {onNewWorktree} {onOpenHost} {onOpenProject} onClose={() => (folderMenu = null)} />{/if}
    <button class="btn ghost icon" onclick={onNew} title={tr('sidebar.newConversation')} aria-label={tr('sidebar.newConversation')}><Icon name="edit" /></button>
  </div>

  {#if tabs.length}
    <div class="section">{tr('sidebar.open')}</div>
    <div class="group tabs" bind:this={openList}>
      {#each tabs as t (t.id)}
        <div class={['item', { active: t.id === active }]} role="button" tabindex="0" oncontextmenu={(e) => sessionMenu.show(e, t.localSession, t.dormant ? '' : t.id)} onclick={() => onSelect(t.id)} onkeydown={(e) => pressed(e) && onSelect(t.id)}>
          <StatusDot state={t.phase} />
          <div class="txt">
            <div class="head-row">
              {#if editing === 'tab:' + t.id}
                <input
                  class="rename"
                  aria-label={tr('sidebar.rename')}
                  bind:value={draft}
                  {@attach selectOnMount}
                  onclick={(e) => e.stopPropagation()}
                  onkeydown={(e) => renameKeys(e, 'tab:' + t.id, t.title, (title) => onRenameTab(t, title))}
                  onblur={() => (editing = null)}
                />
              {:else}
                <span class="ellipsis">{t.label}</span>
                {#if multi || t.profile}<ProfileBadge name={t.profile} />{/if}
              {/if}
            </div>
            {#if failure?.key === 'tab:' + t.id}
              <div class="sub fail">{failure?.message}</div>
            {:else}
              {const plan = $derived(t.todos.length && !t.todoHidden ? progress(t.todos) : null)}
              <div class="sub faint ellipsis">{t.phase === 'idle' ? '' : tr(`phase.${t.phase}`) + ' · '}{t.host ? `${t.host}:` : ''}{basename(t.cwd)}{plan?.total ? ` · ${plan.done}/${plan.total}` : ''}{t.goal ? ` · ◎ ${tr(`sidebar.goal.${t.goal.goal.status}`)}` : ''}{t.subagents.running ? ' · ' + tr('sidebar.subagents', { n: t.subagents.running }) : ''}</div>
            {/if}
          </div>
          {const rest = $derived(resting(t))}
          {#if t.told}
            {const label = $derived([...(t.told.text ? [tr('sidebar.told', { text: t.told.text })] : []), ...(t.told.tans ?? [])].join('\n'))}
            <span class="told" role="img" title={label} aria-label={label}><Icon name="bell" size={12} /></span>
          {/if}
          {const sched = $derived(scheduleOf(t))}
          {#if sched}
            {const label = $derived(tr('sidebar.schedule', { when: scheduleState(sched) }))}
            <span class="sched" role="img" title={label} aria-label={label}><Icon name="clock" size={12} /></span>
          {/if}
          {#if rest}<span class="asleep" role="img" title={tr(`sidebar.${rest}`)} aria-label={tr(`sidebar.${rest}`)}><Icon name="moon" size={12} /></span>{/if}
          {#if t.jobs.running}
            {const label = $derived(tn('jobs.left', t.jobs.running))}
            <span class="jobs-left" role="img" title={label} aria-label={label}><Icon name="terminal" size={12} /></span>
          {/if}
          {#if busy === 'tab:' + t.id}
            <Kite size={10} flying />
          {:else if editing !== 'tab:' + t.id}
            <span class="actions">
              <button class="x" onclick={(e) => { e.stopPropagation(); startRename('tab:' + t.id, t.title) }} title={tr('sidebar.rename')} aria-label={tr('sidebar.rename')}><Icon name="edit" size={12} /></button>
              <button class="x" onclick={(e) => { e.stopPropagation(); onClose(t.id) }} title={tr('sidebar.close')} aria-label={tr('sidebar.close')}>✕</button>
            </span>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <div class="section row">
    <span class="ellipsis">{tr('sidebar.conversations')}</span>
    <span class="spacer"></span>
    <div class="seg" role="group" aria-label={tr('sidebar.scope')}>
      <button class={{ on: scope === 'folder' }} disabled={!folder} onclick={() => (scope = 'folder')} title={folder ? shortPath(folder, home) : tr('sidebar.openFolderToFilter')}>{tr('sidebar.folder')}</button>
      <button class={{ on: scope === 'all' || !folder }} onclick={() => (scope = 'all')}>{tr('sidebar.all')}</button>
    </div>
  </div>
  {#if byFolder}<div class="scope faint ellipsis" title={folder}>{shortPath(folder, home)}</div>{/if}
  <div class="filters">
    <div class="field">
      <input class="filter" placeholder={tr('sidebar.filter')} bind:value={filter} bind:this={filterInput} />
      {#if filter}
        <button class="clear" onclick={clearFilter} title={tr('sidebar.clearFilter')} aria-label={tr('sidebar.clearFilter')}>✕</button>
      {/if}
    </div>
    {#if multi}
      <select
        class={['pf', { on: byProfile }]}
        aria-label={tr('sidebar.profileFilter')}
        title={tr('sidebar.profileFilter')}
        value={byProfile ? profileFilter : '*'}
        onchange={(e) => (profileFilter = e.currentTarget.value === '*' ? null : e.currentTarget.value)}
      >
        <option value="*">{tr('sidebar.allProfiles')}</option>
        {#each profiles as p (p.name)}<option value={p.name}>{p.name || tr('profile.default')}</option>{/each}
      </select>
    {/if}
  </div>
  {#if listError && sessions.length}
    <div class="list-error" role="alert" title={listError}>
      <span>{tr('sidebar.listStale')}</span>
      <button class="link" onclick={onRetryList}>{tr('sidebar.retry')}</button>
    </div>
  {/if}
  <div class="group scroll">
    {#each shown as s (s.file)}
      {const label = $derived(s.title || s.preview)}
      <div
        class={['item', { asking: confirming === s.file, opening: !!opening && samePath(opening, s.file) }]}
        role="button"
        tabindex="0"
        oncontextmenu={(e) => sessionMenu.show(e, s.file)}
        onclick={() => editing !== s.file && confirming !== s.file && busy !== s.file && onOpenSession(s)}
        onkeydown={(e) => sessionKeys(e, s)}
        title={sessionTip(s, home)}
      >
        <div class="txt">
          <div class="head-row">
            {#if editing === s.file}
              <input
                class="rename"
                aria-label={tr('sidebar.rename')}
                bind:value={draft}
                {@attach selectOnMount}
                onclick={(e) => e.stopPropagation()}
                onkeydown={(e) => renameKeys(e, s.file, label, (title) => onRenameSession(s, title))}
                onblur={() => (editing = null)}
              />
            {:else}
              <span class="ellipsis">{label}</span>
              {#if multi && !byProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
              {#if confirming !== s.file && failure?.key !== s.file}<span class="when faint">{relTime(s.modified)}</span>{/if}
            {/if}
          </div>
          {#if confirming === s.file}
            <!-- The focus starts on Cancel: Enter after Delete takes nothing away. -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="sub ask" onkeydown={(e) => e.key === 'Escape' && (confirming = null)}>
              <span>
                {#if toTrash === false}
                  {s.branches > 1 ? tr('sidebar.deleteBranches', { n: s.branches }) : tr('sidebar.deleteOne')}
                {:else}
                  {s.branches > 1 ? tr('sidebar.trashBranches', { n: s.branches }) : tr('sidebar.trashOne')}
                {/if}
              </span>
              <button
                class="danger"
                disabled={toTrash === null}
                onclick={(e) => {
                  e.stopPropagation()
                  confirming = null
                  void run(s.file, () => onDeleteSession(s, toTrash === false))
                }}>{toTrash === false ? tr('sidebar.delete') : tr('sidebar.trash')}</button
              >
              <button
                {@attach focusOnMount}
                onclick={(e) => {
                  e.stopPropagation()
                  confirming = null
                }}>{tr('sidebar.cancel')}</button
              >
            </div>
          {:else if failure?.key === s.file}
            <div class="sub fail">{failure?.message}</div>
          {:else if folderOf(s)}
            <div class="sub faint ellipsis">{folderOf(s)}</div>
          {/if}
        </div>
        {#if busy === s.file || (opening && samePath(opening, s.file))}
          <Kite size={10} flying />
        {:else if editing !== s.file && confirming !== s.file}
          <span class="actions">
            <button class="x" onclick={(e) => { e.stopPropagation(); startRename(s.file, label) }} title={tr('sidebar.renameKey')} aria-label={tr('sidebar.renameKey')}><Icon name="edit" size={12} /></button>
            <button class="x" onclick={(e) => { e.stopPropagation(); askDelete(s) }} title={tr('sidebar.deleteKey')} aria-label={tr('sidebar.deleteKey')}><Icon name="trash" size={12} /></button>
          </span>
        {/if}
      </div>
    {/each}
    {#if listed.length > shown.length}
      <button class="link more-list" onclick={() => (limit += PAGE)}>{tr('search.showMore', { n: listed.length - shown.length })}</button>
    {/if}
    {#if shown.length === 0 && !searchable}
      <div class="faint none">
        {#if listError && !sessions.length}
          <span title={listError}>{tr('sidebar.listFailed')}</span> <button class="link" onclick={onRetryList}>{tr('sidebar.retry')}</button>
        {:else if byFolder && !filter && !byProfile && allOpen}
          {tr('sidebar.noOtherInFolder')}
        {:else if byFolder && !filter && !byProfile}
          {tr('sidebar.noneInFolder')} <button class="link" onclick={() => (scope = 'all')}>{tr('sidebar.showAll')}</button>
        {:else}
          {tr('sidebar.nothing')}
        {/if}
      </div>
    {/if}
    {#if searchable}
      <div class="found-head">
        <span>{tr('sidebar.inMessages')}</span>
        {#if searching}<Kite size={9} flying />{/if}
      </div>
      {#each found as r (r.session.file)}
        {const s = $derived(r.session)}
        {const hits = $derived(r.hits ?? [])}
        <div class="result">
          <div class="item" role="button" tabindex="0" oncontextmenu={(e) => sessionMenu.show(e, s.file)} onclick={() => onOpenResult(s, hits[0], searched)} onkeydown={(e) => pressed(e) && onOpenResult(s, hits[0], searched)} title={sessionTip(s, home)}>
            <div class="txt">
              <div class="head-row">
                <span class="ellipsis">{s.title || s.preview}</span>
                {#if multi && !byProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
                <span class="when faint">{relTime(s.modified)}</span>
              </div>
              {#if folderOf(s)}<div class="sub faint ellipsis">{folderOf(s)}</div>{/if}
            </div>
          </div>
          {#each hits as h, i (i)}
            <button class="hit" onclick={() => onOpenResult(s, h, searched)}>
              {#each snippet(h.text, searched, { before: h.before, after: h.after, lead: 30, length: 110 }) as p, j (j)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}
            </button>
          {/each}
          {#if r.more}<div class="more faint">{tr('sidebar.moreHits')}</div>{/if}
        </div>
      {/each}
      {#if !searching && found.length === 0}
        <div class="faint none">{tr('sidebar.noHits')}</div>
      {/if}
    {/if}
  </div>

  <div class="foot faint">
    <span>{version ? `omp ${version}` : ''}</span>
    <span class="spacer"></span>
    <button class="gear" aria-label={tr('settings.open')} title={tr('settings.open')} onclick={onSettings}>
      <Icon name="settings" size={13} />
    </button>
  </div>
</nav>

<style>
  .side {
    flex: 1;
    min-width: 0;
    background: var(--bg-side);
    /* Unseen, the tones tell the two apart: it keeps the strip that resizes off the scrollbar. */
    border-right: 1px solid transparent;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .top {
    display: flex;
    align-items: center;
    height: 44px;
    padding: 0 8px 0 16px;
    flex: none;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font: 600 calc(14px * var(--ui-scale)) var(--mono);
  }
  .spacer {
    flex: 1;
  }
  .icon {
    padding: 0 7px;
    font-size: var(--fs-sm);
  }
  .section {
    padding: 14px 16px 6px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-faint);
    flex: none;
  }
  .row {
    display: flex;
    align-items: center;
    padding-right: 12px;
  }
  /* Whole, however narrow: the title beside it is cut instead. */
  .seg {
    display: flex;
    flex: none;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    overflow: hidden;
    font-weight: 500;
  }
  .seg button {
    padding: 1px 8px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .seg button.on {
    background: var(--sel-bg);
    color: var(--text);
  }
  .seg button:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .scope {
    padding: 0 16px 6px;
    font-size: var(--fs-sm);
    flex: none;
  }
  .link {
    color: var(--accent-2);
    text-decoration: underline;
    font-size: var(--fs-sm);
  }
  .group {
    padding: 0 8px;
  }
  /* Many open tabs scroll among themselves: the filter and the footer stay in the window. */
  .tabs {
    max-height: 50%;
    min-height: 0;
    overflow-y: auto;
  }
  /* Drawn inside the row: the edges of its list would cut a ring around it. */
  .item:focus-visible {
    outline-offset: -1.5px;
  }
  .scroll {
    flex: 1;
    overflow-y: auto;
    /* In a low window the open tabs give way: what the filter finds has a row to show in. */
    min-height: calc(52px * var(--ui-scale));
  }
  .item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border-radius: var(--radius);
    cursor: pointer;
  }
  /* A row of one line is lower than the fade before its buttons. */
  .scroll .item {
    overflow: hidden;
  }
  /* --row-bg lets the row actions cover the text with the row's own background. */
  .item:hover,
  .item:focus-visible,
  .item:has(:focus-visible),
  .item.asking,
  .item.opening {
    --row-bg: var(--hover-bg);
    background: var(--row-bg);
  }
  .item.active {
    --row-bg: var(--sel-bg);
    background: var(--row-bg);
  }
  /* A short mark by the row's left edge, its own shape: it does not follow the row's rounded corners. */
  .item.opening::before {
    content: '';
    position: absolute;
    left: 2px;
    top: 50%;
    transform: translateY(-50%);
    width: 3px;
    height: 16px;
    border-radius: 2px;
    background: var(--accent-2);
  }
  /* Shown over the end of the row instead of keeping room for it. */
  .actions {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    display: none;
    align-items: center;
    gap: 2px;
    padding: 2px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
  }
  /* The text fades out before the buttons instead of running under them. */
  .actions::before {
    content: '';
    position: absolute;
    /* Past the 1px border, which sits outside the padding box it is placed in. */
    right: calc(100% + 1px);
    top: -8px;
    bottom: -8px;
    width: 28px;
    background: linear-gradient(to right, transparent, var(--row-bg));
  }
  .item:hover .actions,
  .item:focus-visible .actions,
  .item:has(:focus-visible) .actions {
    display: flex;
  }
  .txt {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .head-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .filters {
    display: flex;
    gap: 6px;
    margin: 2px 16px 6px;
    flex: none;
  }
  .field {
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
  }
  .filters .filter {
    margin: 0;
    flex: 1;
    min-width: 0;
  }
  /* The text ends before the button. */
  .field:has(.clear) .filter {
    padding-right: calc(26px * var(--ui-scale));
  }
  .clear {
    position: absolute;
    inset: 3px 3px 3px auto;
    width: calc(22px * var(--ui-scale));
    display: grid;
    place-items: center;
    border-radius: var(--radius);
    color: var(--text-faint);
    font-size: var(--fs-sm);
  }
  .clear:hover,
  .clear:focus-visible {
    background: var(--hover-bg);
    color: var(--hover-fg);
  }
  .pf {
    flex: none;
    max-width: 110px;
    appearance: none;
    -webkit-appearance: none;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    color: var(--text-faint);
    font: var(--fs-sm) var(--font);
    padding: 4px 8px;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  .pf:hover,
  .pf:focus-visible,
  .pf.on {
    color: var(--text);
  }
  .pf.on {
    border-color: var(--sel-mark);
  }
  .pf option {
    background: var(--bg-elev);
    color: var(--text);
  }
  .sub {
    font-size: var(--fs-xs);
  }
  /* Never cut: the title gives way. */
  .when {
    flex: none;
    margin-left: auto;
    padding-left: 4px;
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  /* The buttons take its place; unseen and still in the row's name. */
  .item:has(.actions):hover .when,
  .item:has(.actions):focus-visible .when,
  .item:has(.actions):has(:focus-visible) .when {
    opacity: 0;
  }
  .jobs-left,
  .told,
  .sched,
  .asleep {
    display: inline-flex;
    flex: none;
    color: var(--text-dim);
  }
  /* --text-faint drops below 4.5:1 on the hover/active backgrounds */
  .item:hover .sub,
  .item:hover .when,
  .item.active .sub,
  .item:hover .x,
  .item.active .x {
    color: var(--text-dim);
  }
  .x {
    color: var(--text-faint);
    padding: 2px 4px;
    font-size: var(--fs-xs);
    display: inline-flex;
  }
  .rename {
    flex: 1;
    min-width: 0;
    background: var(--bg);
    border: 1px solid var(--focus-ring);
    border-radius: var(--radius);
    padding: 1px 6px;
    font: inherit;
    color: var(--text);
    outline: none;
    user-select: text;
  }
  /* The question on its own line, the answers under it: the sidebar is narrow. */
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-top: 3px;
    color: var(--text-dim);
    white-space: normal;
  }
  .ask span {
    flex: 1 1 100%;
    min-width: 0;
  }
  .ask button {
    padding: 1px 7px;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    color: var(--text-dim);
  }
  .ask button:hover,
  .ask button:focus-visible {
    color: var(--text);
    background: var(--sel-bg);
  }
  .ask .danger {
    border-color: var(--err);
    color: var(--err);
  }
  .fail {
    color: var(--err);
    white-space: normal;
  }
  .actions .x {
    color: var(--text-dim);
    padding: 3px 5px;
    border-radius: var(--radius);
  }
  .actions .x:hover,
  .actions .x:focus-visible {
    color: var(--text);
    background: var(--sel-bg);
  }
  .filter {
    margin: 2px 16px 6px;
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    padding: 4px 8px;
    outline: none;
    font-size: var(--fs-sm);
    user-select: text;
    flex: none;
  }
  .filter:focus {
    border-color: var(--focus-ring);
  }
  .none {
    padding: 8px;
    font-size: var(--fs-sm);
  }
  .list-error {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 8px 6px;
    padding: 5px 8px;
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--warn) 12%, transparent);
    color: var(--warn);
    font-size: var(--fs-sm);
  }
  .more-list {
    margin: 2px 8px 6px;
    font-size: var(--fs-sm);
  }
  .found-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 8px 4px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-faint);
  }
  .result {
    margin-bottom: 4px;
  }
  /* One message that matched: two lines of it, under its conversation. */
  .hit {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    width: calc(100% - 8px);
    margin: 0 0 2px 8px;
    padding: 3px 8px;
    border-left: 2px solid var(--border-soft);
    text-align: left;
    font-size: var(--fs-xs);
    line-height: 1.4;
    color: var(--text-dim);
  }
  .hit:hover,
  .hit:focus-visible {
    background: var(--hover-bg);
    color: var(--text);
    border-left-color: var(--focus-ring);
  }
  .hit mark {
    background: var(--match-bg);
    color: var(--text);
    border-radius: 2px;
  }
  .more {
    padding: 0 0 2px 18px;
    font-size: var(--fs-xs);
  }
  .gear {
    display: inline-flex;
    padding: 3px;
    border-radius: var(--radius);
    color: inherit;
  }
  .gear:hover,
  .gear:focus-visible {
    background: var(--hover-bg);
    color: var(--text);
  }
  .foot {
    display: flex;
    align-items: center;
    padding: 6px 10px 6px 16px;
    font-size: var(--fs-xs);
    border-top: 1px solid var(--border-soft);
    flex: none;
  }
</style>

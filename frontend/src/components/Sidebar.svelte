<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t as tr, i18n, LOCALES, setLocale, type Locale } from '../lib/i18n.svelte'
  import { bytes, modelName, relTime } from '../lib/format'
  import { basename, isInside, samePath, shortPath } from '../lib/paths'
  import { errorText, onSearch, svc, type SearchHit, type SearchResult, type SessionSummary } from '../lib/bridge'
  import { fold, snippet } from '../lib/search'
  import { showProfiles, type Profile } from '../lib/profiles'
  import { progress } from '../lib/todos'
  import Icon from './Icon.svelte'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'
  import PrefsMenu from './PrefsMenu.svelte'

  let {
    tabs,
    active,
    opening,
    sessions,
    folder,
    bucket,
    home,
    profiles,
    version,
    onSelect,
    onClose,
    onNew,
    onOpenFolder,
    onOpenSession,
    onRenameTab,
    onRenameSession,
    onDeleteSession,
    onOpenResult,
  }: {
    tabs: TabState[]
    active: string | null
    /** the saved conversation being opened, null for none */
    opening: string | null
    sessions: any[]
    folder: string
    /** The folder omp keeps the active tab's sessions in. */
    bucket: string
    home: string
    profiles: Profile[]
    version: string
    onSelect: (id: string) => void
    onClose: (id: string) => void
    onNew: () => void
    onOpenFolder: () => void
    onOpenSession: (s: any) => void
    onRenameTab: (t: TabState, title: string) => Promise<void>
    onRenameSession: (s: any, title: string) => Promise<void>
    onDeleteSession: (s: any) => Promise<void>
    /** opens a conversation found in the search at one of its messages */
    onOpenResult: (s: SessionSummary, hit: SearchHit, query: string) => void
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
    if (e.key === 'Enter') void commitRename(key, current, rename)
    else if (e.key === 'Escape') editing = null
  }

  // F2 renames and Delete asks to remove the focused conversation, as in omp's picker.
  function sessionKeys(e: KeyboardEvent, s: any) {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter') onOpenSession(s)
    else if (e.key === 'F2') startRename(s.file, s.title || s.preview)
    else if (e.key === 'Delete') askDelete(s.file)
  }

  function askDelete(file: string) {
    editing = null
    failure = null
    confirming = file
  }

  function focusSelect(el: HTMLInputElement) {
    el.focus()
    el.select()
  }

  function focusButton(el: HTMLButtonElement) {
    el.focus()
  }

  let filter = $state('')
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
  const openFiles = $derived(new Set(tabs.map((t) => t.state?.sessionFile).filter(Boolean)))
  const shown = $derived(
    sessions
      .filter((s) => !openFiles.has(s.file))
      .filter((s) => !byProfile || (s.profile ?? '') === profileFilter)
      .filter((s) => !byFolder || samePath(s.cwd, folder) || isInside(s.file, bucket))
      .filter((s) => {
        if (!filter) return true
        const q = filter.toLowerCase()
        return (s.title + ' ' + s.preview + ' ' + s.cwd).toLowerCase().includes(q)
      })
      .slice(0, 60),
  )

  // The filter also searches the messages of every conversation in scope,
  // the far ones included: the Go side reads them a session at a time and
  // sends the results as it finds them.
  const query = $derived(filter.trim())
  const searchable = $derived(fold(query).length >= 2)
  let found = $state.raw<SearchResult[]>([])
  let searching = $state(false)
  /** the query the results are for */
  let searched = $state('')
  let searchId = 0
  $effect(() =>
    onSearch((b) => {
      if (b.id !== searchId) return
      if (b.results?.length) found = [...found, ...b.results].sort((x, y) => x.rank - y.rank)
      if (b.done) searching = false
    }),
  )
  $effect(() => {
    const q = query
    const scope = {
      folder: byFolder ? folder : '',
      bucket: byFolder ? bucket : '',
      profile: byProfile ? (profileFilter ?? '') : '',
      anyProfile: !byProfile,
    }
    if (!searchable) {
      searchId++
      found = []
      searching = false
      void svc.CancelSearch()
      return
    }
    // Typing pauses before a search starts; the last results stay until then.
    searching = true
    const timer = setTimeout(() => {
      searchId++
      found = []
      searched = q
      void svc.SearchSessions(searchId, q, scope)
    }, 250)
    return () => clearTimeout(timer)
  })
</script>

<nav class="side">
  <div class="top">
    <span class="brand"><Kite size={11} icon />pipa</span>
    <span class="spacer"></span>
    <button class="btn ghost icon" onclick={onOpenFolder} title={tr('sidebar.openFolder')}><Icon name="folder" /></button>
    <button class="btn ghost icon" onclick={onNew} title={tr('sidebar.newConversation')}><Icon name="edit" /></button>
  </div>

  {#if tabs.length}
    <div class="section">{tr('sidebar.open')}</div>
    <div class="group">
      {#each tabs as t (t.id)}
        <div class="item" class:active={t.id === active} role="button" tabindex="0" onclick={() => onSelect(t.id)} onkeydown={(e) => e.key === 'Enter' && onSelect(t.id)}>
          <span
            class="dot"
            class:busy={t.working}
            class:ok={t.attention === 'done' && !t.working}
            class:err={!!t.closed || t.attention === 'error'}
            class:warn={t.ui.length > 0 || !!t.restarting}
          ></span>
          <div class="txt">
            <div class="head-row">
              {#if editing === 'tab:' + t.id}
                <input
                  class="rename"
                  aria-label={tr('sidebar.rename')}
                  bind:value={draft}
                  use:focusSelect
                  onclick={(e) => e.stopPropagation()}
                  onkeydown={(e) => renameKeys(e, 'tab:' + t.id, t.title, (title) => onRenameTab(t, title))}
                  onblur={() => (editing = null)}
                />
              {:else}
                <span class="ellipsis">{t.title}</span>
                {#if multi || t.profile}<ProfileBadge name={t.profile} />{/if}
              {/if}
            </div>
            {#if failure?.key === 'tab:' + t.id}
              <div class="sub fail">{failure?.message}</div>
            {:else}
              {@const plan = t.todos.length && !t.todoHidden ? progress(t.todos) : null}
              <div class="sub faint ellipsis">{basename(t.cwd)}{plan?.total ? ` · ${plan.done}/${plan.total}` : ''}{t.goal ? ` · ◎ ${tr(`sidebar.goal.${t.goal.goal.status}`)}` : ''}{t.runningSubagents ? ' · ' + tr('sidebar.subagents', { n: t.runningSubagents }) : ''}{t.ui.length ? ' · ' + tr('sidebar.waiting') : ''}</div>
            {/if}
          </div>
          {#if busy === 'tab:' + t.id}
            <Kite size={10} flying />
          {:else if editing !== 'tab:' + t.id}
            <span class="actions">
              <button class="x" onclick={(e) => { e.stopPropagation(); startRename('tab:' + t.id, t.title) }} title={tr('sidebar.rename')}><Icon name="edit" size={12} /></button>
              <button class="x" onclick={(e) => { e.stopPropagation(); onClose(t.id) }} title={tr('sidebar.close')}>✕</button>
            </span>
          {/if}
        </div>
      {/each}
    </div>
  {/if}

  <div class="section row">
    <span>{tr('sidebar.conversations')}</span>
    <span class="spacer"></span>
    <div class="seg" role="group" aria-label={tr('sidebar.scope')}>
      <button class:on={scope === 'folder'} disabled={!folder} onclick={() => (scope = 'folder')} title={folder ? shortPath(folder, home) : tr('sidebar.openFolderToFilter')}>{tr('sidebar.folder')}</button>
      <button class:on={scope === 'all' || !folder} onclick={() => (scope = 'all')}>{tr('sidebar.all')}</button>
    </div>
  </div>
  {#if byFolder}<div class="scope faint ellipsis" title={folder}>{shortPath(folder, home)}</div>{/if}
  <div class="filters">
    <input class="filter" placeholder={tr('sidebar.filter')} bind:value={filter} />
    {#if multi}
      <select
        class="pf"
        class:on={byProfile}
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
  <div class="group scroll">
    {#each shown as s (s.file)}
      {@const label = s.title || s.preview}
      <div
        class="item"
        class:asking={confirming === s.file}
        class:opening={!!opening && samePath(opening, s.file)}
        role="button"
        tabindex="0"
        onclick={() => editing !== s.file && confirming !== s.file && busy !== s.file && onOpenSession(s)}
        onkeydown={(e) => sessionKeys(e, s)}
        title={[shortPath(s.cwd, home), s.model, bytes(s.size)].filter(Boolean).join('\n')}
      >
        <div class="txt">
          <div class="head-row">
            {#if editing === s.file}
              <input
                class="rename"
                aria-label={tr('sidebar.rename')}
                bind:value={draft}
                use:focusSelect
                onclick={(e) => e.stopPropagation()}
                onkeydown={(e) => renameKeys(e, s.file, label, (title) => onRenameSession(s, title))}
                onblur={() => (editing = null)}
              />
            {:else}
              <span class="ellipsis">{label}</span>
              {#if multi && !byProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
            {/if}
          </div>
          {#if confirming === s.file}
            <div class="sub ask">
              <span>{s.branches > 1 ? tr('sidebar.deleteBranches', { n: s.branches }) : tr('sidebar.deleteOne')}</span>
              <button
                class="danger"
                use:focusButton
                onclick={(e) => {
                  e.stopPropagation()
                  confirming = null
                  void run(s.file, () => onDeleteSession(s))
                }}
                onkeydown={(e) => e.key === 'Escape' && (confirming = null)}>{tr('sidebar.delete')}</button
              >
              <button
                onclick={(e) => {
                  e.stopPropagation()
                  confirming = null
                }}>{tr('sidebar.cancel')}</button
              >
            </div>
          {:else if failure?.key === s.file}
            <div class="sub fail">{failure?.message}</div>
          {:else}
            <div class="sub faint ellipsis">
              {[
                byFolder ? '' : basename(s.cwd),
                s.branches > 1 ? tr('sidebar.branches', { n: s.branches }) : '',
                relTime(s.modified),
                modelName(s.model),
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          {/if}
        </div>
        {#if busy === s.file || (opening && samePath(opening, s.file))}
          <Kite size={10} flying />
        {:else if editing !== s.file && confirming !== s.file}
          <span class="actions">
            <button class="x" onclick={(e) => { e.stopPropagation(); startRename(s.file, label) }} title={tr('sidebar.renameKey')}><Icon name="edit" size={12} /></button>
            <button class="x" onclick={(e) => { e.stopPropagation(); askDelete(s.file) }} title={tr('sidebar.deleteKey')}><Icon name="trash" size={12} /></button>
          </span>
        {/if}
      </div>
    {/each}
    {#if shown.length === 0 && !searchable}
      <div class="faint none">
        {#if byFolder && !filter && !byProfile}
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
        {@const s = r.session}
        {@const hits = r.hits ?? []}
        <div class="result">
          <div class="item" role="button" tabindex="0" onclick={() => onOpenResult(s, hits[0], searched)} onkeydown={(e) => e.key === 'Enter' && onOpenResult(s, hits[0], searched)} title={shortPath(s.cwd, home)}>
            <div class="txt">
              <div class="head-row">
                <span class="ellipsis">{s.title || s.preview}</span>
                {#if multi && !byProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
              </div>
              <div class="sub faint ellipsis">{[byFolder ? '' : basename(s.cwd), relTime(s.modified)].filter(Boolean).join(' · ')}</div>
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
    <select class="lang" aria-label={tr('sidebar.language')} title={tr('sidebar.language')} value={i18n.locale} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
      {#each LOCALES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
    <PrefsMenu />
  </div>
</nav>

<style>
  .side {
    width: 256px;
    flex: none;
    background: var(--bg-elev);
    border-right: 1px solid var(--border-soft);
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
    font: 600 14px var(--mono);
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
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
    flex: none;
  }
  .row {
    display: flex;
    align-items: center;
    padding-right: 12px;
  }
  .seg {
    display: flex;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    overflow: hidden;
    text-transform: none;
    letter-spacing: 0;
    font-weight: 500;
  }
  .seg button {
    padding: 1px 8px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .seg button.on {
    background: var(--bg-active);
    color: var(--text);
  }
  .seg button:disabled {
    opacity: 0.5;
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
  .scroll {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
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
  /* --row-bg lets the row actions cover the text with the row's own background. */
  .item:hover,
  .item:focus-visible,
  .item:has(:focus-visible),
  .item.asking,
  .item.opening {
    --row-bg: var(--bg-hover);
    background: var(--row-bg);
  }
  .item.active {
    --row-bg: var(--bg-active);
    background: var(--row-bg);
    box-shadow: inset 2px 0 var(--accent);
  }
  .item.opening {
    box-shadow: inset 2px 0 var(--accent-2);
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
  .filters .filter {
    margin: 0;
    flex: 1;
    min-width: 0;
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
    outline: none;
  }
  .pf:hover,
  .pf:focus-visible,
  .pf.on {
    color: var(--text);
  }
  .pf.on {
    border-color: var(--accent);
  }
  .pf option {
    background: var(--bg-elev);
    color: var(--text);
  }
  .sub {
    font-size: var(--fs-xs);
  }
  /* --text-faint drops below 4.5:1 on the hover/active backgrounds */
  .item:hover .sub,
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
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    padding: 1px 6px;
    font: inherit;
    color: var(--text);
    outline: none;
    user-select: text;
  }
  .ask {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 3px;
    color: var(--text-dim);
  }
  .ask span {
    flex: 1;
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
    background: var(--bg-active);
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
    background: var(--bg-active);
  }
  .filter {
    margin: 2px 16px 6px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    padding: 4px 8px;
    outline: none;
    font-size: var(--fs-sm);
    user-select: text;
    flex: none;
  }
  .none {
    padding: 8px;
    font-size: var(--fs-sm);
  }
  .found-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 8px 4px;
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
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
    background: var(--bg-hover);
    color: var(--text);
    border-left-color: var(--accent);
  }
  .hit mark {
    background: color-mix(in srgb, var(--accent) 30%, transparent);
    color: var(--text);
    border-radius: 2px;
  }
  .more {
    padding: 0 0 2px 18px;
    font-size: var(--fs-xs);
  }
  .lang {
    appearance: none;
    -webkit-appearance: none;
    background: transparent;
    border: none;
    border-radius: var(--radius);
    color: inherit;
    font: inherit;
    font-size: var(--fs-xs);
    padding: 2px 6px;
    cursor: pointer;
    outline: none;
    text-align: right;
  }
  .lang:hover,
  .lang:focus-visible {
    background: var(--bg-hover);
    color: var(--text);
  }
  .lang option {
    background: var(--bg-elev);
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

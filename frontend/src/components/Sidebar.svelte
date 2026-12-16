<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t as tr, i18n, LOCALES, setLocale, type Locale } from '../lib/i18n.svelte'
  import { bytes, modelName, relTime } from '../lib/format'
  import { basename, isInside, samePath, shortPath } from '../lib/paths'
  import { showProfiles, type Profile } from '../lib/profiles'
  import Icon from './Icon.svelte'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'

  let {
    tabs,
    active,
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
  }: {
    tabs: TabState[]
    active: string | null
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
  } = $props()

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
</script>

<nav class="side">
  <div class="top">
    <span class="brand"><Kite size={11} />pipa</span>
    <span class="spacer"></span>
    <button class="btn ghost icon" onclick={onOpenFolder} title={tr('sidebar.openFolder')}><Icon name="folder" /></button>
    <button class="btn ghost icon" onclick={onNew} title={tr('sidebar.newConversation')}><Icon name="edit" /></button>
  </div>

  {#if tabs.length}
    <div class="section">{tr('sidebar.open')}</div>
    <div class="group">
      {#each tabs as t (t.id)}
        <div class="item" class:active={t.id === active} role="button" tabindex="0" onclick={() => onSelect(t.id)} onkeydown={(e) => e.key === 'Enter' && onSelect(t.id)}>
          <span class="dot" class:busy={t.working} class:err={!!t.closed} class:warn={t.ui.length > 0 || !!t.restarting}></span>
          <div class="txt">
            <div class="head-row">
              <span class="ellipsis">{t.title}</span>
              {#if multi || t.profile}<ProfileBadge name={t.profile} />{/if}
            </div>
            <div class="sub faint ellipsis">{basename(t.cwd)}{t.runningSubagents ? ' · ' + tr('sidebar.subagents', { n: t.runningSubagents }) : ''}{t.ui.length ? ' · ' + tr('sidebar.waiting') : ''}</div>
          </div>
          <button class="x" onclick={(e) => { e.stopPropagation(); onClose(t.id) }} title={tr('sidebar.close')}>✕</button>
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
      <button class="item" onclick={() => onOpenSession(s)} title={[shortPath(s.cwd, home), s.model, bytes(s.size)].filter(Boolean).join('\n')}>
        <div class="txt">
          <div class="head-row">
            <span class="ellipsis">{s.title || s.preview}</span>
            {#if multi && !byProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
          </div>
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
        </div>
      </button>
    {/each}
    {#if shown.length === 0}
      <div class="faint none">
        {#if byFolder && !filter && !byProfile}
          {tr('sidebar.noneInFolder')} <button class="link" onclick={() => (scope = 'all')}>{tr('sidebar.showAll')}</button>
        {:else}
          {tr('sidebar.nothing')}
        {/if}
      </div>
    {/if}
  </div>

  <div class="foot faint">
    <span>{version ? `omp ${version}` : ''}</span>
    <span class="spacer"></span>
    <select class="lang" aria-label={tr('sidebar.language')} title={tr('sidebar.language')} value={i18n.locale} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
      {#each LOCALES as l (l.id)}<option value={l.id}>{l.name}</option>{/each}
    </select>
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
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border-radius: var(--radius);
    cursor: pointer;
  }
  .item:hover {
    background: var(--bg-hover);
  }
  .item.active {
    background: var(--bg-active);
    box-shadow: inset 2px 0 var(--accent);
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
    opacity: 0;
    color: var(--text-faint);
    padding: 2px 4px;
    font-size: var(--fs-xs);
  }
  .item:hover .x {
    opacity: 1;
  }
  .item .x:hover {
    color: var(--text);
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

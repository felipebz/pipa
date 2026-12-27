<script lang="ts">
  // A folder just opened, like omp --resume: its conversations first, a new one a key away.
  import { keyNames } from '../lib/mac'
  import { t } from '../lib/i18n.svelte'
  import { basename, shortPath } from '../lib/paths'
  import { relTime } from '../lib/format'
  import { snippet } from '../lib/search'
  import { sessionTip } from '../lib/sessionRow'
  import { MessageSearch, PAGE, matchesFilter } from '../lib/sessionSearch.svelte'
  import type { SearchHit, SessionSummary } from '../lib/bridge'
  import { sessionMenu } from '../lib/sessionMenu.svelte'
  import { focusOnMount } from '../lib/focus'
  import Kite from './Kite.svelte'
  import ProfileBadge from './ProfileBadge.svelte'

  let {
    dir,
    home,
    sessions,
    openFiles,
    multiProfile,
    canGoBack,
    onNew,
    onOpenHost,
    onOpen,
    onOpenResult,
    onBack,
    host = '',
    more = false,
    problem = '',
  }: {
    dir: string
    home: string
    /** the folder's conversations, newest first */
    sessions: any[]
    /** session files some tab has open */
    openFiles: Set<string>
    multiProfile: boolean
    /** a tab is open to go back to */
    canGoBack: boolean
    onNew: () => void
    /** a conversation on another machine */
    onOpenHost: () => void
    onOpen: (s: any) => void
    /** opens a conversation at a message the search found */
    onOpenResult: (s: SessionSummary, hit: SearchHit, query: string) => void
    onBack: () => void
    /** the machine the folder is on, '' for this one: its files are out of reach, and so are the search in messages and a row's menu */
    host?: string
    /** there are older conversations, not in sessions */
    more?: boolean
    /** why the conversations could not be listed, '' when they were */
    problem?: string
  } = $props()

  let filter = $state('')
  let sel = $state(0)
  let list = $state<HTMLDivElement>()

  // The same search as the sidebar's in this folder: the open conversations,
  // the saved ones a page at a time, then the messages that hold the query.
  const matching = $derived(sessions.filter((s) => matchesFilter(s, filter)))
  const open = $derived(matching.filter((s) => openFiles.has(s.file)))
  const saved = $derived(matching.filter((s) => !openFiles.has(s.file)))
  let limit = $state(PAGE)
  const messages = new MessageSearch('folder')
  // svelte-ignore state_referenced_locally
  const searches = !host
  $effect(() => (searches ? messages.listen() : undefined))
  $effect(() => {
    if (searches) messages.run(filter, { folder: dir, bucket: '', family: [], profile: '', anyProfile: true })
  })

  type Item =
    | { kind: 'open' | 'saved'; s: any }
    | { kind: 'more' }
    | { kind: 'hit'; s: SessionSummary; hit: SearchHit }
  // Every row the arrows go through, in the order shown.
  const items = $derived<Item[]>([
    ...open.map((s) => ({ kind: 'open' as const, s })),
    ...saved.slice(0, limit).map((s) => ({ kind: 'saved' as const, s })),
    ...(saved.length > limit ? [{ kind: 'more' as const }] : []),
    ...messages.found.flatMap((r) => (r.hits ?? []).map((hit) => ({ kind: 'hit' as const, s: r.session, hit }))),
  ])
  $effect(() => {
    void filter
    sel = 0
    limit = PAGE
  })

  /** another omp has it open: what opens is a copy, and the row says so */
  const copies = (x: Item) => x.kind === 'saved' && !!x.s.held

  function choose(x: Item | undefined) {
    if (!x) return
    if (x.kind === 'more') limit += PAGE
    else if (x.kind === 'hit') onOpenResult(x.s, x.hit, messages.searched)
    else onOpen(x.s)
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!items.length) return
      sel = (sel + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
      queueMicrotask(() => list?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(items[sel])
    } else if (e.key === 'Escape' && canGoBack) {
      e.preventDefault()
      onBack()
    }
  }
</script>

{#snippet head(s: SessionSummary)}
  <span class="head-row">
    <span class="title ellipsis">{s.title || s.preview}</span>
    {#if multiProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
    <span class="when faint">{relTime(s.modified)}</span>
  </span>
{/snippet}

<div class="folder">
  <div class="card">
    <h1><Kite size={22} /><span class="ellipsis">{basename(dir)}</span></h1>
    <div class="path faint mono ellipsis" title={host ? `${host}:${dir}` : dir}>{host ? `${host}:${dir}` : shortPath(dir, home)}</div>
    <div class="actions">
      <button class="btn primary" onclick={onNew} onkeydown={(e) => e.key === 'Escape' && key(e)} {@attach (el) => (problem ? focusOnMount(el) : undefined)}>{t('folder.new')} <kbd>{keyNames('Ctrl T')}</kbd></button>
      {#if canGoBack}<button class="btn" onclick={onBack}>{t('folder.back')} <kbd>Esc</kbd></button>{/if}
      {#if !host}<button class="link" onclick={onOpenHost}>{t('host.other')}</button>{/if}
    </div>
    {#if problem}
      <p class="problem" role="alert">{t(problem === 'timeout' ? 'folder.listTimeout' : 'folder.listFailed', { host })}</p>
      {#if problem !== 'timeout'}<p class="faint selectable why">{problem}</p>{/if}
    {/if}
    {#if !problem}
      <div class="section">{t('folder.conversations', { n: sessions.length })}</div>
      <input class="filter" placeholder={t(host ? 'folder.filter' : 'sidebar.filter')} bind:value={filter} onkeydown={key} {@attach focusOnMount} />
      <div class="list" role="listbox" aria-label={t('folder.conversations', { n: sessions.length })} bind:this={list}>
        {#each items as x, i (i)}
          {#if i === 0 && x.kind === 'open'}<div class="group">{t('sidebar.open')}</div>{/if}
          {#if x.kind === 'saved' && (i === 0 || items[i - 1].kind === 'open')}<div class="group">{t('folder.saved')}</div>{/if}
          {#if x.kind === 'hit' && (i === 0 || items[i - 1].kind !== 'hit')}
            <div class="group">{t('sidebar.inMessages')}{#if messages.searching} <Kite size={9} flying />{/if}</div>
          {/if}
          {#if x.kind === 'more'}
            <button class={['row more', { on: i === sel }]} role="option" aria-selected={i === sel} tabindex="-1" onmouseenter={() => (sel = i)} onclick={() => choose(x)}>
              {t('search.showMore', { n: saved.length - limit })}
            </button>
          {:else if x.kind === 'hit'}
            <button class={['row', { on: i === sel }]} role="option" aria-selected={i === sel} tabindex="-1" title={sessionTip(x.s, home)} onmouseenter={() => (sel = i)} oncontextmenu={(e) => sessionMenu.show(e, x.s.file)} onclick={() => choose(x)}>
              <span class="txt">
                {@render head(x.s)}
                <span class="sub faint ellipsis hit"
                  >{#each snippet(x.hit.text, messages.searched, { before: x.hit.before, after: x.hit.after, lead: 30, length: 110 }) as p, j (j)}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}</span
                >
              </span>
            </button>
          {:else}
            {const s = $derived(x.s)}
            <button class={['row', { on: i === sel }]} role="option" aria-selected={i === sel} tabindex="-1" title={[copies(x) && t('folder.copyHint'), sessionTip(s, home)].filter(Boolean).join('\n\n')} onmouseenter={() => (sel = i)} oncontextmenu={host ? undefined : (e) => sessionMenu.show(e, s.file)} onclick={() => choose(x)}>
              <span class="txt">
                {@render head(s)}
                {#if copies(x)}<span class="sub ellipsis held">{t('folder.inUse')}</span>{/if}
              </span>
              {#if x.kind === 'open'}<span class="tag">{t('folder.alreadyOpen')}</span>{:else if copies(x)}<span class="btn copy">{t('folder.copy')}</span>{/if}
            </button>
          {/if}
        {/each}
        {#if items.length === 0}
          <div class="faint none">{messages.searching ? t('folder.searching') : t('sidebar.nothing')}</div>
        {/if}
      </div>
      {#if more}<div class="hint faint">{t('folder.newest', { n: 100 })}</div>{/if}
      <div class="hint faint">{t('folder.hint')}</div>
    {/if}
  </div>
</div>

<style>
  .folder {
    flex: 1;
    min-height: 0;
    display: flex;
    justify-content: center;
    padding: 8vh 20px 24px;
  }
  .card {
    width: 560px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  h1 {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 0 4px;
    font: 600 calc(26px * var(--ui-scale)) var(--mono);
    letter-spacing: -0.02em;
    min-width: 0;
  }
  .path {
    font-size: var(--fs-sm);
  }
  .actions {
    display: flex;
    gap: 8px;
    margin: 18px 0 22px;
  }
  .actions .btn {
    height: 32px;
  }
  .primary kbd {
    border-color: color-mix(in srgb, var(--accent-ink) 30%, transparent);
    color: color-mix(in srgb, var(--accent-ink) 80%, transparent);
  }
  .section {
    font-size: var(--fs-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
    margin-bottom: 8px;
  }
  .filter {
    margin-bottom: 6px;
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    padding: 6px 10px;
    outline: none;
    user-select: text;
  }
  .filter:focus {
    border-color: var(--focus-ring);
  }
  .list {
    overflow-y: auto;
    min-height: 0;
    flex: 0 1 auto;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--radius);
  }
  .row.on {
    background: var(--hover-bg);
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .head-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .title {
    color: var(--text);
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
  .row.on .when {
    color: var(--text-dim);
  }
  .sub {
    font-size: var(--fs-xs);
  }
  .tag {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--accent-2);
  }
  .held {
    color: var(--warn);
  }
  .copy {
    flex: none;
  }
  .problem {
    margin: 0 0 4px;
    color: var(--warn);
  }
  .why {
    margin: 0 0 16px;
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
    max-height: 6em;
    overflow: auto;
  }
  .none {
    padding: 8px 10px;
  }
  .group {
    margin: 10px 10px 4px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-faint);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .more {
    color: var(--accent-2);
    font-size: var(--fs-sm);
  }
  .hint {
    margin-top: 10px;
    font-size: var(--fs-xs);
  }
</style>

<script lang="ts">
  // A folder just opened, like omp --resume: its conversations first, a new one a key away.
  import { t } from '../lib/i18n.svelte'
  import { basename, shortPath } from '../lib/paths'
  import { modelName, relTime } from '../lib/format'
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
    onOpen,
    onBack,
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
    onOpen: (s: any) => void
    onBack: () => void
  } = $props()

  let filter = $state('')
  let sel = $state(0)
  let list: HTMLDivElement

  const shown = $derived(
    filter
      ? sessions.filter((s) => `${s.title} ${s.preview}`.toLowerCase().includes(filter.toLowerCase()))
      : sessions,
  )
  $effect(() => {
    void filter
    sel = 0
  })

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!shown.length) return
      sel = (sel + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length
      queueMicrotask(() => list?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (shown[sel]) onOpen(shown[sel])
    } else if (e.key === 'Escape' && canGoBack) {
      e.preventDefault()
      onBack()
    }
  }

  function focus(el: HTMLInputElement) {
    el.focus()
  }
</script>

<div class="folder">
  <div class="card">
    <h1><Kite size={22} icon /><span class="ellipsis">{basename(dir)}</span></h1>
    <div class="path faint mono ellipsis" title={dir}>{shortPath(dir, home)}</div>
    <div class="actions">
      <button class="btn primary" onclick={onNew}>{t('folder.new')} <kbd>Ctrl T</kbd></button>
      {#if canGoBack}<button class="btn" onclick={onBack}>{t('folder.back')} <kbd>Esc</kbd></button>{/if}
    </div>
    <div class="section">{t('folder.conversations', { n: sessions.length })}</div>
    <input class="filter" placeholder={t('sidebar.filter')} bind:value={filter} onkeydown={key} use:focus />
    <div class="list" role="listbox" aria-label={t('folder.conversations', { n: sessions.length })} bind:this={list}>
      {#each shown as s, i (s.file)}
        <button
          class="row"
          class:on={i === sel}
          role="option"
          aria-selected={i === sel}
          tabindex="-1"
          onmouseenter={() => (sel = i)}
          onclick={() => onOpen(s)}
        >
          <span class="txt">
            <span class="title ellipsis">{s.title || s.preview}</span>
            <span class="sub faint ellipsis">
              {[s.branches > 1 ? t('sidebar.branches', { n: s.branches }) : '', relTime(s.modified), modelName(s.model)].filter(Boolean).join(' · ')}
            </span>
          </span>
          {#if openFiles.has(s.file)}<span class="tag">{t('folder.alreadyOpen')}</span>{/if}
          {#if multiProfile}<ProfileBadge name={s.profile ?? ''} />{/if}
        </button>
      {/each}
      {#if shown.length === 0}<div class="faint none">{t('sidebar.nothing')}</div>{/if}
    </div>
    <div class="hint faint">{t('folder.hint')}</div>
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
    font: 600 26px var(--mono);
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
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 6px 10px;
    outline: none;
    user-select: text;
  }
  .filter:focus {
    border-color: var(--accent);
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
    background: var(--bg-hover);
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .title {
    color: var(--text);
  }
  .sub {
    font-size: var(--fs-xs);
  }
  .tag {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--accent-2);
  }
  .none {
    padding: 8px 10px;
  }
  .hint {
    margin-top: 10px;
    font-size: var(--fs-xs);
  }
</style>

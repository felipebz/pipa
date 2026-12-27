<script lang="ts">
  // What the sidebar's folder icon opens: a folder of this machine, one on
  // another, or one of the last, as the start screen has them.
  import { keyNames } from '../lib/mac'
  import { tick } from 'svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { menuKeys } from '../lib/menuKeys'
  import { basename, shortPath } from '../lib/paths'
  import ProfileBadge from './ProfileBadge.svelte'

  type Recent = { host: string; dir: string; profile: string }
  let {
    recent,
    home,
    at,
    onOpenFolder,
    onNewWorktree,
    onOpenHost,
    onOpenProject,
    onClose,
  }: {
    recent: Recent[]
    home: string
    /** under the icon */
    at: { x: number; y: number }
    onOpenFolder: () => void
    /** a new conversation in a worktree of the folder on show; none when it cannot have one */
    onNewWorktree?: () => void
    onOpenHost: () => void
    onOpenProject: (r: Recent) => void
    onClose: () => void
  } = $props()

  /** The menu is off the page first: the focus is back on the icon, for what opens next to give back in its turn. */
  async function choose(action: () => void) {
    onClose()
    await tick()
    action()
  }

  /** A folder's path in two: what comes before its name gives way when there is no room. */
  function parts(r: Recent) {
    const path = r.host ? r.dir : shortPath(r.dir, home)
    const name = basename(path)
    return { before: path.slice(0, path.lastIndexOf(name)), name }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="menu" role="menu" tabindex="-1" aria-label={t('sidebar.openFolder')} style:--x="{at.x}px" style:--y="{at.y}px" {@attach layer(() => onClose())} {@attach menuKeys}>
  <button class="item" role="menuitem" onclick={() => choose(onOpenFolder)}><span class="label">{t('welcome.openFolder')}</span><kbd>{keyNames('Ctrl O')}</kbd></button>
  {#if onNewWorktree}<button class="item" role="menuitem" onclick={() => choose(onNewWorktree)}>{t('worktree.new')}</button>{/if}
  <button class="item" role="menuitem" onclick={() => choose(onOpenHost)}>{t('host.other')}</button>
  {#if recent.length}
    <div class="recent" role="group" aria-label={t('folderMenu.recent')}>
      <div class="section" aria-hidden="true">{t('folderMenu.recent')}</div>
      {#each recent.slice(0, 5) as r (`${r.host}:${r.dir}`)}
        {const p = $derived(parts(r))}
        {const whole = $derived(r.host ? `${r.host}:${r.dir}` : r.dir)}
        <button class="item mono" role="menuitem" title={whole} aria-label={whole} onclick={() => choose(() => onOpenProject(r))}>
          <!-- On one line: a space between the pieces would show. -->
          <span class="path">{#if r.host}<span class="host">{r.host}:</span>{/if}{#if p.before}<span class="before"><bdi dir="ltr">{p.before}</bdi></span>{/if}<span class="name">{p.name}</span></span>
          {#if r.profile}<ProfileBadge name={r.profile} />{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  /* Fixed, under the icon: a narrow sidebar does not cut it. It keeps inside the window, whatever its size. */
  .menu {
    --left: max(4px, min(var(--x), 100vw - 288px));
    position: fixed;
    left: var(--left);
    top: var(--y);
    z-index: 41;
    min-width: min(280px, calc(100vw - 8px));
    max-width: min(420px, calc(100vw - var(--left) - 8px));
    max-height: calc(100vh - var(--y) - 8px);
    overflow-y: auto;
    padding: 4px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    outline: none;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px 10px;
    text-align: left;
    border-radius: var(--radius);
    font-size: var(--fs-sm);
  }
  .item:hover,
  .item:focus-visible {
    background: var(--hover-bg);
  }
  .label {
    flex: 1;
  }
  .recent {
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--border-soft);
  }
  .section {
    padding: 4px 10px;
    font-size: var(--fs-xs);
    font-weight: 600;
    color: var(--text-faint);
  }
  .path {
    display: flex;
    flex: 1;
    min-width: 0;
    white-space: nowrap;
  }
  /* What leads to the folder is cut, from its start; the machine and the name only when that is not enough. */
  .before {
    flex: 0 1000000 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
    color: var(--text-faint);
  }
  .host,
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .host {
    color: var(--text-dim);
  }
</style>

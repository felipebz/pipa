<script lang="ts">
  // The conversation's folders, opened from the "+N" beside the header's: the
  // one it runs in, those added to it, each removable, and one more to add.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { menuKeys } from '../lib/menuKeys'
  import { shortPath } from '../lib/paths'

  let { tab, home, at, onAdd, onClose }: { tab: TabState; home: string; at: { x: number; y: number }; onAdd: () => void; onClose: () => void } = $props()

  const off = $derived(tab.dirs.block !== null || tab.dirs.changing)
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="dirs" role="menu" tabindex="-1" aria-label={t('dirs.title')} style:left="{at.x}px" style:top="{at.y}px" {@attach layer(() => onClose())} {@attach menuKeys}>
  <div class="row">
    <span class="mono path" title={tab.dirs.list?.main}>{shortPath(tab.dirs.list?.main ?? '', home)}</span>
    <span class="faint note">{t('dirs.working')}</span>
  </div>
  {#each tab.dirs.extra as dir (dir)}
    <!-- The reason is on what holds the button too: a disabled one may show no hint of its own. -->
    <div class="row" title={tab.dirs.block}>
      <span class="mono path" title={dir}>{shortPath(dir, home)}</span>
      <button class="btn small" role="menuitem" disabled={off} title={tab.dirs.block ?? t('dirs.removeHint', { dir })} aria-label={t('dirs.removeHint', { dir })} onclick={() => void tab.dirs.remove(dir)}>{t('dirs.remove')}</button>
    </div>
  {/each}
  <div class="add" title={tab.dirs.block}>
    <button class="item" role="menuitem" disabled={off} title={tab.dirs.block ?? t('dirs.addHint')} onclick={onAdd}>{t('dirs.add')}</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  /* Fixed, where the "+N" is: the header's titles cut what goes past them. */
  .dirs {
    position: fixed;
    z-index: 41;
    min-width: 300px;
    max-width: min(560px, calc(100vw - 40px));
    max-height: 60vh;
    overflow-y: auto;
    padding: 4px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    outline: none;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 34px;
    padding: 0 6px 0 10px;
  }
  .path {
    min-width: 0;
    font-size: var(--fs-sm);
    overflow-wrap: anywhere;
  }
  .note {
    flex: none;
    padding-right: 4px;
    font-size: var(--fs-xs);
  }
  .row .btn {
    flex: none;
    font-size: var(--fs-xs);
  }
  .add {
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--border-soft);
  }
  .item {
    width: 100%;
    padding: 6px 10px;
    text-align: left;
    border-radius: var(--radius);
  }
  .item:hover:not(:disabled),
  .item:focus-visible {
    background: var(--hover-bg);
  }
  .item:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
</style>

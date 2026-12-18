<script lang="ts">
  // pipa's own preferences, from the sidebar's foot.
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import Icon from './Icon.svelte'

  let open = $state(false)
  let reopen = $state(true)
  let root: HTMLElement

  async function toggle() {
    open = !open
    if (open) reopen = await svc.ReopenTabs()
  }

  function setReopen(on: boolean) {
    reopen = on
    void svc.SetReopenTabs(on)
  }

  function outside(e: PointerEvent) {
    if (open && !root.contains(e.target as Node)) open = false
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={(e) => e.key === 'Escape' && (open = false)} />

<div class="wrap" bind:this={root}>
  <button class="gear" class:on={open} aria-haspopup="true" aria-expanded={open} aria-label={t('prefs.menu')} title={t('prefs.menu')} onclick={toggle}>
    <Icon name="settings" size={13} />
  </button>
  {#if open}
    <div class="menu" role="dialog" aria-label={t('prefs.menu')}>
      <label class="row">
        <input type="checkbox" checked={reopen} onchange={(e) => setReopen(e.currentTarget.checked)} />
        {t('prefs.reopenTabs')}
      </label>
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
    display: flex;
  }
  .gear {
    display: inline-flex;
    padding: 3px;
    border-radius: var(--radius);
    color: inherit;
  }
  .gear:hover,
  .gear.on {
    background: var(--bg-hover);
    color: var(--text);
  }
  /* opens upward, inside the sidebar */
  .menu {
    position: absolute;
    bottom: calc(100% + 8px);
    right: 0;
    width: 232px;
    padding: 4px 0;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 41;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 12px;
    font-size: var(--fs-sm);
    color: var(--text);
    cursor: pointer;
  }
  input {
    accent-color: var(--accent);
    margin: 0;
  }
</style>

<script lang="ts">
  // The notification settings, from the header: on or off, and which events notify.
  import { t } from '../lib/i18n.svelte'
  import type { AttentionKind, NotifySettings } from '../lib/attention'
  import Icon from './Icon.svelte'

  let { settings, onChange }: { settings: NotifySettings; onChange: (s: NotifySettings) => void } = $props()
  let open = $state(false)
  let root: HTMLElement
  const kinds: AttentionKind[] = ['done', 'waiting', 'error']

  function set(key: keyof NotifySettings, on: boolean) {
    onChange({ ...settings, [key]: on })
  }

  function outside(e: PointerEvent) {
    if (open && !root.contains(e.target as Node)) open = false
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={(e) => e.key === 'Escape' && (open = false)} />

<div class="wrap" bind:this={root}>
  <button
    class="chip"
    class:on={open}
    aria-haspopup="true"
    aria-expanded={open}
    aria-label={t('notify.menu')}
    title={t('notify.menu')}
    onclick={() => (open = !open)}
  >
    <Icon name={settings.enabled ? 'bell' : 'bellOff'} />
  </button>
  {#if open}
    <div class="menu">
      <label class="row main">
        <input type="checkbox" checked={settings.enabled} onchange={(e) => set('enabled', e.currentTarget.checked)} />
        {t('notify.enabled')}
      </label>
      <div class="label faint">{t('notify.when')}</div>
      {#each kinds as k (k)}
        <label class="row" class:off={!settings.enabled}>
          <input type="checkbox" disabled={!settings.enabled} checked={settings[k]} onchange={(e) => set(k, e.currentTarget.checked)} />
          {t(`notify.on.${k}`)}
        </label>
      {/each}
      <p class="hint faint">{t('notify.hint')}</p>
    </div>
  {/if}
</div>

<style>
  .wrap {
    position: relative;
  }
  .menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 320px;
    padding: 8px 0;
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
    padding: 5px 14px;
    font-size: var(--fs-md);
    cursor: pointer;
  }
  .row.main {
    padding-bottom: 8px;
  }
  .row.off {
    color: var(--text-faint);
    cursor: default;
  }
  .label {
    padding: 8px 14px 4px;
    border-top: 1px solid var(--border-soft);
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .hint {
    margin: 6px 14px 0;
    font-size: var(--fs-xs);
    line-height: 1.5;
  }
  input {
    accent-color: var(--accent);
    margin: 0;
  }
</style>

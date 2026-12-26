<script lang="ts">
  // The notices at the window's top right: omp's update, pipa's, then the shown tab's toasts.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { svc } from '../lib/bridge'
  import { ompUpdates, type UpdateNotice } from '../lib/ompUpdate.svelte'
  import { pipaUpdates } from '../lib/pipaUpdate.svelte'
  import { appToasts } from '../lib/appToasts.svelte'
  import Kite from './Kite.svelte'

  let {
    tab,
    onUpdateDetails,
  }: {
    /** the tab whose toasts show; null for none */
    tab: TabState | null
    /** the failed update's details, in Settings */
    onUpdateDetails: () => void
  } = $props()

  function updateText(n: UpdateNotice): string {
    switch (n.kind) {
      case 'available':
        return t('update.available', { version: n.version })
      case 'updating':
        return t('update.updating', { version: n.version })
      case 'updated':
        return t('update.updated', { version: n.version })
      case 'failed':
        return t('update.failed', { error: n.message })
    }
  }
</script>

{#if ompUpdates.notice || pipaUpdates.notice || appToasts.list.length || tab?.toasts.length}
  <div class="toasts">
    {#if ompUpdates.notice}
      {const n = $derived(ompUpdates.notice)}
      <div class={['toast', { error: n.kind === 'failed' }]} role="status">
        {#if n.kind === 'updating'}<Kite size={10} flying />{/if}
        <span class="selectable">{updateText(n)}</span>
        {#if n.kind === 'available'}<button class="btn" onclick={() => void ompUpdates.install(true)}>{t('update.install')}</button>{/if}
        {#if n.kind === 'failed'}<button class="btn" onclick={onUpdateDetails}>{t('update.details')}</button>{/if}
        {#if n.kind !== 'updating'}<button class="x" onclick={() => ompUpdates.dismiss()} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>{/if}
      </div>
    {/if}
    {#if pipaUpdates.notice}
      <div class="toast" role="status">
        <span class="selectable">{t('pipaUpdate.available', { version: pipaUpdates.notice })}</span>
        <button class="btn" onclick={() => pipaUpdates.open()}>{t('pipaUpdate.open')}</button>
        <button class="x" onclick={() => pipaUpdates.dismiss()} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>
      </div>
    {/if}
    {#each appToasts.list as toast (toast.id)}
      <div class="toast {toast.level}" role="status">
        <span class="selectable">{toast.text}</span>
        {#each toast.actions as a (a.label)}
          <button class="btn" onclick={() => (a.run(), appToasts.dismiss(toast.id))}>{a.label}</button>
        {/each}
        <button class="x" onclick={() => appToasts.dismiss(toast.id)} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>
      </div>
    {/each}
    {#each tab?.toasts ?? [] as toast (toast.id)}
      <div class="toast {toast.level}">
        <span class="selectable">{toast.text}</span>
        {#if toast.url}<button class="btn" onclick={() => svc.OpenURL(toast.url!)}>{t('app.openLink')}</button>{/if}
        {#if toast.action}
          {const a = $derived(toast.action)}
          <button
            class="btn"
            onclick={() => {
              a.run()
              tab?.dismiss(toast.id)
            }}>{a.label}</button
          >
        {/if}
        <button class="x" onclick={() => tab?.dismiss(toast.id)} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>
      </div>
    {/each}
  </div>
{/if}

<style>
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
    border-radius: var(--radius);
    padding: 8px 10px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    font-size: var(--fs-sm);
  }
  /* The level is the whole border's color, not a stripe on one side. */
  .toast.error {
    border-color: var(--err);
  }
  .toast.warning {
    border-color: var(--warn);
  }
  .toast .x {
    color: var(--text-faint);
    margin-left: auto;
  }
</style>

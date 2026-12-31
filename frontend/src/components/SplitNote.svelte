<script lang="ts">
  import { t } from '../lib/i18n.svelte'

  /** The conversation went on in a copy: another omp, or another tab here, has it open. */
  let { inTab, onRetry, onGo, onDismiss }: { inTab: boolean; onRetry: () => Promise<void>; onGo: () => void; onDismiss: () => void } = $props()
  let trying = $state(false)

  async function retry() {
    trying = true
    try {
      await onRetry()
    } finally {
      trying = false
    }
  }
</script>

<div class="split" role="status">
  <span class="text">{t(inTab ? 'split.inTab' : 'split.elsewhere')}</span>
  {#if inTab}
    <button class="btn" onclick={onGo}>{t('split.go')}</button>
  {:else}
    <button class="btn" disabled={trying} title={t('split.retryHint')} onclick={retry}>{t('split.retry')}</button>
  {/if}
  <button class="x" onclick={onDismiss} title={t('app.dismiss')} aria-label={t('app.dismiss')}>✕</button>
</div>

<style>
  .split {
    display: flex;
    align-items: center;
    gap: 10px;
    /* on the composer's axis */
    max-width: 804px;
    width: calc(100% - 56px);
    margin: 0 auto 8px;
    padding: 6px 8px 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--needs-you) 7%, var(--bg-elev));
    font-size: var(--fs-sm);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .btn,
  .x {
    flex: none;
  }
  .x {
    padding: 2px 4px;
    color: var(--text-faint);
  }
  .x:hover {
    color: var(--text);
  }
</style>

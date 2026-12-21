<script lang="ts">
  // While omp waits to try a request again: when, why, and a way to stop trying.
  import { t } from '../lib/i18n.svelte'
  import type { TabState } from '../lib/tab.svelte'

  let { tab }: { tab: TabState } = $props()
  const retry = $derived(tab.autoRetry)

  // The seconds left, counted down once a second until the attempt.
  let now = $state(Date.now())
  $effect(() => {
    if (!retry) return
    now = Date.now()
    const timer = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(timer)
  })
  const left = $derived(retry ? Math.max(0, Math.ceil((retry.until - now) / 1000)) : 0)
</script>

{#if retry}
  <div class="retry" role="status">
    <div class="line">
      <span class="dim">{t('tab.retrying', { attempt: retry.attempt, max: retry.max })}{#if left > 0}{' '}{t('tab.retryIn', { seconds: left })}{/if}</span>
      <button class="btn" onclick={() => void tab.stopRetry()}>{t('tab.stopRetry')}</button>
    </div>
    {#if retry.error}<div class="why faint ellipsis" title={retry.error}>{retry.error}</div>{/if}
  </div>
{/if}

<style>
  .retry {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin: 10px 0;
    min-width: 0;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    font: var(--fs-sm) var(--mono);
  }
  .why {
    font: var(--fs-xs) var(--mono);
  }
</style>

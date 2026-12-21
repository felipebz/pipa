<script lang="ts">
  // The session's goal above the composer while it has one: the objective,
  // its status, what it used, and pause, resume and drop.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { duration } from '../lib/format'
  import { goalTokens } from '../lib/context'
  import StatusDot, { type DotState } from './StatusDot.svelte'

  let { tab }: { tab: TabState } = $props()

  const goal = $derived(tab.goal?.goal)
  const status = $derived(goal?.status)
  /** the agent works on it, or is about to; not while it waits for you */
  const live = $derived(status === 'active' && tab.phase === 'running')
  /** paused or out of budget, it waits on you to go on */
  const mark = $derived<DotState>(live ? 'running' : status === 'active' ? 'queued' : status === 'complete' ? 'done' : 'needsYou')
  const off = $derived(tab.blocked || tab.goalBusy)

  let confirmDrop = $state(false)

  async function drop() {
    confirmDrop = false
    await tab.goalCommand({ op: 'drop' })
  }
</script>

{#if goal && status}
  <div class="goal {status}" role="status">
    <div class="row">
      <StatusDot state={mark} named />
      <span class="label">{t('goal.title')}</span>
      <span class="objective ellipsis" title={goal.objective}>{goal.objective}</span>
      <span class="pill">{t(`goal.status.${status}`)}</span>
      <span class="use faint mono" title={t('goal.usage')}>{goalTokens(goal)}{goal.timeUsedSeconds ? ` · ${duration(goal.timeUsedSeconds * 1000)}` : ''}</span>
      {#if confirmDrop}
        <span class="confirm">{t('goal.dropConfirm')}</span>
        <button class="btn" onclick={() => (confirmDrop = false)}>{t('goal.cancel')}</button>
        <button class="btn danger" disabled={off} onclick={drop}>{t('goal.drop')}</button>
      {:else}
        {#if status === 'active'}
          <button class="btn" disabled={off} onclick={() => tab.goalCommand({ op: 'pause' })} title={t('goal.pauseHint')}>{t('goal.pause')}</button>
        {:else if status === 'paused'}
          <button class="btn primary" disabled={off} onclick={() => tab.goalCommand({ op: 'resume' })} title={t('goal.resumeHint')}>{t('goal.resume')}</button>
        {/if}
        {#if status !== 'complete'}
          <button class="btn" disabled={off} onclick={() => (confirmDrop = true)}>{t('goal.drop')}</button>
        {/if}
      {/if}
    </div>
    <!-- One line while a request waits: the room is the request's. -->
    {#if tab.ui.length === 0 && !confirmDrop && status === 'paused'}
      <div class="hint faint">{t('goal.pausedHint')}</div>
    {:else if tab.ui.length === 0 && !confirmDrop && status === 'budget-limited'}
      <div class="hint faint">{t('goal.budgetHint')}</div>
    {/if}
  </div>
{/if}

<style>
  .goal {
    margin-bottom: 8px;
    padding: 6px 8px 6px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    /* The state is a light wash of its color, not a stripe on one side. */
    background: color-mix(in srgb, var(--running) 7%, var(--bg-elev));
    font-size: var(--fs-sm);
  }
  .goal.paused,
  .goal.budget-limited {
    background: color-mix(in srgb, var(--needs-you) 7%, var(--bg-elev));
  }
  .goal.complete {
    background: color-mix(in srgb, var(--ok) 7%, var(--bg-elev));
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .label {
    flex: none;
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
  }
  .objective {
    flex: 1;
    min-width: 0;
    color: var(--text);
  }
  .pill {
    flex: none;
    padding: 0 6px;
    border-radius: 9px;
    font-size: var(--fs-xs);
    color: var(--running);
    background: color-mix(in srgb, var(--running) 14%, transparent);
  }
  .paused .pill,
  .budget-limited .pill {
    color: var(--needs-you);
    background: color-mix(in srgb, var(--needs-you) 14%, transparent);
  }
  .complete .pill {
    color: var(--ok);
    background: color-mix(in srgb, var(--ok) 14%, transparent);
  }
  .use {
    flex: none;
    font-size: var(--fs-xs);
  }
  .confirm {
    flex: none;
    color: var(--text);
  }
  .btn {
    flex: none;
    height: 24px;
    padding: 0 9px;
    font-size: var(--fs-sm);
  }
  .btn:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .btn.danger:not(:disabled) {
    color: var(--err);
  }
  .hint {
    margin: 3px 0 0 15px;
    font-size: var(--fs-xs);
  }
</style>

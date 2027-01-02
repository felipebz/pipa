<script lang="ts">
  // The subagents at work above the composer, as the plan and the jobs show:
  // one line with how many run and what the first is at, or each of them with
  // a way to cancel it. The Subagents panel has their conversations.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { activity } from '../lib/subagents'
  import { elapsed, isRunning, statusLabel } from '../lib/subagents.svelte'
  import FoldBox from './FoldBox.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'

  let { tab, onOpen }: { tab: TabState; onOpen: (id: string) => void } = $props()
  const subs = $derived(tab.subagents)
  // A pending request needs the room: the header counts them meanwhile.
  const shown = $derived(subs.running > 0 && !tab.ui.length)
  const first = $derived(subs.batch.find(isRunning))
  const held = $derived(tab.phase === 'paused' ? 'paused' : null)
  let open = $state(false)
  $effect(() => {
    if (!shown) open = false
  })
</script>

{#if shown}
  <FoldBox name="subs" label={t('app.subagents')} count={subs.running} {open} hint={open ? t('subagents.collapse') : t('subagents.expand')} onToggle={() => (open = !open)}>
    {#snippet now()}
      {#if first && !open}
        <StatusDot state={held ?? 'running'} />
        <span class="now ellipsis"><span class="mono">{first.id}</span>{#if activity(first)}<span class="faint">{` · ${activity(first)}`}</span>{/if}</span>
      {/if}
    {/snippet}
    {#snippet action()}
      <!-- Folded too when nobody else stops them: after an abort, or while the agent waits for them. -->
      {#if open || subs.canCancel}<button class="act" onclick={() => void subs.cancel()}>{t('subagents.cancelAll')}</button>{/if}
    {/snippet}
    {#each subs.batch as s (s.id)}
      <div class="sub">
        <StatusDot state={(isRunning(s) && held) || runState(s.status)} named />
        <button class="name mono ellipsis" title={t('subagents.open', { id: s.id })} onclick={() => onOpen(s.id)}>{s.id}</button>
        <span class="text ellipsis" title={activity(s)}>{activity(s)}</span>
        <span class="status {s.status}">{statusLabel(s.status)}</span>
        <span class="faint">{elapsed(s)}</span>
        {#if isRunning(s)}
          <button class="act" aria-label={t('subagents.cancelOne', { id: s.id })} onclick={() => void subs.cancel([s.id])}>{t('subagents.cancel')}</button>
        {/if}
      </div>
    {/each}
  </FoldBox>
{/if}

<style>
  .sub {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 26px;
  }
  .sub > :global(*) {
    flex: none;
  }
  .sub > .text {
    flex: 1;
    min-width: 0;
    color: var(--text-dim);
  }
  /* A long one gives way once the text has none left to give. */
  .sub > .name {
    flex: 0 1 auto;
    min-width: 0;
    color: var(--text);
  }
  .name:hover {
    text-decoration: underline;
  }
  .status.completed {
    color: var(--ok);
  }
  .status.failed {
    color: var(--err);
  }
  .status.aborted {
    color: var(--text-faint);
  }
</style>

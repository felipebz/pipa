<script lang="ts">
  // omp's background jobs (/jobs) above the composer, as the plan shows: one
  // line with how many run and the first of them, or each with a way to cancel
  // it. The jobs that run subagents are left to the subagents' own box.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { jobStatus } from '../lib/jobs.svelte'
  import FoldBox from './FoldBox.svelte'

  let { tab }: { tab: TabState } = $props()
  const jobs = $derived(tab.jobs)
  const list = $derived(jobs.others)
  const shown = $derived(jobs.waiting ? !jobs.onlyAgents : !!list?.running)
  const first = $derived(list?.rows.find((r) => r.kind === 'job' && r.status === 'running'))
  const pending = $derived(tab.ui.length > 0)

  /** omp has no event for a job: the list is read again this often while it shows */
  const POLL_MS = 3000
  $effect(() => {
    const state = tab.jobs
    if (!state.open) return
    void state.load()
    const timer = setInterval(() => void state.load(), POLL_MS)
    return () => clearInterval(timer)
  })
  // It folds when it goes, and for a pending request, which needs the room.
  $effect(() => {
    if (!shown || pending) tab.jobs.open = false
  })
  // Another tab shows: this one's jobs are read at the pace of a folded panel.
  $effect(() => {
    const state = tab.jobs
    return () => (state.open = false)
  })
</script>

{#if shown}
  <FoldBox name="jobs" label={t('jobs.title')} count={list?.running} open={jobs.open} hint={jobs.open ? t('jobs.collapse') : t('jobs.expand')} onToggle={() => (jobs.open = !jobs.open)}>
    {#snippet now()}
      {#if first?.kind === 'job' && !jobs.open}<span class="now mono ellipsis">{first.label || first.id}</span>{/if}
    {/snippet}
    {#snippet action()}
      {#if jobs.open && jobs.cancellable.length}<button class="act" disabled={!!jobs.killing} onclick={() => void jobs.killAll()}>{t('jobs.cancelAll')}</button>{/if}
    {/snippet}
    {#if list}
      {#each list.rows as row, i (i)}
        <div class="job mono" style:padding-left="{row.indent}ch">
          {#if row.kind === 'agent'}
            <span class="faint">{row.id}</span>
          {:else}
            <span class="id" title={row.agent || undefined}>{row.id}</span>
            <span class="text ellipsis" title={row.label}>{row.label}</span>
            <span class="faint">{row.type}</span>
            <span class="status {row.status}">{jobStatus(row.status)}</span>
            <span class="faint">{row.duration}</span>
            {#if jobs.cancellable.includes(row.id)}
              <button class="act" disabled={!!jobs.killing} aria-label={t('jobs.cancelOne', { id: row.id })} onclick={() => void jobs.kill(row.id)}>{t('jobs.cancel')}</button>
            {/if}
          {/if}
        </div>
      {/each}
    {:else if jobs.report && 'text' in jobs.report}
      <div class="raw selectable">{jobs.report.text}</div>
    {:else}
      <div class="raw faint">{t('jobs.loading')}</div>
    {/if}
  </FoldBox>
{/if}

<style>
  .job {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 26px;
  }
  .job > span {
    flex: none;
  }
  .job > .text {
    flex: 1;
    min-width: 0;
    color: var(--text-dim);
  }
  .id {
    color: var(--text);
  }
  .status.completed {
    color: var(--ok);
  }
  .status.failed {
    color: var(--err);
  }
  .status.cancelled {
    color: var(--text-faint);
  }
  .raw {
    padding: 4px 0;
    white-space: pre-wrap;
  }
</style>

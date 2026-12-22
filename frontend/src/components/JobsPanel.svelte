<script lang="ts">
  // omp's background jobs (/jobs) above the composer, as the plan shows: one
  // line with how many run and the first of them, or each with a way to cancel it.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { jobStatus } from '../lib/jobs.svelte'

  let { tab }: { tab: TabState } = $props()
  const jobs = $derived(tab.jobs)
  const list = $derived(jobs.report && 'rows' in jobs.report ? jobs.report : null)
  const shown = $derived(jobs.waiting || jobs.running > 0)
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
  <div class="jobs">
    <div class="top">
      <button class="bar" aria-expanded={jobs.open} title={jobs.open ? t('jobs.collapse') : t('jobs.expand')} onclick={() => (jobs.open = !jobs.open)}>
        <span class="chev" class:open={jobs.open}>›</span>
        <span class="label">{t('jobs.title')}</span>
        {#if list}<span class="count mono">{list.running}</span>{/if}
        {#if first?.kind === 'job' && !jobs.open}<span class="now mono ellipsis">{first.label || first.id}</span>{/if}
      </button>
      {#if jobs.open && list?.running}<button class="act" disabled={!!jobs.killing} onclick={() => void jobs.kill('all')}>{t('jobs.cancelAll')}</button>{/if}
    </div>
    {#if jobs.open}
      <div class="list">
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
                {#if row.status === 'running'}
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
      </div>
    {/if}
  </div>
{/if}

<style>
  .jobs {
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
    font-size: var(--fs-sm);
  }
  .top {
    display: flex;
    align-items: center;
    padding-right: 10px;
  }
  .bar {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    text-align: left;
    color: var(--text-dim);
  }
  .bar:hover {
    color: var(--text);
  }
  .chev {
    display: inline-block;
    width: 10px;
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .label {
    flex: none;
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
  }
  .count {
    color: var(--text);
  }
  .now {
    flex: 1;
    min-width: 0;
    color: var(--text-dim);
  }
  .list {
    max-height: 38vh;
    overflow-y: auto;
    padding: 4px 10px 8px 28px;
    border-top: 1px solid var(--border-soft);
  }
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
  .act {
    flex: none;
    padding: 1px 6px;
    font: var(--fs-xs) var(--font);
    color: var(--text-dim);
    border-radius: var(--radius);
  }
  .act:hover:not(:disabled) {
    color: var(--hover-fg);
    background: var(--hover-bg);
  }
  .act:disabled {
    color: var(--disabled-fg);
  }
  .raw {
    padding: 4px 0;
    white-space: pre-wrap;
  }
</style>

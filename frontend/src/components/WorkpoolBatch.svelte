<script lang="ts">
  // The items a subagent got from a workpool(), instead of omp's template for them.
  import { t } from '../lib/i18n.svelte'
  import { batchName, type Workpool } from '../lib/workpool'
  import Markdown from './Markdown.svelte'

  let { work, agent }: { work: Workpool; /** the subagent's id */ agent?: string } = $props()
</script>

<div class="workpool">
  <div class="label" title={work.batch}>{t('subagents.batch', { pool: work.pool, batch: batchName(work.batch, agent) })}</div>
  {#each work.items as item, i (i)}
    <div class={['item', { many: work.items.length > 1 }]}>
      {#if work.items.length > 1}<span class="label n">{i + 1}</span>{/if}
      <div class="text"><Markdown text={item} /></div>
    </div>
  {/each}
  {#if work.rules}
    <details class="rules">
      <summary>{t('subagents.batchRules')}</summary>
      <div class="rules-text">{work.rules}</div>
    </details>
  {/if}
</div>

<style>
  .label,
  .rules {
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .label {
    overflow-wrap: anywhere;
  }
  .item {
    margin-top: 6px;
  }
  .many {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .many + .many {
    padding-top: 6px;
    border-top: 1px solid var(--border);
  }
  .n {
    flex: none;
    min-width: 1.5ch;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .rules {
    margin-top: 8px;
  }
  .rules summary {
    cursor: pointer;
  }
  .rules-text {
    margin-top: 4px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>

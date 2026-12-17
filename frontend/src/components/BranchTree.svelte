<script lang="ts">
  // The whole session tree, as omp's /tree shows it: every branch, the active path
  // marked. Clicking a point moves there; a prompt comes back to the composer.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import Kite from './Kite.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  let summarize = $state(false)
  const rows = $derived(tab.tree.rows())
  const block = $derived(tab.branchBlock)
  const kinds = { user: 'tree.user', assistant: 'tree.assistant', summary: 'tree.summary', compaction: 'tree.compaction' } as const

  async function jump(id: string) {
    const r = await tab.navigate(id, summarize)
    if (!r) return
    if (r.editorText != null) tab.editorText = r.editorText
    onClose()
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !tab.moving) {
      e.preventDefault()
      onClose()
    }
  }

  function scrollToLeaf(el: HTMLElement) {
    el.querySelector('.leaf')?.scrollIntoView({ block: 'center' })
  }
</script>

<svelte:window onkeydown={keydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={() => !tab.moving && onClose()}>
  <div class="panel" role="dialog" aria-modal="true" aria-labelledby="tree-title" tabindex="-1" onclick={(e) => e.stopPropagation()}>
    <div class="head">
      <h2 id="tree-title">{t('tree.title')}</h2>
      <button class="x" onclick={onClose} disabled={!!tab.moving} aria-label={t('tree.cancel')}>✕</button>
    </div>
    <p class="faint hint">{t('tree.hint')}</p>
    <div class="rows" use:scrollToLeaf>
      {#each rows as r (r.id)}
        <button
          class="row"
          class:active={r.active}
          class:leaf={r.leaf}
          class:start={r.start}
          style:padding-left="{10 + r.depth * 18}px"
          disabled={!!block}
          title={block ?? r.text}
          onclick={() => jump(r.id)}
        >
          <span class="mark">{r.active ? '•' : r.start ? '↳' : ''}</span>
          {#if r.label}<span class="label">[{r.label}]</span>{/if}
          <span class="kind {r.kind}">{t(kinds[r.kind])}</span>
          <span class="text ellipsis">{r.text}</span>
          {#if r.leaf}<span class="cur">{t('tree.current')}</span>{/if}
        </button>
      {/each}
      {#if rows.length === 0}<div class="faint none">{t('tree.empty')}</div>{/if}
    </div>
    <div class="foot">
      {#if tab.moving === 'summarizing'}
        <span class="busy"><Kite size={10} flying /> {t('tree.summarizing')}</span>
        <button class="btn" onclick={() => tab.abortSummary()}>{t('tree.cancel')}</button>
      {:else}
        <label class="sum"><input type="checkbox" bind:checked={summarize} disabled={!!tab.moving} /> {t('tree.summarize')}</label>
      {/if}
    </div>
  </div>
</div>

<style>
  .veil {
    position: absolute;
    inset: 0;
    z-index: 60;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    justify-content: center;
    padding: 6vh 20px;
  }
  .panel {
    width: 720px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
  }
  .head {
    display: flex;
    align-items: center;
    padding: 12px 16px 0;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .x {
    color: var(--text-dim);
    padding: 2px 6px;
  }
  .hint {
    margin: 4px 16px 10px;
    font-size: var(--fs-xs);
  }
  .rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border-top: 1px solid var(--border-soft);
    border-bottom: 1px solid var(--border-soft);
    padding: 6px 0;
  }
  .row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding-top: 4px;
    padding-bottom: 4px;
    padding-right: 12px;
    color: var(--text-dim);
  }
  .row:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text);
  }
  .row.active {
    color: var(--text);
  }
  .row.start {
    margin-top: 6px;
  }
  .row.start .mark {
    color: var(--text-faint);
  }
  .row.leaf {
    background: var(--accent-soft);
  }
  .mark {
    width: 12px;
    flex: none;
    color: var(--accent);
  }
  .label {
    flex: none;
    color: var(--warn);
    font-family: var(--mono);
    font-size: var(--fs-xs);
  }
  .kind {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--text-faint);
    min-width: 44px;
  }
  .kind.user {
    color: var(--accent);
  }
  .kind.summary,
  .kind.compaction {
    color: var(--accent-2);
  }
  .text {
    min-width: 0;
    flex: 1;
  }
  .cur {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--accent);
  }
  .none {
    padding: 8px 16px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    font-size: var(--fs-sm);
  }
  .sum {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-dim);
  }
  .busy {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    color: var(--text-dim);
  }
</style>

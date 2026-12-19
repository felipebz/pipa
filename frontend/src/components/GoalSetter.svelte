<script lang="ts">
  // The composer's "Objective" chip: sets a goal omp's agent then works
  // toward on its own, with an optional token budget.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'

  // hidden: the chip lives in the composer's "⋯" menu, which opens the setter through open.
  let { tab, open = $bindable(false), hidden = false }: { tab: TabState; open?: boolean; hidden?: boolean } = $props()

  let objective = $state('')
  let budget = $state<number | null>(null)

  const block = $derived(tab.goalBlock)
  const budgetOk = $derived(budget == null || (Number.isInteger(budget) && budget > 0))
  const ready = $derived(!block && !tab.goalBusy && !!objective.trim() && budgetOk)

  async function start() {
    if (!ready) return
    if (await tab.createGoal(objective, budget ?? undefined)) {
      open = false
      objective = ''
      budget = null
    }
  }

  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void start()
    }
  }

  function autofocus(el: HTMLTextAreaElement) {
    el.focus()
  }
</script>

<div class="pop goalpop">
  {#if !hidden}
    <button class="chip" class:on={open} disabled={!!block} title={block ?? t('goal.setHint')} aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = !open)}>
      <span class="ico">◎</span><span>{t('goal.chip')}</span>
    </button>
  {/if}
  {#if open && !block}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="backdrop" onclick={() => (open = false)}></div>
    <div class="setter" role="dialog" aria-label={t('goal.set')} use:layer={{ close: () => (open = false) }}>
      <div class="title">{t('goal.set')}</div>
      <textarea rows="3" placeholder={t('goal.objectivePlaceholder')} bind:value={objective} onkeydown={keys} use:autofocus></textarea>
      <label class="budget">
        <span class="faint">{t('goal.budget')}</span>
        <input type="number" min="1" step="1000" placeholder={t('goal.budgetPlaceholder')} bind:value={budget} onkeydown={keys} class:bad={!budgetOk} />
      </label>
      <div class="hint faint">{t('goal.setExplain')}</div>
      <div class="actions">
        <button class="btn" onclick={() => (open = false)}>{t('goal.cancel')}</button>
        <button class="btn primary" disabled={!ready} onclick={start}>{t('goal.start')}</button>
      </div>
    </div>
  {/if}
</div>

<style>
  /* Its whole label or, in a narrow composer, the "⋯" menu: never cut. */
  .goalpop {
    position: relative;
    flex-shrink: 0;
  }
  .chip:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .ico {
    color: var(--text-dim);
  }
  .chip:disabled .ico {
    color: inherit;
  }
  .chip.on {
    background: var(--hover-bg);
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .setter {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    z-index: 41;
    width: 380px;
    max-width: calc(100vw - 24px);
    padding: 10px 12px 12px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    font-size: var(--fs-sm);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .title {
    font-weight: 600;
  }
  textarea,
  input {
    width: 100%;
    padding: 6px 8px;
    font: inherit;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    resize: vertical;
  }
  textarea:focus,
  input:focus {
    outline: none;
    border-color: var(--focus-ring);
  }
  input.bad {
    border-color: var(--err);
  }
  .budget {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--fs-xs);
  }
  .hint {
    font-size: var(--fs-xs);
    line-height: 1.45;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .btn {
    height: 26px;
    padding: 0 12px;
  }
  .btn:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
</style>

<script lang="ts">
  // The objective's setter, opened from the composer's Mode chip: sets a goal
  // omp's agent then works toward on its own, with an optional token budget.
  // Guided, it takes a rough idea, or nothing, and the agent asks for the rest
  // in the conversation.
  import { tick } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { layer } from '../lib/layers'
  import { focusComposer } from '../lib/focus'

  let { tab, guided = false, open = $bindable(false) }: { tab: TabState; guided?: boolean; open?: boolean } = $props()

  /** the objective, or the idea of one: what was typed for one form is there for the other */
  let objective = $state('')
  let budget = $state<number | null>(null)

  const title = $derived(t(guided ? 'goal.guided' : 'goal.set'))
  const block = $derived(tab.goalBlock)
  const budgetOk = $derived(budget == null || (Number.isInteger(budget) && budget > 0))
  const ready = $derived(!block && !tab.goalBusy && (guided || (!!objective.trim() && budgetOk)))

  async function start() {
    if (!ready) return
    if (!(await (guided ? tab.guideGoal(objective) : tab.createGoal(objective, budget ?? undefined)))) return
    open = false
    objective = ''
    budget = null
    // The conversation goes on in the composer, the agent's questions too.
    void tick().then(focusComposer)
  }

  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void start()
    }
  }

  // Once the form is a layer: Esc and Cancel then give the focus back to the Mode chip.
  function autofocus(el: HTMLTextAreaElement) {
    void tick().then(() => el.focus())
  }
</script>

<div class="pop goalpop">
  {#if open && !block}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="backdrop" onclick={() => (open = false)}></div>
    <div class="setter" role="dialog" aria-label={title} {@attach layer(() => (open = false))}>
      <div class="title">{title}</div>
      <textarea rows="3" placeholder={t(guided ? 'goal.ideaPlaceholder' : 'goal.objectivePlaceholder')} bind:value={objective} onkeydown={keys} {@attach autofocus}></textarea>
      {#if !guided}
        <label class="budget">
          <span class="faint">{t('goal.budget')}</span>
          <input type="number" min="1" step="1000" placeholder={t('goal.budgetPlaceholder')} bind:value={budget} onkeydown={keys} class={{ bad: !budgetOk }} />
        </label>
      {/if}
      <div class="hint faint">{t(guided ? 'goal.guidedExplain' : 'goal.setExplain')}</div>
      <div class="actions">
        <button class="btn" onclick={() => (open = false)}>{t('goal.cancel')}</button>
        <button class="btn primary" disabled={!ready} onclick={start}>{t('goal.start')}</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .goalpop {
    position: relative;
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
  /* A field marked wrong keeps its red edge: it has the usual ring around it instead. */
  textarea:focus,
  input:not(.bad):focus {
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

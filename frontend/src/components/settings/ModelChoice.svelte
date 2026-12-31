<script lang="ts">
  // The model of a role or of a kind of subagent, its reasoning level beside it,
  // and the list to choose another from, which opens under them.
  import type { Snippet } from 'svelte'
  import { t } from '../../lib/i18n.svelte'
  import { layer } from '../../lib/layers'
  import type { ModelRow, RoleModel } from '../../lib/modelRoles'
  import ModelList from '../ModelList.svelte'
  import Caret from '../Caret.svelte'

  let {
    label,
    levelLabel,
    levelDefault,
    model,
    other,
    level = '',
    levels,
    disabled = false,
    open,
    query = $bindable(),
    rows,
    recent,
    placeholder,
    onToggle,
    onPick,
    onLevel,
  }: {
    label: string
    levelLabel: string
    /** what no level of its own is called */
    levelDefault: string
    model?: Pick<RoleModel, 'name' | 'selector'>
    /** what shows without a model */
    other: Snippet
    level?: string
    /** the levels to choose from; none given, no choice shows */
    levels?: string[] | null
    disabled?: boolean
    open: boolean
    query: string
    rows: ModelRow[]
    recent: number
    placeholder: string
    onToggle: () => void
    onPick: (row: ModelRow) => void
    onLevel: (level: string) => void
  } = $props()

  /** The whole line, not the list alone: its name says whose model is being chosen. */
  function reveal(el: HTMLElement) {
    el.closest('[data-line]')?.scrollIntoView?.({ block: 'nearest' })
  }
</script>

<div class="controls">
  <button class="model" {disabled} aria-label={label} aria-expanded={open} onclick={onToggle}>
    <span class="which">
      {#if model}
        <span>{model.name}</span>
        <span class="faint mono small">{model.selector}</span>
      {:else}
        {@render other()}
      {/if}
    </span>
    <span class="faint"><Caret to={open ? 'up' : 'down'} /></span>
  </button>
  {#if levels}
    <select class="select" aria-label={levelLabel} disabled={disabled || !levels.length} value={level} onchange={(e) => onLevel(e.currentTarget.value)}>
      <option value="">{levelDefault}</option>
      {#each levels as l (l)}<option value={l}>{l}</option>{/each}
    </select>
  {/if}
</div>
{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={onToggle}></div>
  <div class="picker" {@attach layer(() => onToggle())} {@attach reveal}>
    <ModelList {rows} bind:query {recent} {placeholder} {onPick} />
  </div>
{/if}

<style>
  .small {
    font-size: var(--fs-xs);
  }
  /* The model takes what the level leaves; both have the same height, and the list opens under them, from edge to edge. */
  .controls {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px;
    gap: 8px;
  }
  .model {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    padding: 4px 8px;
    text-align: left;
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    background: var(--field-bg);
    color: var(--field-fg);
  }
  .model:hover:not(:disabled) {
    background: var(--hover-bg);
  }
  .model:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
    cursor: default;
  }
  .model:disabled .faint {
    color: inherit;
  }
  .which {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .select {
    width: 100%;
    background: var(--field-bg);
    color: var(--field-fg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    font: inherit;
    font-size: var(--fs-sm);
    padding: 4px 8px;
  }
  .select:disabled {
    background: var(--disabled-bg);
    color: var(--disabled-fg);
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  /* In the row, not over it: the dialog's scroll would cut a floating one. */
  .picker {
    position: relative;
    z-index: 41;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev2);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    overflow: hidden;
    --model-list-height: 230px;
  }
</style>

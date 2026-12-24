<script lang="ts">
  // A box above the composer (the plan, the subagents, the background jobs):
  // one line with its count and what goes on now or, open, its whole list.
  import type { Snippet } from 'svelte'

  let {
    name,
    label,
    count,
    open,
    hint,
    onToggle,
    now,
    action,
    children,
  }: {
    /** the class that tells the box from the others */
    name: string
    label: string
    count?: string | number
    open: boolean
    /** what a click on the line does */
    hint: string
    onToggle: () => void
    /** what goes on, on the line: its text in a `.now` */
    now?: Snippet
    /** a button at the end of the line: an `.act`, as the ones in the list */
    action?: Snippet
    children: Snippet
  } = $props()
</script>

<div class={['fold', name, { open }]}>
  <div class="top">
    <button class="bar" aria-expanded={open} title={hint} onclick={onToggle}>
      <span class={['chev', { open }]}>›</span>
      <span class="label">{label}</span>
      {#if count !== undefined}<span class="count mono">{count}</span>{/if}
      {@render now?.()}
    </button>
    {@render action?.()}
  </div>
  {#if open}<div class="list">{@render children()}</div>{/if}
</div>

<style>
  .fold {
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg-elev);
    font-size: var(--fs-sm);
  }
  .top {
    display: flex;
    align-items: center;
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
  .bar :global(.now) {
    flex: 1;
    min-width: 0;
  }
  .list {
    max-height: 38vh;
    overflow-y: auto;
    padding: 4px 10px 8px 28px;
    border-top: 1px solid var(--border-soft);
  }
  .fold :global(.act) {
    flex: none;
    padding: 1px 6px;
    font: var(--fs-xs) var(--font);
    color: var(--text-dim);
    border-radius: var(--radius);
  }
  .fold :global(.act:hover:not(:disabled)) {
    color: var(--hover-fg);
    background: var(--hover-bg);
  }
  .fold :global(.act:disabled) {
    color: var(--disabled-fg);
  }
  .top > :global(.act) {
    margin-right: 10px;
  }
</style>

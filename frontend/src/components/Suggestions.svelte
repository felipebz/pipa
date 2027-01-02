<script lang="ts" generics="T">
  // A list of suggestions over the composer (/ commands, @ mentions, ^ models): the
  // composer moves the choice with its keys; the chosen row stays in view.
  import type { Snippet } from 'svelte'

  let {
    items,
    selected,
    key,
    onHover,
    onPick,
    row,
    mention = false,
    left,
    label,
    listbox = false,
    rowClass = '',
    header,
    none = '',
    footer,
  }: {
    items: T[]
    /** the index of the chosen row; the composer changes it */
    selected: number
    /** each row's key */
    key: (item: T) => string
    onHover: (i: number) => void
    onPick: (item: T) => void
    /** what a row shows */
    row: Snippet<[T]>
    /** placed at the caret, narrower than the composer */
    mention?: boolean
    /** its left edge, in px, for a mention list */
    left?: number
    label?: string
    /** a listbox whose rows keep the focus in the textarea */
    listbox?: boolean
    /** another class for each row */
    rowClass?: string
    /** what stays over the rows while they scroll */
    header?: Snippet
    /** what a list without rows says */
    none?: string
    /** what stays under the rows */
    footer?: Snippet
  } = $props()

  let list = $state<HTMLDivElement>()
  // The chosen row stays in view past the list's edge.
  $effect(() => {
    void selected
    list?.querySelector('.srow.sel')?.scrollIntoView?.({ block: 'nearest' })
  })
</script>

<div class={['slash', { mention }]} style:left={left != null ? `${left}px` : undefined}>
  {#if header}<div class="head">{@render header()}</div>{/if}
  {#if !items.length}<div class="none faint" role="status">{none}</div>{/if}
  <div class={['rows', { empty: !items.length }]} bind:this={list} role={listbox ? 'listbox' : undefined} aria-label={label}>
  {#each items as item, i (key(item))}
    {#if listbox}
      <button class={['srow', rowClass, { sel: i === selected }]} role="option" aria-selected={i === selected} onmouseenter={() => onHover(i)} onmousedown={(e) => e.preventDefault()} onclick={() => onPick(item)}>
        {@render row(item)}
      </button>
    {:else}
      <button class={['srow', rowClass, { sel: i === selected }]} onmouseenter={() => onHover(i)} onclick={() => onPick(item)}>
        {@render row(item)}
      </button>
    {/if}
  {/each}
  </div>
  {#if footer}{@render footer()}{/if}
</div>

<style>
  .slash {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    right: 0;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    z-index: 30;
    max-height: 320px;
    display: flex;
    flex-direction: column;
  }
  .head {
    flex: none;
    border-bottom: 1px solid var(--border);
  }
  .rows {
    min-height: 0;
    padding: 4px;
    overflow-y: auto;
    overflow-x: hidden;
  }
  .rows.empty {
    display: none;
  }
  .none {
    padding: 9px 12px;
    font-size: var(--fs-sm);
  }
  .srow {
    display: flex;
    gap: 10px;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: 5px 8px;
    border-radius: var(--radius);
  }
  .srow.sel {
    background: var(--sel-bg);
  }
  .srow.cmd {
    flex-direction: column;
    align-items: stretch;
    gap: 1px;
  }
  .mention {
    right: auto;
    width: 440px;
    max-width: 100%;
  }
  .mention .srow {
    align-items: center;
  }
</style>

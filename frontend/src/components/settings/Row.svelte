<script lang="ts">
  // One setting: its label and a short description, the control on the right.
  // extra shows under the description, for what the setting has to say at length.
  import type { Snippet } from 'svelte'

  let { label, description, id, off = false, extra, children }: { label: string; description?: string; id?: string; off?: boolean; extra?: Snippet; children: Snippet } = $props()
</script>

<div class={['row', { off }]}>
  <div class="text">
    <label class="label" for={id}>{label}</label>
    {#if description}<div class="description faint">{description}</div>{/if}
    {#if extra}{@render extra()}{/if}
  </div>
  <div class="control">{@render children()}</div>
</div>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border-soft);
  }
  .row:last-child {
    border-bottom: none;
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .label {
    display: block;
    color: var(--text);
  }
  .off .label {
    color: var(--text-faint);
  }
  .description {
    margin-top: 2px;
    font-size: var(--fs-sm);
    line-height: 1.45;
  }
  .control {
    flex: none;
    display: flex;
    align-items: center;
  }
  .control :global(input[type='checkbox']) {
    accent-color: var(--sel-mark);
    width: 15px;
    height: 15px;
    margin: 0;
  }
</style>

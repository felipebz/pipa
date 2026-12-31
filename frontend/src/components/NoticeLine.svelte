<script lang="ts">
  // What the agent told the user while it worked: a line, whole and in plain text.
  import { NOTIFY } from '../lib/notices'
  import { toolLabel } from '../lib/tools'
  import Icon from './Icon.svelte'

  let { text }: { text: string } = $props()
</script>

<div class="tool notice">
  <span class="ico"><Icon name="bell" size={14} /></span>
  <span class="name">{toolLabel(NOTIFY)}</span>{' '}
  <span class="text selectable">{text}</span>
</div>

<style>
  /* The header of a tool's card (ToolCard), as tall as its text. */
  .notice {
    display: flex;
    gap: 8px;
    padding-block: calc(5px * var(--ui-scale));
    line-height: calc(20px * var(--ui-scale));
  }
  .ico {
    flex: none;
    display: flex;
    align-items: center;
    height: calc(20px * var(--ui-scale));
    color: var(--text-faint);
  }
  .name {
    flex: none;
    font-size: var(--fs-md);
    font-weight: 500;
  }
  .text {
    min-width: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: var(--fs-md);
  }
</style>

<script lang="ts">
  // Extensions' widgets (setWidget) on one side of the composer, as the TUI
  // shows them by the editor: each its lines, in mono, the basic ANSI colors in
  // the theme's.
  import type { Widget } from '../lib/tab.svelte'
  import { ansiSpans } from '../lib/ansi'

  let { widgets, placement }: { widgets: Widget[]; placement: Widget['placement'] } = $props()
  const shown = $derived(widgets.filter((w) => w.placement === placement))
</script>

{#if shown.length}
  <div class="widgets {placement === 'aboveEditor' ? 'above' : 'below'}">
    {#each shown as w (w.key)}
      <pre class="widget mono selectable" data-key={w.key}>{#each w.lines as line, i (i)}{#each ansiSpans(line) as s, j (j)}<span
              class:bold={s.bold}
              class:dim={s.dim}
              class={s.color ? `c-${s.color}` : undefined}>{s.text}</span
            >{/each}{#if i < w.lines.length - 1}{'\n'}{/if}{/each}</pre>
    {/each}
  </div>
{/if}

<style>
  .widgets {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .widgets.above {
    margin-bottom: 6px;
  }
  .widgets.below {
    margin-top: 6px;
  }
  /* Many lines scroll inside: the composer stays on screen, even at 720x480. */
  .widget {
    margin: 0;
    max-height: min(9em, 20vh);
    overflow: auto;
    padding: 4px 10px;
    border-left: 2px solid var(--border);
    font-size: var(--fs-xs);
    line-height: 1.45;
    color: var(--text-dim);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .bold {
    font-weight: 600;
  }
  .dim {
    opacity: 0.7;
  }
  .c-red {
    color: var(--err);
  }
  .c-green {
    color: var(--ok);
  }
  .c-yellow {
    color: var(--warn);
  }
  .c-blue,
  .c-cyan {
    color: var(--accent-2);
  }
  .c-magenta {
    color: var(--accent);
  }
  .c-white {
    color: var(--text);
  }
  .c-black {
    color: var(--text-faint);
  }
</style>

<script lang="ts">
  // A text file as written, with line numbers: long lines wrap, and one line may
  // be marked, which it opens at. Off screen its chunks skip layout and are plain
  // text, without numbers, so 5 MB open at once and select whole.
  import { tick, untrack } from 'svelte'
  import type { SplitText } from '../lib/textChunks'
  import { LazyList } from '../lib/lazy.svelte'

  let {
    source,
    line,
    root,
  }: {
    source: SplitText
    /** the line to open at; one past the end marks none */
    line?: number
    /** the scrolling element around it */
    root: HTMLElement | undefined
  } = $props()

  // What was numbered stays so: going back to plain text would lose a selection that ends in it.
  const lazy = new LazyList(1500, 1e7)
  $effect(() => {
    if (!root) return
    lazy.setRoot(root)
    return () => lazy.disconnect()
  })

  const digits = $derived(String(source.lines).length)
  /** the chunk it opens at, numbered from the start */
  const opensAt = $derived(line && line <= source.lines ? source.chunks.findIndex((c) => line! < c.first + c.rows.length) : 0)
  /** a guess of how many lines on screen a chunk takes: about 100 characters fit in one */
  const height = (rows: string[]) => rows.reduce((n, r) => n + Math.ceil(r.length / 100), 0)

  /** Once the dialog is open. Again a frame later: chunks above, laid out as they come near, are not as tall as guessed. */
  function reveal(el: HTMLElement) {
    const show = () => el.isConnected && el.scrollIntoView({ block: 'center' })
    void tick().then(() => {
      show()
      requestAnimationFrame(show)
    })
  }

  // The text copied is the file's: the ends of the elements are not all ends of lines.
  function copy(e: ClipboardEvent) {
    const sel = getSelection()
    if (!sel?.rangeCount || sel.isCollapsed || !e.clipboardData) return
    e.clipboardData.setData('text/plain', sel.getRangeAt(0).cloneContents().textContent ?? '')
    e.preventDefault()
  }
</script>

<div class="source mono" style:--digits={digits} oncopy={copy}>
  {#each source.chunks as c, i (i)}
    <div class={['chunk', { near: i === opensAt }]} style:--rows={height(c.rows)} {@attach (el) => untrack(() => lazy.observe(el, String(i)))}>
      {#if i === opensAt || lazy.shown.has(String(i))}
        {#each c.rows as row, r (r)}
          {const n = $derived(c.first + r)}
          <div class={['row', { marked: n === line }]} data-n={c.goesOn ? undefined : n} {@attach n === line && !c.goesOn ? reveal : undefined}>{row}</div>
        {/each}
      {:else}{c.rows.join('')}{/if}
    </div>
  {/each}
</div>

<style>
  .source {
    --gutter: calc(var(--digits) * 1ch + 28px);
    padding: 8px 0;
    font-size: var(--fs-code);
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    tab-size: 4;
  }
  .chunk {
    padding: 0 14px 0 var(--gutter);
    content-visibility: auto;
    contain-intrinsic-size: auto calc(var(--rows) * 1.55em);
  }
  .chunk.near {
    content-visibility: visible;
  }
  .row {
    position: relative;
  }
  /* Not a counter: one starts over in each chunk that can skip its layout. */
  .row[data-n]::before {
    content: attr(data-n);
    position: absolute;
    left: calc(-1 * var(--gutter));
    width: calc(var(--gutter) - 14px);
    text-align: right;
    color: var(--text-faint);
  }
  .row.marked {
    margin: 0 -14px 0 calc(-1 * var(--gutter));
    padding: 0 14px 0 var(--gutter);
    background: var(--accent-soft);
  }
  .row.marked[data-n]::before {
    left: 0;
    color: var(--text);
  }
</style>

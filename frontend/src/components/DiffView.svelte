<script lang="ts">
  // Numbered lines of a file, as a diff (+/-) or as read: what an edit changes
  // or a read returned, in the tool cards and in the approval dialog.
  // html: the lines of a read; one without a number is omp's, as where it kept what it cut.
  // With onLine, a line number opens the file there (in the new file).
  import { highlightDiff, newLineAt, type DiffLine } from '../lib/tools'
  import { t } from '../lib/i18n.svelte'
  import FileRefText from './FileRefText.svelte'

  let {
    lines,
    lang,
    html,
    header,
    onLine,
  }: { lines: DiffLine[]; lang?: string; html?: string[]; header?: string; onLine?: (line: number, e: MouseEvent) => void } = $props()
  const shown = $derived(html ?? highlightDiff(lines, lang))
</script>

<div class="diff mono">
  {#if header}<div class="dl faint"><span class="ln"></span><span class="sg"></span><span class="tx">{header}</span></div>{/if}
  {#each lines as l, i (i)}
    <div class={['dl', { a: l.kind === '+', d: l.kind === '-' }]}>
      {#if onLine && l.num && newLineAt(lines, i)}
        <button class="ln open" title={t('editor.openLine')} onclick={(e) => onLine(newLineAt(lines, i)!, e)}>{l.num}</button>
      {:else}
        <span class="ln">{l.num}</span>
      {/if}<span class="sg">{l.kind === ' ' ? '' : l.kind}</span><span class="tx hljs">{#if html && !l.num && l.text.includes('local://')}<FileRefText text={l.text} files={false} />{:else}{@html shown[i]}{/if}</span>
    </div>
  {/each}
</div>

<style>
  .diff {
    padding: 6px 0;
    font-size: var(--fs-sm);
    line-height: 1.55;
  }
  .dl {
    display: flex;
    white-space: pre;
  }
  .dl.a {
    background: var(--add);
  }
  .dl.d {
    background: var(--del);
  }
  .ln {
    width: 44px;
    text-align: right;
    padding-right: 8px;
    color: var(--text-faint);
    flex: none;
  }
  .ln.open {
    font: inherit;
    cursor: pointer;
  }
  .ln.open:hover {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  .sg {
    width: 14px;
    flex: none;
    color: var(--text-faint);
  }
  .dl.a .sg {
    color: var(--ok);
  }
  .dl.d .sg {
    color: var(--err);
  }
  .tx {
    white-space: pre-wrap;
    word-break: break-word;
    padding-right: 10px;
  }
</style>

<script lang="ts">
  import { onMount } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { has, t } from '../lib/i18n.svelte'
  import { tokens } from '../lib/format'
  import { commandLine, modesOf, type ContextMode } from '../lib/context'
  import { markKind } from '../lib/transcript'
  import { layer } from '../lib/layers'
  import { focusOnMount } from '../lib/focus'
  import Caret from './Caret.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  const ctx = $derived(tab.state?.contextUsage)
  const report = $derived(tab.context.report)
  const parts = $derived(report && 'parts' in report ? report : null)
  // One color per category, in omp's order; the buffer is hatched and free room left empty.
  const COLORS = ['var(--accent)', 'var(--accent-2)', '#8fa8ff', 'var(--warn)', '#c792ea', 'var(--ok)', 'var(--err)']
  const colors = $derived.by(() => {
    let n = 0
    return parts?.parts.map((p) => (p.kind === 'used' ? COLORS[n++ % COLORS.length] : undefined)) ?? []
  })

  // omp gives the breakdown only as /context's text, read each time the menu opens.
  onMount(() => void tab.context.load())
  // The modes come from omp (get_available_commands), not from a list here.
  const compactModes = $derived(modesOf(tab.commands, 'compact'))
  const shakeModes = $derived(modesOf(tab.commands, 'shake'))
  const handoff = $derived(modesOf(tab.commands, 'handoff') !== null)
  const block = $derived(tab.context.block)

  /** the action whose modes show, after its ▾ */
  let showModes = $state<'compact' | 'shake' | null>(null)
  /** the compact mode, or the handoff, whose focus field is open */
  let focusing = $state<{ command: 'compact' | 'handoff'; mode?: string } | null>(null)
  let focus = $state('')
  let confirmClear = $state(false)

  function run(command: 'compact' | 'shake' | 'handoff', mode?: string, f?: string) {
    const kind = command === 'compact' ? markKind(mode) : command
    void tab.context.command(kind, commandLine(command, mode, f), mode)
    onClose()
  }

  function pick(m: ContextMode) {
    if (m.focus) {
      focusing = { command: 'compact', mode: m.name }
      focus = ''
    } else {
      run('compact', m.name)
    }
  }

  function clear() {
    void tab.context.clear()
    onClose()
  }

  function openUsage() {
    tab.sideRequest = 'usage'
    onClose()
  }

  /** A mode in words: ours for the shake modes pipa knows, else omp's description, else its name. */
  function effect(command: string, m: ContextMode): string {
    const key = `context.mode.${command}.${m.name}`
    return has(key) ? t(key) : m.description || m.name
  }

  function toggleModes(which: 'compact' | 'shake') {
    showModes = showModes === which ? null : which
    focusing = null
  }

  function focusKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (focusing && !block) run(focusing.command, focusing.mode, focus)
    }
  }

  // Esc closes an open focus field first, then the menu.
  let root: HTMLElement
  function close() {
    if (!focusing) return onClose()
    focusing = null
    root.focus()
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="ctxmenu" role="dialog" aria-label={t('context.title')} tabindex="-1" bind:this={root} {@attach layer(close)} {@attach focusOnMount}>
  <div class="head">
    <span class="title">{t('context.title')}</span>
    {#if parts}
      <span class="faint">{t('context.breakdown', { pct: parts.percent, total: tokens(parts.window) })}</span>
    {:else if !report && ctx}
      <span class="faint">{t('context.usage', { used: tokens(ctx.tokens), total: tokens(ctx.contextWindow), pct: Math.round(ctx.percent ?? 0) })}</span>
    {/if}
  </div>
  {#if parts}
    <div class="usage">
      <div class="stack" role="img" aria-label={t('context.breakdown', { pct: parts.percent, total: tokens(parts.window) })}>
        {#each parts.parts as p, i (i)}
          <span class="seg {p.kind}" style:width="{(p.tokens / parts.window) * 100}%" style:background={colors[i]} title="{p.label}: {tokens(p.tokens)}"></span>
        {/each}
      </div>
      <ul class="legend">
        {#each parts.parts as p, i (i)}
          <li>
            <span class="sw {p.kind}" style:background={colors[i]}></span>
            <span class="ellipsis">{p.label}</span>
            <span class="faint">{tokens(p.tokens)}</span>
          </li>
        {/each}
      </ul>
      {#each parts.notes as n, i (i)}<div class="note faint">{n}</div>{/each}
    </div>
  {:else if report && 'raw' in report}
    <pre class="raw mono">{report.raw}</pre>
  {/if}
  {#if block}<div class="block faint">{block}</div>{/if}

  <!-- One line per action, clickable whole: its known name, what it does, the command it runs. -->
  <div class="actions">
    {#if compactModes}
      <div class="action">
        <button class="act" disabled={!!block} title={block ?? undefined} onclick={() => run('compact')}>
          <span class="name">{t('context.compact')}</span>
          <span class="desc faint">{t('context.compactHint')}</span>
          <span class="cmd faint mono">/compact</span>
        </button>
        {#if compactModes.length}
          <button class="more" onclick={() => toggleModes('compact')} aria-expanded={showModes === 'compact'} aria-label={t('context.modes')} title={t('context.modes')}><Caret to={showModes === 'compact' ? 'up' : 'down'} /></button>
        {/if}
      </div>
      {#if showModes === 'compact'}
        <div class="modes">
          {#each compactModes as m (m.name)}
            <!-- The mode's name, the one /compact takes; omp's long description on one line, whole in the tooltip. -->
            <button class="mode" disabled={!!block} title={block ?? m.description} onclick={() => pick(m)}>
              <span class="name">{m.name}</span>
              {#if m.description}<span class="desc faint">{m.description}</span>{/if}
            </button>
            {#if focusing?.command === 'compact' && focusing.mode === m.name}
              <div class="focus">
                <input type="text" placeholder={t('context.focus')} bind:value={focus} onkeydown={focusKey} {@attach focusOnMount} />
                <button class="btn" disabled={!!block} onclick={() => run('compact', m.name, focus)}>{t('context.run')}</button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    {/if}

    {#if shakeModes}
      <div class="action">
        <button class="act" disabled={!!block} title={block ?? undefined} onclick={() => run('shake')}>
          <span class="name">{t('context.shake')}</span>
          <span class="desc faint">{t('context.shakeHint')}</span>
          <span class="cmd faint mono">/shake</span>
        </button>
        {#if shakeModes.length}
          <button class="more" onclick={() => toggleModes('shake')} aria-expanded={showModes === 'shake'} aria-label={t('context.modes')} title={t('context.modes')}><Caret to={showModes === 'shake' ? 'up' : 'down'} /></button>
        {/if}
      </div>
      {#if showModes === 'shake'}
        <div class="modes">
          {#each shakeModes as m (m.name)}
            <button class="mode" disabled={!!block} title={block ?? m.description} onclick={() => run('shake', m.name)}>{effect('shake', m)}</button>
          {/each}
        </div>
      {/if}
    {/if}

    {#if handoff}
      <div class="action">
        <button class="act" disabled={!!block} title={block ?? undefined} onclick={() => ((focusing = { command: 'handoff' }), (focus = ''), (showModes = null))}>
          <span class="name">{t('context.handoff')}</span>
          <span class="desc faint">{t('context.handoffHint')}</span>
          <span class="cmd faint mono">/handoff</span>
        </button>
      </div>
      {#if focusing?.command === 'handoff'}
        <div class="focus">
          <input type="text" placeholder={t('context.focus')} bind:value={focus} onkeydown={focusKey} {@attach focusOnMount} />
          <button class="btn" disabled={!!block} onclick={() => run('handoff', undefined, focus)}>{t('context.run')}</button>
        </div>
      {/if}
    {/if}

    {#if confirmClear}
      <div class="confirm">
        <div>{t('context.clearConfirm')}</div>
        <div class="row end">
          <button class="btn" onclick={() => (confirmClear = false)}>{t('context.cancel')}</button>
          <button class="btn danger" disabled={!!block} title={block ?? undefined} onclick={clear}>{t('context.clearNow')}</button>
        </div>
      </div>
    {:else}
      <div class="action">
        <button class="act" disabled={!!block} title={block ?? undefined} onclick={() => (confirmClear = true)}>
          <span class="name">{t('context.clear')}…</span>
          <span class="desc faint">{t('context.clearHint')}</span>
        </button>
      </div>
    {/if}
  </div>

  {#if tab.usage.available()}
    <!-- The account's usage is not the context's: last, apart. -->
    <div class="actions apart">
      <div class="action">
        <button class="act" title={t('usage.openHint')} onclick={openUsage}>
          <span class="name">{t('usage.open')}…</span>
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
  }
  .ctxmenu:focus {
    outline: none;
  }
  .ctxmenu {
    position: absolute;
    bottom: calc(100% + 6px);
    right: 0;
    width: 360px;
    max-width: calc(100vw - 24px);
    max-height: 70vh;
    /* The scrollbar's room always kept (its track is clear): WebKit leaves the content
       narrowed after a list of modes opens and closes, when the bar comes and goes. */
    overflow: hidden scroll;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    z-index: 41;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
    font-size: var(--fs-sm);
    cursor: default;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px 8px;
  }
  .title {
    font-weight: 600;
  }
  .head .faint {
    font-size: var(--fs-xs);
  }
  .block {
    padding: 0 12px 8px;
    font-size: var(--fs-xs);
  }
  .usage {
    padding: 0 12px 10px;
  }
  .stack {
    display: flex;
    height: 10px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .seg {
    min-width: 2px;
  }
  .seg + .seg {
    border-left: 1px solid var(--bg-elev2);
  }
  .seg.buffer,
  .sw.buffer {
    background: repeating-linear-gradient(135deg, var(--text-faint) 0 2px, transparent 2px 5px);
  }
  .seg.free {
    background: transparent;
  }
  .legend {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3px 14px;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-xs);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .legend .faint {
    margin-left: auto;
  }
  .sw {
    flex: none;
    width: 9px;
    height: 9px;
    border-radius: 2px;
  }
  .sw.free {
    border: 1px solid var(--text-faint);
  }
  .note {
    margin-top: 6px;
    font-size: var(--fs-xs);
  }
  .raw {
    margin: 0 12px 10px;
    padding: 8px;
    max-height: 200px;
    overflow: auto;
    font-size: var(--fs-xs);
    white-space: pre;
    background: var(--bg);
    border-radius: var(--radius);
  }
  .actions {
    padding: 4px;
    border-top: 1px solid var(--border);
  }
  .action {
    display: flex;
    align-items: stretch;
    gap: 2px;
  }
  .act {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: baseline;
    column-gap: 8px;
    padding: 6px 8px;
    text-align: left;
    border-radius: var(--radius);
  }
  .act:hover:not(:disabled),
  .more:hover,
  .mode:hover:not(:disabled) {
    background: var(--hover-bg);
  }
  .act:disabled,
  .mode:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .name {
    color: var(--text);
  }
  /* Under the name and the command, the whole width: one line where it fits. */
  .desc {
    grid-column: 1 / -1;
    font-size: var(--fs-xs);
  }
  /* omp's descriptions of its modes run long: one line, whole in the tooltip. */
  .mode .desc {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The command omp runs, for those who know it by that name: beside the name. */
  .cmd {
    grid-column: 2;
    grid-row: 1;
    font-size: var(--fs-xs);
  }
  .more {
    flex: none;
    width: 26px;
    border-radius: var(--radius);
    color: var(--text-dim);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row.end {
    justify-content: flex-end;
    margin-top: 8px;
  }
  .btn {
    height: 26px;
    padding: 0 10px;
    font-size: var(--fs-sm);
  }
  .btn:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
  .btn.danger:not(:disabled) {
    color: var(--err);
  }
  .modes {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0 0 4px 12px;
  }
  .mode {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
    padding: 5px 8px;
    text-align: left;
    border-radius: var(--radius);
  }
  .mode .name {
    flex: none;
  }
  .focus {
    display: flex;
    gap: 6px;
    margin: 2px 0 6px 12px;
  }
  .focus input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    color: var(--text);
  }
  .confirm {
    padding: 6px 8px;
    line-height: 1.5;
  }
</style>

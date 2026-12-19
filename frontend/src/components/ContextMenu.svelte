<script lang="ts">
  import { onMount } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { tokens } from '../lib/format'
  import { commandLine, modesOf, type ContextMode } from '../lib/context'
  import { markKind } from '../lib/transcript'
  import { layer } from '../lib/layers'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  const ctx = $derived(tab.state?.contextUsage)
  const report = $derived(tab.contextReport)
  const parts = $derived(report && 'parts' in report ? report : null)
  // One color per category, in omp's order; the buffer is hatched and free room left empty.
  const COLORS = ['var(--accent)', 'var(--accent-2)', '#8fa8ff', 'var(--warn)', '#c792ea', 'var(--ok)', 'var(--err)']
  const colors = $derived.by(() => {
    let n = 0
    return parts?.parts.map((p) => (p.kind === 'used' ? COLORS[n++ % COLORS.length] : undefined)) ?? []
  })

  // omp gives the breakdown only as /context's text, read each time the menu opens.
  onMount(() => void tab.loadContextReport())
  // The modes come from omp (get_available_commands), not from a list here.
  const compactModes = $derived(modesOf(tab.commands, 'compact'))
  const shakeModes = $derived(modesOf(tab.commands, 'shake'))
  const handoff = $derived(modesOf(tab.commands, 'handoff') !== null)
  const block = $derived(tab.contextBlock)

  let showModes = $state(false)
  /** the compact mode, or the handoff, whose focus field is open */
  let focusing = $state<{ command: 'compact' | 'handoff'; mode?: string } | null>(null)
  let focus = $state('')
  let confirmClear = $state(false)

  function run(command: 'compact' | 'shake' | 'handoff', mode?: string, f?: string) {
    const kind = command === 'compact' ? markKind(mode) : command
    void tab.contextCommand(kind, commandLine(command, mode, f), mode)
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
    void tab.clearContext()
    onClose()
  }

  function openUsage() {
    tab.sideRequest = 'usage'
    onClose()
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

  function autofocus(el: HTMLElement) {
    el.focus()
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}></div>
<div class="ctxmenu" role="dialog" aria-label={t('context.title')} tabindex="-1" bind:this={root} use:layer={{ close }} use:autofocus>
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

  {#if tab.hasUsage()}
    <div class="section">
      <div class="row">
        <button class="btn" onclick={openUsage}>{t('usage.open')}…</button>
      </div>
      <div class="hint faint">{t('usage.openHint')}</div>
    </div>
  {/if}

  {#if compactModes}
    <div class="section">
      <div class="row">
        <button class="btn primary" disabled={!!block} title={block ?? t('context.compactHint')} onclick={() => run('compact')}>{t('context.compact')}</button>
        {#if compactModes.length}
          <button class="link faint" onclick={() => (showModes = !showModes)} aria-expanded={showModes}>{t('context.modes')} {showModes ? '▴' : '▾'}</button>
        {/if}
      </div>
      <div class="hint faint">{t('context.compactHint')}</div>
      {#if showModes}
        <div class="modes">
          {#each compactModes as m (m.name)}
            <button class="mode" disabled={!!block} title={block ?? m.description} onclick={() => pick(m)}>
              <span class="mono">{m.name}</span>
              {#if m.description}<span class="faint">{m.description}</span>{/if}
            </button>
            {#if focusing?.command === 'compact' && focusing.mode === m.name}
              <div class="focus">
                <input type="text" placeholder={t('context.focus')} bind:value={focus} onkeydown={focusKey} use:autofocus />
                <button class="btn" disabled={!!block} onclick={() => run('compact', m.name, focus)}>{t('context.run')}</button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if shakeModes}
    <div class="section">
      <div class="row">
        <span class="name">{t('context.shake')}</span>
        {#each shakeModes.length ? shakeModes : [{ name: '', description: undefined }] as m (m.name)}
          <button class="btn" disabled={!!block} title={block ?? m.description} onclick={() => run('shake', m.name || undefined)}>{m.name || t('context.run')}</button>
        {/each}
      </div>
      <div class="hint faint">{t('context.shakeHint')}</div>
    </div>
  {/if}

  {#if handoff}
    <div class="section">
      <div class="row">
        <span class="name">{t('context.handoff')}</span>
        {#if focusing?.command === 'handoff'}
          <div class="focus grow">
            <input type="text" placeholder={t('context.focus')} bind:value={focus} onkeydown={focusKey} use:autofocus />
            <button class="btn" disabled={!!block} onclick={() => run('handoff', undefined, focus)}>{t('context.run')}</button>
          </div>
        {:else}
          <button class="btn" disabled={!!block} title={block ?? t('context.handoffHint')} onclick={() => ((focusing = { command: 'handoff' }), (focus = ''))}>{t('context.handoff')}…</button>
        {/if}
      </div>
      <div class="hint faint">{t('context.handoffHint')}</div>
    </div>
  {/if}

  <div class="section">
    {#if confirmClear}
      <div class="confirm">{t('context.clearConfirm')}</div>
      <div class="row end">
        <button class="btn" onclick={() => (confirmClear = false)}>{t('context.cancel')}</button>
        <button class="btn danger" disabled={!!block} title={block ?? undefined} onclick={clear}>{t('context.clear')}</button>
      </div>
    {:else}
      <div class="row">
        <button class="btn" disabled={!!block} title={block ?? t('context.clearHint')} onclick={() => (confirmClear = true)}>{t('context.clear')}…</button>
      </div>
      <div class="hint faint">{t('context.clearHint')}</div>
    {/if}
  </div>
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
    overflow: auto;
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
  .section {
    padding: 10px 12px;
    border-top: 1px solid var(--border);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .row.end {
    justify-content: flex-end;
    margin-top: 8px;
  }
  .name {
    min-width: 64px;
    color: var(--text);
  }
  .hint {
    margin-top: 4px;
    font-size: var(--fs-xs);
  }
  .btn {
    height: 26px;
    padding: 0 10px;
    font-size: var(--fs-sm);
  }
  .btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .btn.danger:not(:disabled) {
    color: var(--err);
  }
  .link {
    font-size: var(--fs-xs);
    padding: 2px 4px;
  }
  .link:hover {
    color: var(--text);
  }
  .modes {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .mode {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    width: 100%;
    padding: 5px 8px;
    text-align: left;
    border-radius: var(--radius);
  }
  .mode:hover:not(:disabled) {
    background: var(--bg-hover);
  }
  .mode:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .mode .faint {
    font-size: var(--fs-xs);
  }
  .focus {
    display: flex;
    gap: 6px;
    margin: 2px 0 6px 8px;
  }
  .focus.grow {
    flex: 1;
    margin: 0;
  }
  .focus input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    color: var(--text);
  }
  .confirm {
    line-height: 1.5;
  }
</style>

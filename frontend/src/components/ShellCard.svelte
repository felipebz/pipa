<script lang="ts">
  // A shell command of the user's (! in the composer) and what it did, as one block:
  // the command and how it went on top, its output below. It looks like the composer
  // it was typed in, not like the agent's own commands.
  import { onMount } from 'svelte'
  import type { ShellRun } from '../lib/transcript'
  import { t } from '../lib/i18n.svelte'
  import { duration } from '../lib/format'
  import { highlight } from '../lib/markdown'
  import { copyFrom } from '../lib/clipboard'
  import FileRefText from './FileRefText.svelte'
  import Kite from './Kite.svelte'

  let {
    command,
    run,
    startedAt,
    long,
    folded,
    onToggle,
    onCancel,
  }: {
    command: string
    run: ShellRun
    /** when it started, for the time it has been running */
    startedAt?: number
    /** the output is long enough to fold */
    long: boolean
    folded: boolean
    onToggle: () => void
    /** cancels it while it runs; none where the conversation is only read */
    onCancel?: () => void
  } = $props()

  const output = $derived(run.output.trimEnd())

  // omp gives the output only when the command ends: until then the time shows that it goes on.
  let now = $state(Date.now())
  $effect(() => {
    if (!run.running) return
    now = Date.now()
    const timer = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(timer)
  })
  const seconds = $derived(run.running && startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0)
  /** a command that takes this long may be waiting for something it has already said */
  const SLOW_S = 3

  // Search unfolds the output a match is in, and folds it again as it goes on.
  let card = $state<HTMLElement>()
  let revealed = $state(false)
  onMount(() => {
    const on = (e: Event) => (revealed = (e as CustomEvent<boolean>).detail)
    card?.addEventListener('pipa-search', on)
    return () => card?.removeEventListener('pipa-search', on)
  })
</script>

<div class="shell" bind:this={card}>
  <div class="shell-head">
    <span class="sigil mono" aria-hidden="true">!</span>
    <code class="cmd mono hljs selectable">{@html highlight(command, 'bash')}</code>
    <span class="facts mono">
      {#if run.excluded}<span>{t('shell.excluded')}</span>{/if}
      {#if run.running}
        <span class="live" title={t('shell.live')}><Kite size={9} flying />{seconds < 60 ? `${seconds}s` : duration(seconds * 1000)}</span>
        {#if onCancel}<button class="act" onclick={onCancel}>{t('shell.cancel')}</button>{/if}
      {:else}
        {#if run.cancelled}
          <span class="warn">{t(run.timedOut ? 'shell.timedOut' : 'shell.cancelled')}</span>
        {:else if run.exitCode}
          <span class="bad">✕ {t('tool.exitCode', { code: run.exitCode })}</span>
        {:else if run.exitCode === 0}
          <span class="ok" title={t('shell.done')}>✓</span>
        {/if}
        {#if run.ms != null}<span class="time">{duration(run.ms)}</span>{/if}
        {#if output}<button class="act" onclick={(e) => void copyFrom(e.currentTarget, output)}>{t('message.copy')}</button>{/if}
      {/if}
    </span>
  </div>
  {#if output}
    <div class={['shell-body', { folded: folded && !revealed }]}>
      <pre class="shell-out selectable"><FileRefText text={output} urls /></pre>
      {#if run.truncated}<div class="aside">{t('shell.truncated')}</div>{/if}
      {#if long && !(folded && revealed)}<button class="link more" aria-expanded={!folded} onclick={onToggle}>{folded ? t('message.showAll') : t('message.showLess')}</button>{/if}
    </div>
  {:else if !run.running && !run.cancelled}
    <div class="shell-body aside">{t('shell.noOutput')}</div>
  {:else if run.running && seconds >= SLOW_S}
    <div class="shell-body aside">{t('shell.outputLater')}</div>
  {/if}
</div>

<style>
  .shell {
    margin: 10px 0 18px;
    background: var(--bg-code);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .shell-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
    padding: 7px 12px;
    font-size: var(--fs-sm);
  }
  /* The composer's marker, in the same place. */
  .sigil {
    flex: none;
    padding: 0 4px;
    border-radius: 3px;
    background: var(--match-bg);
    color: var(--text);
  }
  .cmd {
    flex: 1 1 12em;
    min-width: 0;
    padding: 0;
    font-size: inherit;
    line-height: 1.55;
    color: var(--text);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .facts {
    display: inline-flex;
    flex: none;
    align-items: baseline;
    gap: 10px;
    margin-left: auto;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .live {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    color: var(--text-dim);
  }
  .ok {
    color: var(--ok);
  }
  .bad {
    color: var(--err);
  }
  .warn {
    color: var(--warn);
  }
  .act {
    font: inherit;
    color: var(--text-dim);
  }
  .act:hover {
    color: var(--text);
  }
  .shell-body {
    padding: 8px 12px;
    border-top: 1px solid var(--border-soft);
  }
  .shell-out {
    margin: 0;
    font: var(--fs-sm) / 1.55 var(--mono);
    color: var(--text-dim);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .folded .shell-out {
    max-height: calc(1.55em * 16);
    overflow: hidden;
    mask-image: linear-gradient(to bottom, #000 70%, transparent);
  }
  .aside {
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .more {
    margin-top: 4px;
    font-size: var(--fs-xs);
  }
</style>

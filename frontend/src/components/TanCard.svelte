<script module lang="ts">
  // The cards the user opened: one comes back as it was left. Agents of two conversations may share a name.
  const opened = new Set<string>()
</script>

<script lang="ts">
  // A /tan: what the user asked of an agent in the background, how it is doing
  // and, once the card is open, its report. Its conversation is in the
  // Subagents panel.
  import { getContext, onMount, untrack } from 'svelte'
  import { approvalWaits, type ApprovalWaits } from '../lib/permission'
  import type { TanRun } from '../lib/tan'
  import type { Subagent } from '../lib/tab.svelte'
  import { elapsed } from '../lib/subagents.svelte'
  import { duration } from '../lib/format'
  import { lastSaid } from '../lib/transcript'
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'
  import Kite from './Kite.svelte'
  import Markdown from './Markdown.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'

  let { tan, sub, onOpenSubagent }: { tan: TanRun; sub?: Subagent; onOpenSubagent?: (id: string) => void } = $props()

  // Its agent knows better than omp's message, which has one cancelled as one that went well.
  const status = $derived(sub?.status ?? (tan.end ? (tan.end.failed ? 'failed' : 'completed') : 'aborted'))
  const how = $derived.by(() => {
    const s = runState(status)
    return s === 'running' || s === 'failed' || s === 'done' || s === 'stopped' ? s : 'ended'
  })
  const time = $derived(tan.end?.durationMs != null && how !== 'running' ? duration(tan.end.durationMs) : sub ? elapsed(sub) : '')
  // During a reply omp keeps the report until the end: what the agent said last is there already.
  const report = $derived(tan.end?.report || (how === 'done' && sub ? sub.report || lastSaid(sub.transcript) : ''))
  const nothing = $derived(how === 'running' ? 'tan.later' : how === 'failed' ? 'notify.errorPlain' : how === 'stopped' ? 'tan.cut' : 'tan.silent')

  const waits = getContext<ApprovalWaits | undefined>(approvalWaits)

  const key = untrack(() => `${tan.id}\n${tan.work}`)
  let manual = $state(opened.has(key))
  // Search opens the card a match is in, and closes it again as it goes on.
  let revealed = $state(false)
  const open = $derived(manual || revealed)
  /** the header has room for a short one */
  const long = $derived(tan.work.length > 80 || tan.work.includes('\n'))
  function toggle() {
    manual = !open
    revealed = false
    if (manual) opened.add(key)
    else opened.delete(key)
  }
  let card = $state<HTMLElement>()
  onMount(() => {
    const on = (e: Event) => e.target === card && (revealed = (e as CustomEvent<boolean>).detail)
    card?.addEventListener('pipa-search', on)
    return () => card?.removeEventListener('pipa-search', on)
  })
</script>

<div class={['tool tan', { error: how === 'failed' }]} bind:this={card}>
  <div class="head" role="button" tabindex="0" aria-expanded={open} onclick={toggle} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), toggle())}>
    <span class="st">
      {#if how === 'running'}<Kite size={10} flying={!waits?.paused()} />
      {:else if how === 'failed'}<span class="err">✕</span>
      {:else if how === 'done'}<span class="done"><Icon name="branch" size={14} /></span>
      {:else}<StatusDot state={how === 'stopped' ? 'stopped' : 'idle'} named />{/if}
    </span>
    <span class="name">{t('tan.name')}</span>{' '}
    <span class="sum"><span class="vis ellipsis" title={tan.work}>{tan.work}</span>{#if !revealed}<span class="full" hidden>{tan.work}</span>{/if}</span>
    {#if sub && onOpenSubagent}
      <button
        class="who mono ellipsis"
        title={t('subagents.open', { id: tan.id })}
        onclick={(e) => {
          e.stopPropagation()
          onOpenSubagent(tan.id)
        }}>{tan.id}</button
      >
    {/if}
    <span class="count">{t(`tan.${how}`)}</span>
    <span class="time">{time}</span>
    <span class={['chev', { open }]}>›</span>
  </div>
  {#if open}
    <div class="body selectable">
      {#if long || revealed}<div class={['work', { searchable: revealed }]}>{tan.work}</div>{/if}
      {#if sub?.error}<div class="said fail">{sub.error}</div>{/if}
      {#if report}<div class="said"><Markdown text={report} /></div>{:else if !sub?.error}<div class="said none">{t(nothing)}</div>{/if}
    </div>
  {/if}
</div>

<style>
  /* The header and the panel of a tool's card (ToolCard). */
  .tan {
    margin: 4px 0 4px -6px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: calc(30px * var(--ui-scale));
    padding: 0 6px;
    border-radius: var(--radius);
    font: var(--fs-sm) var(--mono);
    cursor: pointer;
  }
  .head:hover {
    background: var(--bg-elev);
  }
  .head:focus-visible {
    outline-offset: -1.5px;
  }
  .st {
    flex: none;
    width: 14px;
    display: flex;
    justify-content: center;
  }
  .done {
    display: flex;
    color: var(--text-faint);
  }
  .err {
    font-size: var(--fs-xs);
    color: var(--err);
  }
  .name {
    flex: none;
    font: 500 var(--fs-md) var(--font);
  }
  .error .name {
    color: var(--err);
  }
  .sum {
    flex: 1;
    display: flex;
    min-width: 0;
    color: var(--text-dim);
    font-family: var(--font);
  }
  /* A long name gives way, down to a few letters. */
  .who {
    flex: 0 1 auto;
    min-width: 6ch;
    max-width: 35%;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .who:hover {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  .count,
  .time {
    flex: none;
    font: var(--fs-xs) var(--mono);
    color: var(--text-faint);
  }
  .error .count {
    color: var(--err);
  }
  .chev {
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .body {
    margin: 2px 0 8px 6px;
    max-height: 420px;
    overflow: auto;
    background: var(--bg-code);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    font-size: var(--fs-md);
    line-height: 1.55;
  }
  .work {
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-soft);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--text-dim);
    font-size: var(--fs-sm);
  }
  .said {
    padding: 8px 12px;
    overflow-wrap: anywhere;
  }
  .said :global(.md > :first-child) {
    margin-top: 0;
  }
  .said :global(.md > :last-child) {
    margin-bottom: 0;
  }
  .none {
    color: var(--text-faint);
    font-size: var(--fs-sm);
  }
  .fail {
    color: var(--err);
    font-size: var(--fs-sm);
    white-space: pre-wrap;
  }
</style>

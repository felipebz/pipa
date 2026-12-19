<script lang="ts">
  import type { Subagent, TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { call, errorText } from '../lib/bridge'
  import { duration, money, tokens } from '../lib/format'
  import MessageList from './MessageList.svelte'
  import SearchBar from './SearchBar.svelte'
  import { LazyList } from '../lib/lazy.svelte'
  import { Pin, follow } from '../lib/pin.svelte'
  import { addNote } from '../lib/transcript'
  import { setContext } from 'svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { conversationFiles } from '../lib/open'
  import { approvalWaits, taskItems, type ApprovalWaits } from '../lib/permission'
  import { subagentRun } from '../lib/subagents'
  import Markdown from './Markdown.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'
  import { thinkingProfile } from '../lib/thinking.svelte'

  let {
    tab,
    selected = $bindable(null),
    onClose,
  }: { tab: TabState; selected: string | null; onClose: () => void } = $props()
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => tab.cwd, (m) => tab.toast('error', m)))
  setContext<ApprovalWaits>(approvalWaits, { has: (id) => tab.awaitingApproval.has(id), asking: () => tab.ui.some((r) => !r.approval), reach: () => tab.reachRequest() })
  setContext<() => string>(thinkingProfile, () => tab.profile)

  const list = $derived(tab.subagents.list)
  const current = $derived<Subagent | undefined>(selected ? tab.subagents.byId[selected] : undefined)
  let steer = $state('')
  let busy = $state(false)
  let error = $state('')
  let scroller = $state<HTMLDivElement>()

  function running(s: Subagent) {
    return s.status === 'started' || s.status === 'running'
  }

  function elapsed(s: Subagent) {
    if (s.progress?.durationMs != null) return duration(s.progress.durationMs)
    if (s.fromHistory) return ''
    return duration((s.endedAt ?? Date.now()) - s.startedAt)
  }

  function statusLabel(s: Subagent) {
    switch (s.status) {
      case 'started':
      case 'running':
        return t('subagents.running')
      case 'completed':
        return t('subagents.completed')
      case 'failed':
        return t('subagents.failed')
      case 'aborted':
        return t('subagents.aborted')
    }
    return s.status
  }

  function lastActivity(s: Subagent): string {
    const tools = s.progress?.recentTools
    if (Array.isArray(tools) && tools.length) {
      const t = tools[tools.length - 1]
      return typeof t === 'string' ? t : [t.tool ?? t.name, t.args ?? t.summary ?? ''].filter(Boolean).join(' ')
    }
    const out = s.progress?.recentOutput
    if (Array.isArray(out) && out.length) return String(out[out.length - 1])
    return s.description ?? s.assignment ?? s.task ?? ''
  }

  // What the parent's task call asked for this subagent: its model, effort,
  // isolation and task text, for subagents whose progress does not say.
  const spawn = $derived.by(() => {
    if (!current?.parentToolCallId) return undefined
    const items = taskItems(tab.transcript.tools[current.parentToolCallId]?.args)
    return items.find((i) => i.name === current.id) ?? items[current.index]
  })
  const info = $derived(current ? subagentRun(current.progress, spawn, current.transcript) : null)
  // The assignment as the parent wrote it; omp's `task` wraps it in its template.
  const taskText = $derived(current ? (current.assignment ?? spawn?.text ?? current.task ?? '') : '')

  $effect(() => {
    if (selected) void tab.subagents.loadTranscript(selected)
  })

  // A transcript opens at its end and follows it, as the conversation does.
  const pin = new Pin()
  const lazy = new LazyList()
  let panel = $state<HTMLElement>()
  const shown = $derived(
    current ? current.transcript.messages.filter((m, i) => m.role !== 'toolResult' && !(m.role === 'user' && m.attribution === 'agent' && i === 0)) : [],
  )
  $effect(() => {
    void selected
    pin.pinned = true
  })

  async function sendSteer() {
    if (!current || !steer.trim()) return
    busy = true
    error = ''
    try {
      const text = steer.trim()
      await call(tab.id, 'steer_subagent', { subagentId: current.id, message: text })
      addNote(current.transcript, 'info', t('subagents.steerSent', { text }))
      steer = ''
    } catch (e) {
      error = errorText(e)
    } finally {
      busy = false
    }
  }

  async function cancel(id: string) {
    try {
      await call(tab.id, 'cancel_subagent', { subagentId: id })
    } catch (e) {
      error = errorText(e)
    }
  }
</script>

<aside class="panel" bind:this={panel}>
  <header>
    {#if current}
      <button class="btn ghost back" onclick={() => (selected = null)} title={t('subagents.all')} aria-label={t('subagents.all')}>‹</button>
      <StatusDot state={runState(current.status)} />
      <span class="ttl ellipsis">{current.id}</span>
      <span class="faint small">{statusLabel(current)}</span>
    {:else}
      <span class="ttl">{t('app.subagents')}</span>
      {#if tab.subagents.running}<span class="badge">{t('subagents.runningCount', { n: tab.subagents.running })}</span>{/if}
    {/if}
    <span class="spacer"></span>
    <button class="btn ghost" onclick={onClose} title={t('subagents.closePanel')} aria-label={t('subagents.closePanel')}>✕</button>
  </header>

  {#if current}
    <div class="detail">
      <div class="meta">
        <span class="chip mono">{current.agent || 'task'}</span>
        {#if info?.model}
          <span class="chip mono model ellipsis" class:fallback={info.fallback} title={info.fallback ? t('subagents.fallback', { asked: info.askedModel ?? '' }) : info.model}>{info.model}</span>
        {/if}
        {#if info?.thinking}<span class="faint small">{t('subagents.thinking', { level: info.thinking })}</span>{/if}
        {#if info?.isolated}<span class="faint small">{t('subagents.isolated')}</span>{/if}
        <span class="faint small">{elapsed(current)}</span>
        {#if current.progress?.cost}<span class="faint small">{money(current.progress.cost)}</span>{/if}
        {#if info?.contextTokens}
          <span class="faint small">
            {info.contextWindow ? t('subagents.contextOf', { n: tokens(info.contextTokens), max: tokens(info.contextWindow) }) : t('subagents.contextTokens', { n: tokens(info.contextTokens) })}
          </span>
        {/if}
        <span class="spacer"></span>
        {#if running(current)}<button class="btn danger" onclick={() => cancel(current.id)}>{t('subagents.cancel')}</button>{/if}
      </div>
      {#if taskText}
        <details class="assignment" open>
          <summary>{t('subagents.task')}</summary>
          <div class="task-body"><Markdown text={taskText} /></div>
        </details>
      {/if}
      <div class="tbox">
        <div class="transcript" bind:this={scroller} use:follow={pin}>
          <div>
            <MessageList messages={shown} transcript={current.transcript} {lazy} root={scroller} />
            {#if current.transcript.messages.length === 0}
              <div class="faint small pad">{running(current) ? t('subagents.waitingEvents') : t('subagents.noTranscript')}</div>
            {/if}
          </div>
        </div>
        <SearchBar messages={shown} {lazy} root={scroller} claims={(el) => !!el && !!panel?.contains(el)} onReveal={() => (pin.pinned = false)} />
      </div>
      {#if error}<div class="load-err small">{error}</div>{/if}
      {#if running(current)}
        <div class="steer">
          <input
            bind:value={steer}
            placeholder={t('subagents.steerPlaceholder')}
            onkeydown={(e) => e.key === 'Enter' && sendSteer()}
            disabled={busy}
          />
          <button class="btn" onclick={sendSteer} disabled={busy || !steer.trim()}>{t('subagents.send')}</button>
        </div>
      {/if}
    </div>
  {:else}
    <div class="list">
      {#if list.length === 0}
        <div class="empty faint">
          {t('subagents.emptyBefore')} <span class="mono">task</span>{t('subagents.emptyAfter')}
        </div>
      {/if}
      {#each list as s (s.id)}
        <button class="item" onclick={() => (selected = s.id)}>
          <div class="row1">
            <StatusDot state={runState(s.status)} />
            <span class="name ellipsis">{s.id}</span>
            <span class="faint small">{s.agent}</span>
            <span class="spacer"></span>
            <span class="faint small">{elapsed(s)}</span>
          </div>
          <div class="row2 dim ellipsis">{lastActivity(s)}</div>
        </button>
      {/each}
    </div>
  {/if}
</aside>

<style>
  .panel {
    width: clamp(280px, 23vw, 340px);
    flex: none;
    border-left: 1px solid var(--border-soft);
    background: var(--bg-elev);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 8px 0 14px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
  }
  .back {
    padding: 0 8px;
    font-size: calc(18px * var(--ui-scale));
  }
  .ttl {
    font-weight: 600;
  }
  .badge {
    font-size: var(--fs-xs);
    color: var(--running);
    background: color-mix(in srgb, var(--running) 14%, transparent);
    border-radius: var(--radius);
    padding: 0 7px;
  }
  .spacer {
    flex: 1;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .list {
    overflow-y: auto;
    padding: 6px;
  }
  .empty {
    padding: 18px 10px;
    font-size: var(--fs-sm);
  }
  .item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 8px 10px;
    border-radius: var(--radius);
  }
  .item:hover {
    background: var(--hover-bg);
  }
  .row1 {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    font-weight: 600;
  }
  .row2 {
    font-size: var(--fs-sm);
    margin: 2px 0 0 15px;
  }
  .detail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }
  .meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 8px;
    padding: 8px 12px;
    flex: none;
  }
  .assignment {
    margin: 0 12px 6px;
    font-size: var(--fs-sm);
    color: var(--text-dim);
    flex: none;
  }
  .assignment summary {
    cursor: pointer;
    color: var(--text-faint);
  }
  /* The task as the parent wrote it, rendered: a card of its own, set apart
     from the transcript below; up to a third of the panel, then it scrolls. */
  .task-body {
    max-height: 34vh;
    overflow: auto;
    margin-top: 4px;
    padding: 6px 12px 8px;
    color: var(--text);
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-left: 2px solid var(--accent-2);
    border-radius: var(--radius);
  }
  .assignment[open] {
    margin-bottom: 10px;
  }
  .model {
    min-width: 0;
    max-width: 220px;
  }
  .model.fallback {
    color: var(--warn);
  }
  .tbox {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    position: relative;
  }
  .transcript {
    flex: 1;
    overflow-y: auto;
    /* search marks its matches in a layer positioned in it */
    position: relative;
    padding: 0 12px;
    font-size: var(--fs-sm);
    line-height: 1.6;
    border-top: 1px solid var(--border-soft);
  }
  .pad {
    padding: 12px 0;
  }
  .steer {
    display: flex;
    gap: 6px;
    padding: 8px;
    border-top: 1px solid var(--border-soft);
    flex: none;
  }
  .steer input {
    flex: 1;
    min-width: 0;
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    padding: 0 8px;
    outline: none;
    user-select: text;
  }
  .load-err {
    color: var(--err);
    padding: 4px 12px;
  }
</style>

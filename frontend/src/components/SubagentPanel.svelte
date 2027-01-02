<script lang="ts">
  import type { Subagent, TabState } from '../lib/tab.svelte'
  import type { Msg } from '../lib/transcript'
  import { firstWorkpool, readWorkpool } from '../lib/workpool'
  import { TAN } from '../lib/tan'
  import { t } from '../lib/i18n.svelte'
  import { contentText, money, tokens } from '../lib/format'
  import MessageList from './MessageList.svelte'
  import SearchBar from './SearchBar.svelte'
  import { LazyList } from '../lib/lazy.svelte'
  import { Pin, follow } from '../lib/pin.svelte'
  import { setContext } from 'svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { conversationFiles } from '../lib/open'
  import { approvalWaits, taskItems, type ApprovalWaits } from '../lib/permission'
  import { activity, subagentRun } from '../lib/subagents'
  import { elapsed, isRunning, statusLabel } from '../lib/subagents.svelte'
  import Markdown from './Markdown.svelte'
  import WorkpoolBatch from './WorkpoolBatch.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'
  import { thinkingProfile, type ThinkingProfile } from '../lib/thinking.svelte'

  let {
    tab,
    selected = $bindable(null),
    onClose,
  }: { tab: TabState; selected: string | null; onClose: () => void } = $props()
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => tab, () => tab.cwd, () => tab.dirs.extra, (m) => tab.toast('error', m)))
  setContext<ApprovalWaits>(approvalWaits, { has: (id) => tab.awaitingApproval.has(id), asking: () => tab.ui.some((r) => !r.approval), reach: () => tab.reachRequest(), paused: () => tab.phase === 'paused' })
  setContext<ThinkingProfile>(thinkingProfile, () => (tab.host ? null : tab.profile))

  const fromOmp = (m: Msg | undefined) => m?.role === 'user' && m.attribution === 'agent'

  const list = $derived(tab.subagents.list)
  const dot = (s: Subagent) => (tab.phase === 'paused' && isRunning(s) ? 'paused' : runState(s.status))
  const current = $derived<Subagent | undefined>(selected ? tab.subagents.byId[selected] : undefined)
  const running = $derived(!!current && isRunning(current))
  // The instruction being written is this subagent's, in this tab: another one has its own.
  const steer = $derived(current ? tab.subagents.steers[current.id] : undefined)
  let scroller = $state<HTMLDivElement>()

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
  const messages = $derived(current ? current.transcript.messages.filter((m) => m.role !== 'toolResult') : [])
  // omp's own message that starts the transcript has the task again; that of a /tan is the user's.
  const opening = $derived(fromOmp(messages[0]) || (current?.agent === TAN && messages[0]?.role === 'user' && contentText(messages[0].content).trim() === taskText.trim()) ? messages[0] : undefined)
  const openingWork = $derived(opening ? firstWorkpool(contentText(opening.content)) : null)
  // The first batch of a workpool: the later ones are messages of the transcript, and the last
  // of them is all that omp says of the task when nothing came of the first.
  const work = $derived.by(() => {
    const told = readWorkpool(taskText)
    const later = told && messages.some((m, i) => i > 0 && fromOmp(m) && readWorkpool(contentText(m.content))?.batch === told.batch)
    return later ? openingWork : told
  })

  $effect(() => {
    if (selected) void tab.subagents.loadTranscript(selected)
  })

  // A transcript opens at its end and follows it, as the conversation does.
  const pin = new Pin()
  const lazy = new LazyList()
  let panel = $state<HTMLElement>()
  const shown = $derived(opening && !(work && openingWork && work.batch !== openingWork.batch) ? messages.slice(1) : messages)
  $effect(() => {
    void selected
    pin.pinned = true
  })
</script>

<aside class="panel" tabindex="-1" bind:this={panel}>
  <header>
    {#if current}
      <button class="btn ghost back" onclick={() => (selected = null)} title={t('subagents.all')} aria-label={t('subagents.all')}>‹</button>
      <StatusDot state={dot(current)} label={current.status ? undefined : t('subagents.noStatus')} />
      <span class="ttl ellipsis">{current.id}</span>
      <span class="faint small">{statusLabel(current.status)}</span>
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
        {#if current.agent}<span class="chip mono">{current.agent}</span>{/if}
        {#if info?.model}
          <span class={['chip mono model ellipsis', { fallback: info.fallback }]} title={info.fallback ? t('subagents.fallback', { asked: info.askedModel ?? '' }) : info.model}>{info.model}</span>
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
        {#if running}<button class="btn danger" onclick={() => void tab.subagents.cancel([current.id])}>{t('subagents.cancel')}</button>{/if}
      </div>
      {#if taskText}
        <details class="assignment" open>
          <summary>{t('subagents.task')}</summary>
          <div class="task-body">{#if work}<WorkpoolBatch {work} agent={current.id} />{:else}<Markdown text={taskText} />{/if}</div>
        </details>
      {/if}
      <div class="tbox">
        <div class="transcript" bind:this={scroller} {@attach follow(pin)}>
          <div>
            <MessageList messages={shown} transcript={current.transcript} {lazy} root={scroller} agent={current.id} />
            {#if current.transcript.messages.length === 0}
              <div class="faint small pad">{isRunning(current) && !tab.host ? t('subagents.waitingEvents') : t('subagents.noTranscript')}</div>
            {/if}
            {#if tab.host && running}<div class="faint small pad" role="status">{t('subagents.onHost')}</div>{/if}
          </div>
        </div>
        <SearchBar messages={shown} tools={current.transcript.tools} {lazy} root={scroller} claims={(el) => !!el && !!panel?.contains(el)} onReveal={() => (pin.pinned = false)} />
      </div>
      {#if steer?.error}<div class="load-err small" role="alert">{steer.error}</div>{/if}
      <!-- One that ended with an instruction still typed keeps it on show: it was not sent. -->
      {#if running || steer?.text}
        <div class="steer">
          {#if !running}<div class="unsent small" role="status">{t('subagents.steerUnsent', { id: current.id })}</div>{/if}
          <label class="to faint small ellipsis" for="subagent-steer">{t('subagents.steerTo', { id: current.id })}</label>
          <div class="field">
            <input
              id="subagent-steer"
              value={steer?.text ?? ''}
              oninput={(e) => tab.subagents.typeSteer(current.id, e.currentTarget.value)}
              placeholder={t('subagents.steerPlaceholder')}
              onkeydown={(e) => e.key === 'Enter' && !e.isComposing && void tab.subagents.sendSteer(current.id)}
              disabled={steer?.busy}
              readonly={!running}
            />
            {#if running}
              <button class="btn" onclick={() => void tab.subagents.sendSteer(current.id)} disabled={steer?.busy || !steer?.text.trim()}>{t('subagents.send')}</button>
            {:else}
              <button class="btn" onclick={() => tab.subagents.dropSteer(current.id)}>{t('subagents.steerDiscard')}</button>
            {/if}
          </div>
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
            <StatusDot state={dot(s)} label={s.status ? undefined : t('subagents.noStatus')} />
            <span class="name ellipsis">{s.id}</span>
            <span class="faint small">{s.agent}</span>
            <span class="spacer"></span>
            <span class="faint small">{elapsed(s)}</span>
          </div>
          <div class="row2 dim ellipsis">{activity(s)}</div>
        </button>
      {/each}
    </div>
  {/if}
</aside>

<style>
  .panel {
    flex: 1;
    min-width: 0;
    border-left: 1px solid var(--border-soft);
    background: var(--bg-side);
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
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px 8px;
    border-top: 1px solid var(--border-soft);
    flex: none;
  }
  .field {
    display: flex;
    gap: 6px;
  }
  .unsent {
    color: var(--warn);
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
  .steer input:focus {
    border-color: var(--focus-ring);
  }
  .load-err {
    color: var(--err);
    padding: 4px 12px;
  }
</style>

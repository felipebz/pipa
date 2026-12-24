<script lang="ts">
  // Side questions (/btw): turns about the conversation that never enter it,
  // asked beside a reply in progress. Topics on the left, the one open with
  // its questions and answers, and a field for a new topic or a follow-up.
  import { onMount, untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { t, tn } from '../lib/i18n.svelte'
  import { relTime } from '../lib/format'
  import { injectParts, latestTurn, turnsOf, type BtwTurn } from '../lib/btw'
  import Markdown from './Markdown.svelte'
  import Tail from './Tail.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'

  let { tab, onClose }: { tab: TabState; onClose: () => void } = $props()

  /** the topic open: its turns show, and the field asks a follow-up in it; the tab keeps it */
  let selected = $state<string | null>(untrack(() => tab.view.btwTopic))
  $effect(() => {
    tab.view.btwTopic = selected
  })
  const topic = $derived(tab.btw.find((r) => r.id === selected))
  const running = $derived(tab.btwRunning)
  let question = $state('')
  let inject = $state(false)
  let scroller = $state<HTMLElement>()

  // The panel reads the session's topics as it opens; the tab keeps them
  // current with omp's frames and reads them again when the session changes.
  onMount(() => void tab.loadBtw())

  // A question that starts, from here or from /btw in the composer, opens its topic.
  let followed = ''
  $effect(() => {
    const id = running?.id ?? ''
    if (id && id !== followed) selected = id
    followed = id
  })

  // The answer streams at the bottom.
  $effect(() => {
    void (topic && latestTurn(topic).answer)
    queueMicrotask(() => scroller?.scrollTo({ top: scroller.scrollHeight }))
  })

  async function ask() {
    const q = question.trim()
    if (!q || running || tab.blocked) return
    const id = await tab.askBtw(q, selected ?? undefined, inject)
    if (id) {
      question = ''
      selected = id
    }
  }

  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void ask()
    }
  }

  function statusNote(turn: BtwTurn): string {
    if (turn.status === 'cancelled') return t('btw.cancelled')
    if (turn.status === 'interrupted') return t('btw.interrupted')
    if (turn.status === 'error') return t('btw.error', { error: turn.error ?? '' })
    return ''
  }
</script>

<aside class="panel" tabindex="-1">
  <header>
    {#if topic}
      <button class="btn ghost back" onclick={() => (selected = null)} title={t('btw.topics')} aria-label={t('btw.topics')}>‹</button>
      <span class="ttl ellipsis" title={topic.question}>{topic.question}</span>
    {:else}
      <span class="ttl">{t('btw.title')}</span>
    {/if}
    <span class="spacer"></span>
    <button class="btn ghost" onclick={onClose} title={t('btw.close')} aria-label={t('btw.close')}>✕</button>
  </header>

  {#if topic}
    <div class="turns" bind:this={scroller}>
      {#each turnsOf(topic) as turn, i (i)}
        {@const parts = injectParts(turn.answer)}
        <div class="turn">
          <div class="q selectable">{turn.question}</div>
          {#if turn.answer}
            <div class="a selectable">
              {#if parts}
                {#if parts.before.trim()}<Markdown text={parts.before} />{/if}
                <div class="inject">
                  <div class="ilabel">{t('btw.injectLabel')}</div>
                  <div class="itext selectable">{parts.inject.trim()}</div>
                  {#if parts.closed && turn.status === 'complete' && parts.inject.trim()}
                    <div class="iacts">
                      <button class="btn primary" disabled={tab.blocked} onclick={() => tab.send(parts.inject.trim(), tab.working ? 'steer' : 'prompt')} title={tab.working ? t('btw.sendSteerHint') : t('btw.sendHint')}>{t('btw.send')}</button>
                      <button class="btn" onclick={() => (tab.draft.restored = parts.inject.trim())} title={t('btw.editHint')}>{t('btw.edit')}</button>
                    </div>
                  {/if}
                </div>
                {#if parts.after.trim()}<Markdown text={parts.after} />{/if}
              {:else}
                <Markdown text={turn.answer} />
              {/if}
            </div>
          {:else if turn.status === 'running'}
            <div class="typing"><Tail /></div>
          {/if}
          {#if statusNote(turn)}<div class="note faint">{statusNote(turn)}</div>{/if}
        </div>
      {/each}
    </div>
  {:else}
    <div class="list">
      {#if tab.btw.length === 0}
        <div class="empty faint">{t('btw.empty')}</div>
      {/if}
      {#each tab.btw as r (r.id)}
        {@const last = latestTurn(r)}
        <button class="item" onclick={() => (selected = r.id)}>
          <div class="row1">
            <StatusDot state={runState(last.status)} />
            <span class="name ellipsis">{r.question}</span>
            <span class="spacer"></span>
            <span class="faint small">{relTime(new Date(last.updatedAt))}</span>
          </div>
          {#if r.followUps?.length}<div class="row2 faint small">{tn('btw.followUps', r.followUps.length)}</div>{/if}
        </button>
      {/each}
    </div>
  {/if}

  <div class="ask">
    <!-- Read-only while a question runs: the field keeps the focus, and takes it as the panel opens. -->
    <textarea
      data-btw
      rows="2"
      bind:value={question}
      onkeydown={keys}
      readonly={!!running}
      disabled={tab.blocked}
      placeholder={topic ? t('btw.followUpPlaceholder') : t('btw.placeholder')}
    ></textarea>
    <div class="arow">
      <label class="opt" title={t('btw.injectHint')}><input type="checkbox" bind:checked={inject} disabled={!!running} /> {t('btw.inject')}</label>
      <span class="spacer"></span>
      {#if topic && !running}<button class="btn ghost small" onclick={() => (selected = null)}>{t('btw.newTopic')}</button>{/if}
      {#if running}
        <button class="btn danger" onclick={() => tab.cancelBtw()}>{t('btw.cancel')}</button>
      {:else}
        <button class="btn primary" disabled={!question.trim() || tab.blocked} onclick={ask}>{t('btw.ask')}</button>
      {/if}
    </div>
  </div>
</aside>

<style>
  .panel {
    width: clamp(300px, 27vw, 420px);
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
    min-width: 0;
  }
  .spacer {
    flex: 1;
  }
  .small {
    font-size: var(--fs-xs);
  }
  .list,
  .turns {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .list {
    padding: 6px;
  }
  .empty {
    padding: 18px 10px;
    font-size: var(--fs-sm);
    line-height: 1.5;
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
    min-width: 0;
  }
  .name {
    min-width: 0;
  }
  .row2 {
    margin: 2px 0 0 15px;
  }
  .turns {
    padding: 10px 14px;
  }
  .turn + .turn {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid var(--border-soft);
  }
  .q {
    padding: 6px 10px;
    border-radius: var(--radius);
    background: var(--bg-elev2);
    white-space: pre-wrap;
    font-size: var(--fs-sm);
  }
  .a {
    margin-top: 6px;
    font-size: var(--fs-sm);
  }
  .typing {
    margin-top: 8px;
  }
  .note {
    margin-top: 4px;
    font-size: var(--fs-xs);
  }
  .inject {
    margin: 8px 0;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .ilabel {
    font-size: var(--fs-xs);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
  }
  .itext {
    margin-top: 4px;
    white-space: pre-wrap;
  }
  .iacts {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }
  .ask {
    flex: none;
    padding: 8px;
    border-top: 1px solid var(--border-soft);
  }
  textarea {
    width: 100%;
    padding: 6px 8px;
    font: inherit;
    font-size: var(--fs-sm);
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    resize: vertical;
  }
  textarea:focus {
    outline: none;
    border-color: var(--focus-ring);
  }
  textarea:disabled {
    color: var(--disabled-fg);
  }
  .arow {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .opt {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--fs-xs);
    color: var(--text-dim);
  }
  .btn {
    height: 26px;
    padding: 0 10px;
  }
  .btn:disabled {
    color: var(--disabled-fg);
    cursor: default;
  }
</style>

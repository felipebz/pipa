<script lang="ts">
  import { setContext, tick, untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import type { TabState } from '../lib/tab.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { conversationFiles } from '../lib/open'
  import { approvalWaits, type ApprovalWaits } from '../lib/permission'
  import { planReviews, type PlanReviews } from '../lib/planReview.svelte'
  import { copyAddresses } from '../lib/clipboard'
  import { t, tn } from '../lib/i18n.svelte'
  import MessageList from './MessageList.svelte'
  import SearchBar from './SearchBar.svelte'
  import { LazyList } from '../lib/lazy.svelte'
  import { Pin, follow } from '../lib/pin.svelte'
  import { childAt } from '../lib/place'
  import Kite from './Kite.svelte'
  import Tail from './Tail.svelte'
  import RetryNote from './RetryNote.svelte'
  import { thinkingProfile, type ThinkingProfile } from '../lib/thinking.svelte'

  let { tab, onOpenSubagent, onFork }: { tab: TabState; onOpenSubagent: (id: string) => void; onFork: (file: string, planLost: string) => void } = $props()
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => tab, () => tab.cwd, () => tab.dirs.extra, (m) => tab.toast('error', m)))
  setContext<ApprovalWaits>(approvalWaits, { has: (id) => tab.awaitingApproval.has(id), asking: () => tab.ui.some((r) => !r.approval), reach: () => tab.reachRequest(), paused: () => tab.phase === 'paused' })
  setContext<PlanReviews>(planReviews, { call: () => tab.refusedPlan, block: () => tab.planBlock, open: () => void tab.planReview.open() })
  setContext<ThinkingProfile>(thinkingProfile, () => (tab.host ? null : tab.profile))

  let scroller = $state<HTMLDivElement>()
  const pin = new Pin()
  pin.pinned = untrack(() => tab.view.following)
  const lazy = new LazyList()
  // The subagents a run waits for are jobs of omp's too: while any runs, it waits for them.
  const waitingFor = $derived.by(() => {
    const { jobs, subagents } = tab
    if (jobs.waiting && subagents.awaited) return tn('subagents.waiting', subagents.awaited)
    // The last of them just ended: the agent is about to go on.
    if (!jobs.waiting || jobs.onlyAgents) return t('chat.working')
    return jobs.others?.running ? tn('jobs.waitingCount', jobs.others.running) : t('jobs.waiting')
  })

  function onKey(e: KeyboardEvent) {
    // Typing while the transcript has focus (after a click to select or scroll) writes in the
    // composer: focused during keydown, it receives the character. Space still scrolls.
    const field = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')
    if (field || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const composer = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]:not(:disabled)')
    if (!composer) return
    composer.focus()
    composer.setSelectionRange(composer.value.length, composer.value.length)
  }

  function toBottom() {
    pin.pinned = true
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }
  // What the user sends goes to the end; a mount alone leaves the view as it was left.
  let followed = untrack(() => tab.followRequest)
  $effect(() => {
    if (tab.followRequest === followed) return
    followed = tab.followRequest
    untrack(toBottom)
  })
  // A pinned message is gone to: its top to the view's, below the search bar if it is
  // open, held until the replies above it, which render as they come near, are laid out.
  $effect(() => {
    const key = tab.jumpTo
    if (!key || !scroller) return
    tab.jumpTo = null
    void untrack(() => goTo(key))
  })
  function goTo(key: string) {
    pin.pinned = false
    return hold(key, () => (tab.view.search ? 52 : 12), lazy.reveal('jump', key))
  }
  /** Keeps a message so far from the view's top while what is around it lays out, until the user moves the view or latest says that it is no longer the one. */
  async function hold(key: string, from: () => number, latest: () => boolean) {
    const view = scroller!
    const user = new AbortController()
    for (const e of ['wheel', 'pointerdown', 'keydown']) view.addEventListener(e, () => user.abort(), { signal: user.signal, passive: true })
    await tick()
    for (let tries = 0, still = 0; tries < 40 && still < 6 && latest() && !pin.pinned && !user.signal.aborted; tries++) {
      const el = view.querySelector<HTMLElement>(`.msg[data-key="${CSS.escape(key)}"]`)
      if (!el) break
      const off = el.getBoundingClientRect().top - view.getBoundingClientRect().top - from()
      const was = view.scrollTop
      if (Math.abs(off) >= 1) view.scrollTop += off
      // Close to the end, it does not follow it.
      pin.rests(view.scrollHeight, view.scrollTop, view.clientHeight)
      still = view.scrollTop === was ? still + 1 : 0
      await new Promise((r) => requestAnimationFrame(r))
    }
    user.abort()
  }
  // What goes in above leaves what is read where it is: its place is taken before the page changes.
  let above = untrack(() => tab.above)
  let holds = 0
  $effect.pre(() => {
    if (tab.above === above) return
    above = tab.above
    untrack(() => {
      // At the end it follows it, unless there was nowhere to scroll.
      if (!scroller || (pin.pinned && !pin.fits)) return
      const top = scroller.getBoundingClientRect().top
      const first = childAt(scroller.firstElementChild!, top) as HTMLElement | null
      const el = first?.dataset.key ? first : scroller.querySelector<HTMLElement>('.msg')
      if (!el) return
      const off = el.getBoundingClientRect().top - top
      const turn = ++holds
      pin.pinned = false
      void hold(el.dataset.key!, () => off, () => turn === holds)
    })
  })
  async function loadOlder(e: MouseEvent) {
    const button = e.currentTarget as HTMLElement
    const focused = button === document.activeElement
    await tab.loadOlder()
    await tick()
    // With nothing else to load the button goes: the keys go on scrolling the conversation.
    if (focused && !button.isConnected) scroller?.focus({ preventScroll: true })
  }
  // The view is kept in the tab as it moves: the message at its top (by key,
  // as replies far from view are not laid out) and whether it follows the end,
  // when that is all there is to keep.
  let frame = 0
  function keep() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!scroller || pin.pinned) return
      const top = scroller.getBoundingClientRect().top
      const el = childAt(scroller.firstElementChild!, top) as HTMLElement | null
      if (el?.dataset.key) tab.view.top = { key: el.dataset.key, offset: top - el.getBoundingClientRect().top }
    })
  }
  $effect(() => {
    tab.view.following = pin.pinned
  })

  // Back on a tab, the view is where it was: following the end, or the same
  // message at the top, settled over a few frames as the replies around it lay out.
  $effect(() => {
    const top = untrack(() => tab.view.top)
    queueMicrotask(async () => {
      if (pin.pinned || !top || !scroller) return toBottom()
      const settle = () => new Promise((r) => requestAnimationFrame(r))
      for (let tries = 0; tries < 6; tries++) {
        const el = scroller.querySelector<HTMLElement>(`.msg[data-key="${CSS.escape(top.key)}"]`)
        if (!el) return toBottom()
        const off = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + top.offset
        if (Math.abs(off) < 1) break
        scroller.scrollTop += off
        // Left close to the end but not at it, it stays there.
        pin.rests(scroller.scrollHeight, scroller.scrollTop, scroller.clientHeight)
        await settle()
      }
    })
  })

  const visible = $derived(tab.transcript.messages.filter((m) => m.role !== 'toolResult'))
  // A search across conversations opened this one at a message: Ctrl+F takes it there.
  const findRequest = $derived.by(() => {
    const f = tab.find
    if (!f) return null
    return { query: f.query, seq: f.seq, key: visible.find((m) => m.role === f.role && m.timestamp === f.timestamp)?.key }
  })
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class={['scroller', { yields: tab.ui.length > 0 }]}
  role="log"
  bind:this={scroller}
  {@attach follow(pin)}
  onkeydown={onKey}
  oncopy={copyAddresses}
  onscroll={keep}
  tabindex="-1"
>
  <div class="inner">
    {#if tab.loading}
      <div class="empty"><Kite size={16} flying /></div>
    {:else if visible.length === 0}
      <div class="empty">
        <Kite size={22} />
        <div class="hello">{t('chat.hello')}</div>
        <div class="faint">{t('chat.hintBefore')} <kbd>/</kbd> {t('chat.hintAfter')}</div>
      </div>
    {/if}
    {#if tab.hasOlder}
      <div class="older">
        <button class="btn ghost" aria-disabled={tab.loadingOlder} onclick={loadOlder} title={t('older.hint')}>
          {#if tab.loadingOlder}<Kite size={10} flying />{/if}
          {t(tab.loadingOlder ? 'older.loading' : 'older.load')}
        </button>
      </div>
    {/if}
    <MessageList messages={visible} transcript={tab.transcript} {lazy} root={scroller} subagents={tab.subagents.list} {onOpenSubagent} {tab} {onFork} />
    {#if tab.working && (tab.phase === 'paused' || tab.phase === 'pausing')}
      <div class="working"><Tail still /><span class="dim">{t(`phase.${tab.phase}`)}</span></div>
    {:else if tab.phase === 'running' && tab.busy && !visible.some((m) => m.streaming)}
      {#if tab.autoRetry}
        <div class="working"><Tail /><RetryNote {tab} /></div>
      {:else}
        <div class="working"><Tail /><span class="dim">{tab.activity || waitingFor}</span></div>
      {/if}
    {/if}
  </div>
  {#if !pin.pinned && !pin.fits && visible.length}
    <!-- Sticks to the bottom of the log, right above the composer; no height, so the log does not grow. -->
    <div class="jump-bar" transition:fade={{ duration: 120 }}>
      <div class="fade"><button class="jump btn" onclick={toBottom}>{t('chat.jump')}</button></div>
    </div>
  {/if}
</div>
<SearchBar messages={visible} tools={tab.transcript.tools} {lazy} root={scroller} claims={(el) => !el?.closest('aside')} onReveal={() => (pin.pinned = false)} request={findRequest} memory={tab.view} partial={tab.hasOlder} />

<style>
  .scroller {
    flex: 1;
    /* The panels above the composer give way before the conversation does; a pending request doesn't. */
    min-height: clamp(120px, 25vh, 220px);
    overflow-y: auto;
    position: relative;
    /* gutter on both sides keeps the log on the composer's axis */
    scrollbar-gutter: stable both-edges;
  }
  /* A pending request comes first: the history gives up its height to it. */
  .scroller.yields {
    min-height: 0;
  }
  /* Focused only to scroll with the keyboard; a ring around the whole pane says nothing. */
  .scroller:focus-visible {
    outline: none;
  }
  .inner {
    max-width: 840px;
    margin: 0 auto;
    /* composer padding (28px) minus the 10px scrollbar gutter from style.css */
    padding: 18px 18px 28px;
    /* the conversation reads at prose size; tool cards and notes set their own */
    font-size: var(--fs-prose);
    line-height: var(--lh-prose);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 50vh;
  }
  .hello {
    margin-top: 6px;
    font: 500 calc(17px * var(--ui-scale)) var(--mono);
  }
  .older {
    display: flex;
    justify-content: center;
    margin-bottom: 14px;
  }
  .older .btn {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-faint);
  }
  .older .btn:hover,
  .older .btn:focus-visible {
    color: var(--text);
  }
  .working {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 10px 0;
    font: var(--fs-sm) var(--mono);
  }
  .jump-bar {
    position: sticky;
    bottom: 0;
    height: 0;
    z-index: 5;
  }
  /* The log fades out under the button instead of running into it. */
  .fade {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 56px;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 8px;
    background: linear-gradient(to bottom, transparent, var(--bg) 85%);
    pointer-events: none;
  }
  .jump {
    pointer-events: auto;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  }
</style>

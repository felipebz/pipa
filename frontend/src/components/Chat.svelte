<script lang="ts">
  import { setContext } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { t } from '../lib/i18n.svelte'
  import Message from './Message.svelte'
  import Kite from './Kite.svelte'
  import Tail from './Tail.svelte'

  let { tab, onOpenSubagent, onFork }: { tab: TabState; onOpenSubagent: (id: string) => void; onFork: (file: string) => void } = $props()
  setContext<ConversationLinks>(conversationLinks, { cwd: () => tab.cwd, fail: (m) => tab.toast('error', m) })

  let scroller: HTMLDivElement
  let inner: HTMLDivElement
  let pinned = $state(true)

  // Only the user unpins the view (wheel, keys, dragging the scrollbar);
  // growth of the conversation never does.
  function onScroll() {
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    if (gap < 48) pinned = true
  }

  function onWheel(e: WheelEvent) {
    if (e.deltaY < 0) pinned = false
  }

  function onKey(e: KeyboardEvent) {
    if (['PageUp', 'ArrowUp', 'Home'].includes(e.key)) pinned = false
    // Typing while the transcript has focus (after a click to select or scroll) writes in the
    // composer: focused during keydown, it receives the character. Space still scrolls.
    const field = (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')
    if (field || e.key.length !== 1 || e.key === ' ' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
    const composer = document.querySelector<HTMLTextAreaElement>('textarea[data-composer]:not(:disabled)')
    if (!composer) return
    composer.focus()
    composer.setSelectionRange(composer.value.length, composer.value.length)
  }

  function onPointerDown(e: PointerEvent) {
    // A press on the scrollbar track (right edge) is a manual scroll.
    if (e.offsetX > scroller.clientWidth) pinned = false
  }

  function toBottom() {
    pinned = true
    scroller.scrollTop = scroller.scrollHeight
  }

  $effect(() => {
    const stick = () => {
      if (pinned) scroller.scrollTop = scroller.scrollHeight
    }
    const ro = new ResizeObserver(stick)
    ro.observe(inner)
    ro.observe(scroller)
    return () => ro.disconnect()
  })

  // Switching tabs starts at the bottom of the conversation.
  $effect(() => {
    void tab.id
    queueMicrotask(toBottom)
  })

  const visible = $derived(tab.transcript.messages.filter((m) => m.role !== 'toolResult'))
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="scroller" role="log" bind:this={scroller} onscroll={onScroll} onwheel={onWheel} onkeydown={onKey} onpointerdown={onPointerDown} tabindex="-1">
  <div class="inner" bind:this={inner}>
    {#if tab.loading}
      <div class="empty"><Kite size={16} flying /></div>
    {:else if visible.length === 0}
      <div class="empty">
        <Kite size={22} icon />
        <div class="hello">{t('chat.hello')}</div>
        <div class="faint">{t('chat.hintBefore')} <kbd>/</kbd> {t('chat.hintAfter')}</div>
      </div>
    {/if}
    {#each visible as msg (msg.key)}
      <Message {msg} transcript={tab.transcript} subagents={tab.subagentList} {onOpenSubagent} {tab} {onFork} />
    {/each}
    {#if tab.busy && !visible.some((m) => m.streaming)}
      <div class="working"><Tail /><span class="dim">{tab.activity || t('chat.working')}</span></div>
    {/if}
  </div>
</div>
{#if !pinned}
  <button class="jump btn" onclick={toBottom}>{t('chat.jump')}</button>
{/if}

<style>
  .scroller {
    flex: 1;
    overflow-y: auto;
    position: relative;
    /* gutter on both sides keeps the log on the composer's axis */
    scrollbar-gutter: stable both-edges;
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
    font: 500 17px var(--mono);
  }
  .working {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 10px 0;
    font: var(--fs-sm) var(--mono);
  }
  .jump {
    position: absolute;
    bottom: 150px;
    left: 50%;
    transform: translateX(-50%);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    z-index: 5;
  }
</style>

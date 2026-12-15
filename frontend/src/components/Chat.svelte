<script lang="ts">
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import Message from './Message.svelte'

  let { tab, onOpenSubagent }: { tab: TabState; onOpenSubagent: (id: string) => void } = $props()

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
      <div class="empty"><span class="spinner"></span></div>
    {:else if visible.length === 0}
      <div class="empty">
        <div class="hello">{t('chat.hello')}</div>
        <div class="faint">{t('chat.hintBefore')} <kbd>/</kbd> {t('chat.hintAfter')}</div>
      </div>
    {/if}
    {#each visible as msg (msg.key)}
      <Message {msg} transcript={tab.transcript} subagents={tab.subagentList} {onOpenSubagent} />
    {/each}
    {#if tab.busy && !visible.some((m) => m.streaming)}
      <div class="working"><span class="spinner"></span><span class="dim">{tab.activity || t('chat.working')}</span></div>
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
  }
  .inner {
    max-width: 860px;
    margin: 0 auto;
    padding: 18px 28px 28px;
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
    font-size: 20px;
    font-weight: 600;
  }
  .working {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    font-size: 12.5px;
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

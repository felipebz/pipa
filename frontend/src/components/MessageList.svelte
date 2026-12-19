<script lang="ts">
  import type { Msg, Transcript } from '../lib/transcript'
  import type { Subagent, TabState } from '../lib/tab.svelte'
  import { estimateHeight, plainText, type LazyList } from '../lib/lazy.svelte'
  import Message from './Message.svelte'

  // A conversation's messages. Replies far from the view show as plain text
  // until they come near (LazyList); every message lays out only on screen
  // (content-visibility), so a long conversation costs about what the
  // screen shows. The last ones and a streaming reply always render.
  let {
    messages,
    transcript,
    lazy,
    root,
    subagents = [],
    onOpenSubagent,
    tab,
    onFork,
  }: {
    messages: Msg[]
    transcript: Transcript
    /** which replies render in full; owned by the view, which search shares it with */
    lazy: LazyList
    /** the scrolling element around the list */
    root: HTMLElement | undefined
    subagents?: Subagent[]
    onOpenSubagent?: (id: string) => void
    tab?: TabState
    onFork?: (file: string) => void
  } = $props()

  /** messages at the end that render at once, before the observers report */
  const TAIL = 6

  $effect(() => {
    if (!root) return
    lazy.setRoot(root)
    return () => lazy.disconnect()
  })

  function watch(el: HTMLElement, key: string) {
    let stop = lazy.observe(el, key)
    return {
      update(next: string) {
        stop()
        stop = lazy.observe(el, next)
      },
      destroy: () => stop(),
    }
  }
</script>

{#each messages as msg, i (msg.key)}
  <div class="msg" use:watch={msg.key} data-key={msg.key} style:contain-intrinsic-size="auto {estimateHeight(msg)}px">
    {#if msg.role !== 'assistant' || msg.streaming || i >= messages.length - TAIL || lazy.shown.has(msg.key) || lazy.revealed === msg.key}
      <Message {msg} {transcript} {subagents} {onOpenSubagent} {tab} {onFork} />
    {:else}
      <div class="far selectable">{plainText(msg)}</div>
    {/if}
  </div>
{/each}

<style>
  .msg {
    /* Off screen, a message skips layout and paint and keeps its last size, or a guess of it
       (contain-intrinsic-size, set per message). */
    content-visibility: auto;
    /* That also clips its paint to its box: a few pixels each side, given back by the
       margin, keep the focus ring of what sits at its edge (the reply's Copy) whole. */
    padding-inline: 4px;
    margin-inline: -4px;
  }
  .far {
    white-space: pre-wrap;
    overflow-wrap: break-word;
    color: var(--text-dim);
    margin: 10px 0;
  }
</style>

<script lang="ts">
  import { getContext, untrack } from 'svelte'
  import { startsTurn, type Msg, type Transcript } from '../lib/transcript'
  import type { Subagent, TabState } from '../lib/tab.svelte'
  import { estimateHeight, plainText, shownBlocks, type LazyList } from '../lib/lazy.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { thinkingHidden, thinkingProfile, type ThinkingProfile } from '../lib/thinking.svelte'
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
    agent,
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
    onFork?: (file: string, planLost: string) => void
    /** the id of the subagent whose transcript this is */
    agent?: string
  } = $props()

  /** messages at the end that render at once, before the observers report */
  const TAIL = 6

  /** The space a message takes until it is laid out. One still streaming keeps the same: each change lays the whole of it out again. */
  const roomFor = (msg: Msg) => (msg.streaming ? 60 : estimateHeight(msg, hideThinking, transcript.tools))
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  const profileOf = getContext<ThinkingProfile | undefined>(thinkingProfile)
  const hideThinking = $derived(thinkingHidden(profileOf ? profileOf() : ''))

  /** A prompt right after a card, sent while the agent works: the reply ends without a margin, and the prompt has none above it. */
  const underCard = (msg: Msg, i: number) => {
    if (!startsTurn(msg) && msg.role !== 'command') return false
    // What omp told of a /tan past its start is in its card.
    while (messages[i - 1]?.display === false) i--
    const before = messages[i - 1]
    return !!before?.tan || (before?.role === 'assistant' && shownBlocks(before.content, hideThinking).at(-1)?.type === 'toolCall')
  }

  $effect(() => {
    if (!root) return
    lazy.setRoot(root)
    return () => lazy.disconnect()
  })
</script>

{#each messages as msg, i (msg.key)}
  <!-- The list is told of each message once: its key is the block's, and never changes. -->
  <div class={['msg', { under: underCard(msg, i) }]} {@attach (el) => untrack(() => lazy.observe(el, msg.key))} data-key={msg.key} style:contain-intrinsic-size="auto calc({roomFor(msg)}px * var(--ui-scale))">
    {#if msg.role !== 'assistant' || msg.streaming || i >= messages.length - TAIL || lazy.shown.has(msg.key) || lazy.revealed(msg.key)}
      <Message {msg} {transcript} {subagents} {onOpenSubagent} {tab} {onFork} {agent} />
    {:else}
      <div class="far selectable">{plainText(msg, transcript.tools, conversation?.cwd())}</div>
    {/if}
  </div>
{/each}

<style>
  .msg {
    /* Off screen, a message skips layout and paint and keeps its last size, or a guess of it
       (contain-intrinsic-size, set per message). */
    content-visibility: auto;
    /* That also clips its paint to its box: a few pixels each side, given back by the
       margin, keep whole a card's header, which starts before the text, and the focus ring of
       what sits at its edge (the reply's Copy). */
    padding-inline: 6px;
    margin-inline: -6px;
  }
  .msg.under {
    padding-top: 14px;
  }
  .far {
    white-space: pre-wrap;
    overflow-wrap: break-word;
    color: var(--text-dim);
    margin: 10px 0;
  }
</style>

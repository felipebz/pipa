<script module lang="ts">
  // The cards the user opened, by call: a reply far from the view shows as text, and its cards come back as they were left.
  const opened = new Set<string>()
</script>

<script lang="ts">
  // A conversation the agent suggests, as a closed tool card with a row of
  // actions: it asks for nothing, and waits here if the user wants it. The
  // prompt the agent wrote shows as plain text once the card is open.
  import { getContext, onMount, untrack } from 'svelte'
  import { suggestionOpener, SUGGEST, type Suggestion, type SuggestionOpener } from '../lib/suggestions'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { toolLabel } from '../lib/tools'
  import { t } from '../lib/i18n.svelte'
  import Icon from './Icon.svelte'

  let { suggestion }: { suggestion: Suggestion } = $props()
  const opener = getContext<SuggestionOpener | undefined>(suggestionOpener)
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  /** the tab the card is in, on this machine */
  const from = $derived(conversation && !conversation.tab().host ? conversation.tab().id : undefined)
  const tab = $derived(opener?.tabOf(suggestion))

  let manual = $state(untrack(() => opened.has(suggestion.id)))
  // Search opens the card a match is in, and closes it again as it goes on.
  let revealed = $state(false)
  const open = $derived(manual || revealed)
  function toggle() {
    manual = !open
    revealed = false
    if (manual) opened.add(suggestion.id)
    else opened.delete(suggestion.id)
  }
  let card = $state<HTMLElement>()
  onMount(() => {
    const on = (e: Event) => (revealed = (e as CustomEvent<boolean>).detail)
    card?.addEventListener('pipa-search', on)
    return () => card?.removeEventListener('pipa-search', on)
  })
</script>

<div class="tool suggestion" bind:this={card}>
  <button class="head" aria-expanded={open} onclick={toggle}>
    <span class="ico"><Icon name="chat" size={14} /></span>
    <span class="name">{toolLabel(SUGGEST)}</span>{' '}
    <span class="title ellipsis" title={suggestion.title}>{suggestion.title}</span>{' '}
    <span class={['chev', { open }]}>›</span>
  </button>
  <!-- Closed, it is there for search. -->
  <div class={['prompt selectable', { full: !open }]} hidden={!open}>{suggestion.prompt}</div>
  {#if opener && from}
    <div class="acts">
      {#if tab}
        <span class="faint">{t('suggest.opened')}</span>
        <button class="act" onclick={() => opener.show(tab)}>{t('split.go')}</button>
      {:else}
        <button class="act" disabled={opener.busy} title={t('suggest.openHint')} onclick={() => opener.open(suggestion, from, false)}>{t('suggest.open')}</button>
        {#if opener.worktreeOffered(from)}
          <button class="act" disabled={opener.busy} title={t('suggest.openHint')} onclick={() => opener.open(suggestion, from, true)}>{t('suggest.worktree')}</button>
        {/if}
        <button class="act" title={t('suggest.hereHint')} onclick={() => opener.here(suggestion, from)}>{t('suggest.here')}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The header and the panel of a tool's card (ToolCard). */
  .suggestion {
    margin-left: -6px;
    padding-block: 1px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: calc(30px * var(--ui-scale));
    padding: 0 6px;
    border-radius: var(--radius);
    text-align: left;
  }
  .head:hover {
    background: var(--bg-elev);
  }
  .head:focus-visible {
    outline-offset: -1.5px;
  }
  .ico {
    flex: none;
    display: flex;
    color: var(--text-faint);
  }
  .name {
    flex: none;
    font: 500 var(--fs-md) var(--font);
  }
  .title {
    flex: 1;
    min-width: 0;
    color: var(--text-dim);
    font-size: var(--fs-sm);
  }
  .chev {
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .prompt {
    margin: 2px 0 4px 6px;
    padding: 10px 12px;
    max-height: 420px;
    overflow: auto;
    background: var(--bg-code);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: var(--fs-sm);
    line-height: 1.55;
  }
  /* Under the name. */
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    padding: 0 6px 6px 28px;
    font-size: var(--fs-sm);
  }
  .act {
    font: inherit;
    color: var(--text-dim);
  }
  .act:hover:enabled {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  .act:disabled {
    color: var(--text-faint);
  }
</style>

<script lang="ts">
  // The files a shell command or an eval changed, below its card: the cards of the edits and
  // writes that would have made the changes.
  import { getContext } from 'svelte'
  import type { ToolRun } from '../lib/transcript'
  import { changeCards, changesOmitted } from '../lib/fileChanges'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { tn } from '../lib/i18n.svelte'
  import ToolCard from './ToolCard.svelte'

  let { run }: { run?: ToolRun } = $props()
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  const cards = $derived(changeCards(run, conversation?.cwd()))
  const omitted = $derived(changesOmitted(run))
</script>

{#each cards as card (card.id)}
  <ToolCard run={card} listed />
{/each}
<!-- The space is for search, which reads the text of the reply after it. -->
{#if omitted}<div class="tool omitted">{tn('tool.changesOmitted', omitted)}</div>{' '}{/if}

<style>
  /* Under the names of the cards. */
  .omitted {
    padding: 4px 0 4px 22px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
</style>

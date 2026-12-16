<script lang="ts">
  import { getContext } from 'svelte'
  import { renderMarkdown, markdownClick, conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { svc, errorText } from '../lib/bridge'
  import { t } from '../lib/i18n.svelte'

  let { text }: { text: string } = $props()
  const html = $derived(renderMarkdown(text ?? ''))
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  const links = {
    openUrl: (url: string) => void svc.OpenURL(url),
    openPath: (href: string) => {
      if (conversation) {
        svc.OpenPath(conversation.cwd(), href).catch((e) => conversation.fail(t('message.linkFailed', { error: errorText(e) })))
      }
    },
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md selectable" onclick={(e) => markdownClick(e, links)}>{@html html}</div>

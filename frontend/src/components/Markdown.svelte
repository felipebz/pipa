<script lang="ts">
  import { getContext } from 'svelte'
  import { renderMarkdown, markdownClick, conversationLinks, loadedSvgs, type ConversationLinks } from '../lib/markdown'
  import { svc, errorText } from '../lib/bridge'
  import { t } from '../lib/i18n.svelte'
  import { drawDiagrams } from '../lib/mermaid'

  let { text }: { text: string } = $props()
  const html = $derived(renderMarkdown(text ?? ''))
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)

  // Diagrams: those drawn before come back at once; new ones wait for the text
  // to settle, as a streaming reply rewrites them on every token.
  let root: HTMLDivElement
  $effect(() => {
    if (!html.includes('data-mermaid')) return
    void drawDiagrams(root, true)
    const timer = setTimeout(() => void drawDiagrams(root), 250)
    return () => clearTimeout(timer)
  })
  $effect(() => {
    if (!html.includes('data-svg')) return
    for (const block of root.querySelectorAll<HTMLElement>('[data-svg]:not(.drawn)')) {
      // decode fails for an SVG that does not load, which then stays as code.
      block.querySelector<HTMLImageElement>('.diagram img')?.decode().then(
        () => {
          if (loadedSvgs.size > 200) loadedSvgs.clear()
          loadedSvgs.add(block.querySelector('code')?.textContent ?? '')
          block.classList.add('drawn')
        },
        () => {},
      )
    }
  })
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
<div class="md selectable" bind:this={root} onclick={(e) => markdownClick(e, links)}>{@html html}</div>

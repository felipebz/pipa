<script module lang="ts">
  // Images read by folder and src: a reply re-rendered on every token reads each file once.
  const readImages = new Map<string, Promise<string>>()
</script>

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
  // <img> of a file of the conversation: read through the backend, as the page cannot load local files.
  $effect(() => {
    if (!html.includes('data-src')) return
    const cwd = conversation?.cwd() ?? ''
    for (const img of root.querySelectorAll<HTMLImageElement>('img[data-src]:not([src])')) {
      const src = img.dataset.src ?? ''
      const key = `${cwd}\0${src}`
      let url = readImages.get(key)
      if (!url) {
        if (readImages.size > 100) readImages.clear()
        url = svc.ReadImage(cwd, src).then((r) => {
          if (r.error) throw new Error(r.error)
          return `data:${r.mimeType};base64,${r.data}`
        })
        url.catch(() => readImages.delete(key))
        readImages.set(key, url)
      }
      url.then(
        (u) => (img.src = u),
        (e) => {
          const reason = (e as Error).message
          const key = reason === 'notImage' ? 'message.imageNotImage' : reason === 'tooLarge' ? 'message.imageTooLarge' : 'message.imageUnreadable'
          const note = document.createElement('span')
          note.className = 'inline-img-failed'
          note.textContent = t('message.imageFailed', { path: src, reason: t(key) })
          img.replaceWith(note)
        },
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

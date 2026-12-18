<script module lang="ts">
  import { Lru } from '../lib/lru'

  // Images read by folder and src: a reply re-rendered on every token reads each file once.
  const readImages = new Lru<string, Promise<string>>(200)
</script>

<script lang="ts">
  import { getContext } from 'svelte'
  import { renderMarkdown, markdownClick, conversationLinks, loadedSvgs, type ConversationLinks } from '../lib/markdown'
  import { svc, errorText } from '../lib/bridge'
  import { t } from '../lib/i18n.svelte'
  import { drawDiagrams } from '../lib/mermaid'
  import { parseFileRef, type FileRef } from '../lib/filerefs'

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
          // A path on another machine is not read: the image is just not there.
          if (reason === 'network') return img.remove()
          const key = reason === 'notImage' ? 'message.imageNotImage' : reason === 'tooLarge' ? 'message.imageTooLarge' : 'message.imageUnreadable'
          const note = document.createElement('span')
          note.className = 'inline-img-failed'
          note.textContent = t('message.imageFailed', { path: src, reason: t(key) })
          img.replaceWith(note)
        },
      )
    }
  })
  // Inline code naming a file of the conversation (`src/app.go:42`) opens it,
  // once the Go side says the file is there.
  $effect(() => {
    if (!conversation || !html.includes('<code>')) return
    const named: [HTMLElement, FileRef][] = []
    for (const code of root.querySelectorAll<HTMLElement>('code:not(pre code):not(a code)')) {
      const ref = parseFileRef(code.textContent ?? '')
      if (ref) named.push([code, ref])
    }
    if (!named.length) return
    let stale = false
    void conversation.existing(named.map(([, r]) => r.path)).then((files) => {
      if (stale) return
      for (const [code, ref] of named) {
        if (!files.has(ref.path)) continue
        code.classList.add('file-ref')
        code.dataset.path = ref.path
        if (ref.line) code.dataset.line = String(ref.line)
        if (ref.col) code.dataset.col = String(ref.col)
        code.title = t('editor.openHint')
      }
    })
    return () => (stale = true)
  })
  const links = {
    openUrl: (url: string) => void svc.OpenURL(url),
    openFile: (path: string, line: number | undefined, col: number | undefined, e: MouseEvent) => conversation?.open(path, { line, col }, e),
    openPath: (href: string) => {
      if (conversation) {
        svc.OpenPath(conversation.cwd(), href).catch((e) => conversation.fail(t('message.linkFailed', { error: errorText(e) })))
      }
    },
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md selectable" bind:this={root} onclick={(e) => markdownClick(e, links)}>{@html html}</div>

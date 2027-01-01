<script module lang="ts">
  import { Lru } from '../lib/lru'

  // Images read by folder and src: a reply re-rendered on every token reads each file once.
  const readImages = new Lru<string, Promise<string>>(200)
</script>

<script lang="ts">
  import { getContext, untrack } from 'svelte'
  import { renderMarkdown, markdownClick, conversationLinks, hrefOf, isLocal, loadedSvgs, type ConversationLinks, type FoundPath, type Rendered } from '../lib/markdown'
  import { svc } from '../lib/bridge'
  import { t, type Key } from '../lib/i18n.svelte'
  import { drawDiagrams } from '../lib/mermaid'
  import { linkRefs, parseFileRef, type FileRef } from '../lib/filerefs'
  import { fileHint } from '../lib/open'
  import { localAddress, localFile } from '../lib/localFiles.svelte'

  /** breaks: a line break in the text is one on screen (a command's output, laid out by lines) */
  let { text, breaks = false }: { text: string; breaks?: boolean } = $props()
  // A reply streaming renders from its last render: only its last blocks change on the page.
  let last: Rendered | undefined
  let shown = $state(untrack(() => text ?? ''))
  const blocks = $derived((last = renderMarkdown(shown, breaks, last)).blocks)
  // A long block (code, above all) is read and drawn whole for every line it gains: the
  // longer it is, the further apart its updates come. Anything else shows at once.
  const LONG = 16_000
  let next = 0
  $effect.pre(() => {
    const now = text ?? ''
    const was = untrack(() => shown)
    if (now === was) return
    const wait = next - Date.now()
    if (wait <= 0 || !now.startsWith(was)) return show(now)
    const timer = setTimeout(() => show(now), wait)
    return () => clearTimeout(timer)
  })
  function show(now: string) {
    shown = now
    const redone = untrack(() => blocks.slice(-2)).reduce((n, b) => n + b.length, 0)
    next = redone > LONG ? Date.now() + redone / 150 : 0
  }
  const html = $derived(blocks.join(''))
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
  async function readImage(src: string): Promise<string> {
    const from = conversation?.tab()
    if (from?.host) throw new Error('host')
    const base = (await conversation?.existing([src]))?.get(src)?.base || (conversation?.cwd() ?? '')
    const key = `${base}\0${src}`
    let url = readImages.get(key)
    if (!url) {
      url = svc.ReadImage(from?.id ?? '', base, src).then((r) => {
        if (r.error) throw new Error(r.error)
        return `data:${r.mimeType};base64,${r.data}`
      })
      url.catch(() => readImages.delete(key))
      readImages.set(key, url)
    }
    return url
  }
  $effect(() => {
    if (!html.includes('data-src')) return
    for (const img of root.querySelectorAll<HTMLImageElement>('img[data-src]:not([src])')) {
      const src = img.dataset.src ?? ''
      readImage(src).then(
        (u) => (img.src = u),
        (e) => {
          const reason = (e as Error).message
          // A path on another machine is not read: the image is just not there.
          if (reason === 'network') return img.remove()
          const reasons: Record<string, Key> = { host: 'message.imageOnHost', notImage: 'message.imageNotImage', tooLarge: 'message.imageTooLarge' }
          const key = reasons[reason] ?? 'message.imageUnreadable'
          const note = document.createElement('span')
          note.className = 'inline-img-failed'
          note.textContent = t('message.imageFailed', { path: src, reason: t(key) })
          img.replaceWith(note)
        },
      )
    }
  })
  // Inline code naming a file of the conversation (`src/app.go:42`) opens it,
  // once the Go side says the file is there; a link to a file says where it
  // leads. Both are looked for again when the conversation's folders change.
  let found = new Map<string, FoundPath>()
  $effect(() => {
    if (!conversation || !(html.includes('<code>') || html.includes('<a '))) return
    const named: [HTMLElement, FileRef][] = []
    for (const code of root.querySelectorAll<HTMLElement>('code:not(pre code):not(a code)')) {
      const ref = parseFileRef(code.textContent ?? '')
      if (ref) named.push([code, ref])
    }
    const linked = [...root.querySelectorAll<HTMLElement>('a[href]')].filter((a) => isLocal(hrefOf(a))).map((a) => [a, linkRefs(hrefOf(a))] as const)
    if (!named.length && !linked.length) return
    let stale = false
    void conversation.existing([...named.map(([, r]) => r.path), ...linked.flatMap(([, refs]) => refs.map((r) => r.path))]).then((paths) => {
      if (stale) return
      found = paths
      for (const [code, ref] of named) {
        const at = paths.get(ref.path)
        const file = !!at && !at.dir
        code.classList.toggle('file-ref', file)
        if (file) {
          code.dataset.path = ref.path
          if (ref.line) code.dataset.line = String(ref.line)
          if (ref.col) code.dataset.col = String(ref.col)
          code.title = `${at.path}\n${fileHint(ref.path)}`
        } else {
          delete code.dataset.path
          code.removeAttribute('title')
        }
      }
      for (const [a, refs] of linked) {
        // The title the reply gave it stays, over the path.
        const own = (a.dataset.title ??= a.title)
        const ref = refs.find((r) => paths.has(r.path))
        a.title = [own, ref && paths.get(ref.path)!.path].filter(Boolean).join('\n')
      }
    })
    return () => (stale = true)
  })
  // omp's own files, local://PLAN.md, as a link or as inline code: a click asks omp where the
  // file is. With an omp that does not say, or outside a conversation, they are text.
  $effect(() => {
    if (!conversation?.takesLocal || !/local:\/\//i.test(html)) return
    const here = conversation.takesLocal()
    // On another machine a link says where the file is, as any other to a file.
    const leads = here || !!conversation.tab().host
    for (const a of root.querySelectorAll<HTMLElement>('a[data-local]')) {
      if (leads) a.setAttribute('href', a.dataset.local!)
      else a.removeAttribute('href')
    }
    for (const code of root.querySelectorAll<HTMLElement>('code')) {
      const address = code.closest('pre, a') ? undefined : localAddress(code.textContent ?? '')
      if (!address) continue
      code.classList.toggle('file-ref', here)
      if (here) {
        code.dataset.local = address
        code.title = fileHint(localFile(address).file)
      } else {
        delete code.dataset.local
        code.removeAttribute('title')
      }
    }
  })
  const links = {
    openLocal: (address: string, e: MouseEvent, link: boolean) => conversation?.openLocal?.(address, e, link),
    openUrl: (url: string) => void svc.OpenURL(url),
    openFile: (path: string, line: number | undefined, col: number | undefined, e: MouseEvent) => conversation?.open(path, { line, col }, e, found.get(path)?.base),
    openPath: async (href: string, e: MouseEvent) => {
      if (!conversation) return
      const refs = linkRefs(href)
      // One that was not there when the reply showed may be by now.
      const paths = refs.some((r) => found.has(r.path)) ? found : await conversation.existing(refs.map((r) => r.path))
      const ref = refs.find((r) => paths.has(r.path)) ?? refs.at(-1)!
      conversation.follow(ref.path, ref, e, paths.get(ref.path)?.base)
    },
  }

  // Tab groups (:::tabs): the tab picked in each, by the group's place in the reply, so a
  // reply still streaming (its HTML replaced on every token) keeps them as they were.
  const picked = new Map<number, number>()
  const tabGroups = () => [...root.querySelectorAll<HTMLElement>('[data-tabs]')]
  function pickTab(group: HTMLElement, i: number) {
    const tabs = group.querySelectorAll<HTMLElement>(':scope > .tablist > [role="tab"]')
    if (!tabs[i]) return
    tabs.forEach((tab, j) => {
      tab.setAttribute('aria-selected', String(j === i))
      tab.tabIndex = j === i ? 0 : -1
    })
    group.querySelectorAll<HTMLElement>(':scope > [role="tabpanel"]').forEach((p, j) => (p.hidden = j !== i))
  }
  $effect(() => {
    if (!html.includes('data-tabs') || !picked.size) return
    const groups = tabGroups()
    for (const [g, i] of picked) if (groups[g]) pickTab(groups[g], i)
  })
  /** Picks tab i of the group `tab` is in, and focuses it when asked (the arrows move the focus with the choice). */
  function choose(tab: HTMLElement, i: number, focus: boolean) {
    const group = tab.closest<HTMLElement>('[data-tabs]')!
    const tabs = group.querySelectorAll<HTMLElement>(':scope > .tablist > [role="tab"]')
    i = (i + tabs.length) % tabs.length
    picked.set(tabGroups().indexOf(group), i)
    pickTab(group, i)
    if (focus) tabs[i].focus()
  }
  // Search shows a tab a match is in, and gives back the one picked, by then or before, as it goes on.
  $effect(() => {
    const show = (e: Event) => {
      const group = e.target as HTMLElement
      const { detail } = e as CustomEvent<number | false>
      pickTab(group, detail === false ? (picked.get(tabGroups().indexOf(group)) ?? 0) : detail)
    }
    root.addEventListener('pipa-search', show)
    return () => root.removeEventListener('pipa-search', show)
  })
  function click(e: MouseEvent) {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-tab]')
    if (tab && root.contains(tab)) choose(tab, Number(tab.dataset.tab), false)
    else markdownClick(e, links)
  }
  function keydown(e: KeyboardEvent) {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[role="tab"][data-tab]')
    if (!tab || e.ctrlKey || e.altKey || e.metaKey) return
    const i = Number(tab.dataset.tab)
    const count = tab.parentElement!.children.length
    const to = ({ ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: count - 1 } as Record<string, number>)[e.key]
    if (to === undefined) return
    e.preventDefault()
    choose(tab, to, true)
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md selectable" bind:this={root} onclick={click} onkeydown={keydown}>{#each blocks as block, i (i)}{@html block}{/each}</div>

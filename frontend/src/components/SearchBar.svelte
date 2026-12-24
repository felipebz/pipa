<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import type { TabView } from '../lib/tab.svelte'
  import type { Msg } from '../lib/transcript'
  import type { LazyList } from '../lib/lazy.svelte'
  import { closedCard, findMatches, fold, foldedText, rangesIn, scrollWithin, shown, type Match } from '../lib/search'
  import { t } from '../lib/i18n.svelte'
  import { openModal } from '../lib/layers'

  // Ctrl+F in a conversation: finds the query in every message, the ones far
  // from the view included, and shows the matches one at a time.
  let {
    messages,
    lazy,
    root,
    claims,
    onReveal,
    request,
    memory,
  }: {
    messages: Msg[]
    lazy: LazyList
    /** the scrolling element of the conversation */
    root: HTMLElement | undefined
    /** whether Ctrl+F with this element focused is for this conversation */
    claims: (focused: Element | null) => boolean
    /** a match is about to show: the view must stop following the end */
    onReveal?: () => void
    /** opens the bar on a query, at its first match in the message with that key when it has one */
    request?: { query: string; seq: number; key?: string } | null
    /** where the bar was, kept by the tab: back on it, the bar opens on the same match */
    memory?: Pick<TabView, 'search' | 'findSeq'>
  } = $props()

  const saved = untrack(() => memory?.search)
  let open = $state(!!saved)
  let query = $state(saved?.query ?? '')
  let matches = $state.raw<Match[]>([])
  let current = $state(-1)
  let input = $state<HTMLInputElement>()
  /** the query the matches are for; while it differs from the one typed, no count shows */
  let searched = $state('')

  /** the field has the focus: kept with the tab, for Enter to go on with the matches when it shows again */
  let focused = $state(!!saved?.focused)

  $effect(() => {
    if (memory) memory.search = open ? { query, key: matches[current]?.key, index: matches[current]?.index, focused } : null
  })
  // Where the focus goes in the conversation and its panels; a tab hidden takes its elements away
  // without moving the focus, and a click on the sidebar leaves this tab's own focus as it was.
  function focusMoved(e: FocusEvent) {
    const el = e.target as Element
    if (!el.closest?.('.center, .side-slot')) return
    focused = !!input && el === input
    // Kept at once: a tab switched right after takes the bar away before its effects run.
    if (memory?.search) memory.search.focused = focused
  }
  // Back on the tab with the focus in the bar's field, it gets it again: unless a modal, a request
  // or its review holds the focus.
  onMount(() => {
    if (!saved?.focused) return
    void tick().then(() =>
      queueMicrotask(() => {
        const at = document.activeElement
        if (!input || openModal() || at?.closest('.dialog')) return
        input.focus()
      }),
    )
  })

  function keydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f' && !openModal() && claims(document.activeElement)) {
      e.preventDefault()
      open = true
      void tick().then(() => input?.select())
    }
  }

  // A request opens the bar once; its message is where the first search lands.
  let handled = untrack(() => memory?.findSeq ?? 0)
  /** the match the first search lands on: a request's message, or the one on show before */
  let target: string | undefined = saved?.key
  let targetIndex: number | undefined = saved?.index
  $effect(() => {
    const r = request
    if (!r || r.seq === handled) return
    handled = r.seq
    if (memory) memory.findSeq = r.seq
    open = true
    query = r.query
    target = r.key
    targetIndex = undefined
    void tick().then(() => input?.select())
  })

  function inputKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      step(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  }

  function close() {
    open = false
    lazy.revealed = null
    release()
    layer?.remove()
    layer = undefined
  }

  // Cards the search opened to show a match; each closes when the search goes elsewhere.
  const opened = new Set<HTMLElement>()
  const tell = (card: HTMLElement, on: boolean) => card.dispatchEvent(new CustomEvent('pipa-search', { detail: on }))
  function release(keep?: HTMLElement | null) {
    for (const card of opened) {
      if (card === keep) continue
      tell(card, false)
      opened.delete(card)
    }
  }

  const element = (key: string) => root?.querySelector<HTMLElement>(`.msg[data-key="${CSS.escape(key)}"]`) ?? null

  // Matches follow the query and the conversation; a new query starts at the
  // first match from the top of the view down, or, with none below (the view
  // at the end, as usual), at the last one: the most recent.
  // The query is read once typing pauses, so a word being typed does not
  // move the view at every letter.
  let lastQuery = ''
  $effect(() => {
    if (!open) return
    const q = query
    void messages.length
    const timer = setTimeout(() => {
      const found = findMatches(messages, q)
      const keep = q === lastQuery && current >= 0 ? found.findIndex((m) => m.key === matches[current]?.key && m.index === matches[current]?.index) : -1
      matches = found
      searched = q
      if (target !== undefined) {
        const at = found.findIndex((m) => m.key === target && (targetIndex === undefined || m.index === targetIndex))
        target = undefined
        if (at >= 0) {
          lastQuery = q
          void go(at)
          return
        }
      }
      if (keep >= 0) {
        current = keep
        paint()
        return
      }
      lastQuery = q
      const top = root?.getBoundingClientRect().top ?? 0
      const first = found.findIndex((m) => (element(m.key)?.getBoundingClientRect().bottom ?? Infinity) >= top)
      void go(found.length ? (first >= 0 ? first : found.length - 1) : -1)
    }, 300)
    return () => clearTimeout(timer)
  })

  // While the first letters are typed, the conversation's text is prepared
  // for search a slice at a time, so the first search finds it ready.
  $effect(() => {
    if (!open) return
    const list = messages
    let i = 0
    let timer = setTimeout(function slice() {
      const end = Math.min(i + 100, list.length)
      for (; i < end; i++) foldedText(list[i])
      if (i < list.length) timer = setTimeout(slice)
    })
    return () => clearTimeout(timer)
  })

  // Replies that render or change size move the matches: they are marked again.
  $effect(() => {
    if (!open || !root?.firstElementChild) return
    void lazy.shown.size
    let frame = requestAnimationFrame(paint)
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(paint)
    })
    ro.observe(root.firstElementChild)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  })

  function step(by: number) {
    if (matches.length) void go((current + by + matches.length) % matches.length)
  }

  /** Shows match i: its reply renders, scrolls to the middle of the view and is marked. */
  async function go(i: number) {
    current = i
    const m = matches[i]
    if (!m || !root) {
      paint()
      return
    }
    onReveal?.()
    lazy.revealed = m.key
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    await tick()
    const el = element(m.key)
    if (!el) return
    // Off screen a reply is not laid out (content-visibility), and the ones
    // around it settle their sizes as they come on screen: bring it into
    // view, then center the match itself, until it stays put.
    const q = fold(query.trim())
    for (let tries = 0; tries < 8 && current === i; tries++) {
      const ranges = rangesIn(el, q)
      const range = ranges[m.index]
      // A match in a closed command: the card opens to show it. Without a place for it at all,
      // the commands of the reply open, in case the count differs from what the page holds.
      const hidden = closedCard(range) ?? (range ? null : [...el.querySelectorAll<HTMLElement>('.tool')].find((c) => c.querySelector('.full') && !opened.has(c)) ?? null)
      if (hidden && !opened.has(hidden)) {
        release(hidden)
        opened.add(hidden)
        tell(hidden, true)
        await tick()
        continue
      }
      release(range?.startContainer.parentElement?.closest<HTMLElement>('.tool, .shell'))
      // A block around it that scrolls (a long command) shows the match first.
      if (range && scrollWithin(range)) await frame()
      const box = range?.getBoundingClientRect()
      const view = root.getBoundingClientRect()
      if (!box || box.height === 0 || !shown(range)) el.scrollIntoView({ block: 'center' })
      else {
        const off = box.top - view.top - root.clientHeight / 2 + box.height / 2
        if (Math.abs(off) < 2) break
        root.scrollTop += off
      }
      await frame()
      await frame()
    }
    if (current === i) paint()
  }

  /**
   * Marks the matches in the replies on the page, and the current one apart,
   * with boxes in a layer over the conversation that scrolls with it. Not the
   * CSS Custom Highlight API: WebKitGTK paints its highlights at stale or
   * wrong places.
   */
  let layer: HTMLDivElement | undefined
  function paint() {
    if (!root) return
    const q = fold(query.trim())
    const m = matches[current]
    if (!layer || layer.parentElement !== root) {
      layer = document.createElement('div')
      layer.className = 'search-layer'
      root.append(layer)
    }
    // Boxes are placed from the layer's own corner: it scrolls with the
    // conversation and starts past the scrollbar gutter, unlike the scroller's.
    const origin = layer.getBoundingClientRect()
    const boxes = document.createDocumentFragment()
    if (q && searched === query) {
      for (const el of root.querySelectorAll<HTMLElement>('.msg')) {
        if (el.querySelector(':scope > .far')) continue
        const ranges = rangesIn(el, q)
        const mine = m && el.dataset.key === m.key ? ranges[m.index] : undefined
        // The match on show with no place to mark (cut off by the page, or out of sight): its card, or its reply, is outlined.
        if (m && el.dataset.key === m.key && !shown(mine)) {
          const b = (mine?.startContainer.parentElement?.closest('.tool') ?? el).getBoundingClientRect()
          const box = document.createElement('div')
          box.className = 'search-box current whole'
          box.style.cssText = `top:${b.top - origin.top}px;left:${b.left - origin.left}px;width:${b.width}px;height:${b.height}px`
          boxes.append(box)
        }
        for (const r of ranges) {
          if (!shown(r)) continue
          for (const b of r.getClientRects()) {
            const box = document.createElement('div')
            box.className = r === mine ? 'search-box current' : 'search-box'
            box.style.cssText = `top:${b.top - origin.top}px;left:${b.left - origin.left}px;width:${b.width}px;height:${b.height}px`
            boxes.append(box)
          }
        }
      }
    }
    layer.replaceChildren(boxes)
  }

  // Leaving (another tab shows) takes the marks away; the bar's state stays in memory.
  $effect(() => () => {
    lazy.revealed = null
    release()
    layer?.remove()
  })
</script>

<svelte:window onkeydown={keydown} onfocusin={focusMoved} />

{#if open}
  <div class="search" role="search">
    <input bind:this={input} bind:value={query} onkeydown={inputKey} placeholder={t('search.placeholder')} aria-label={t('search.placeholder')} />
    <span class="count faint">
      {#if query.trim() && searched === query}
        {matches.length ? t('search.count', { i: current + 1, n: matches.length }) : t('search.none')}
      {/if}
    </span>
    <button class="btn ghost" onclick={() => step(-1)} disabled={!matches.length} title={t('search.previous')} aria-label={t('search.previous')}>↑</button>
    <button class="btn ghost" onclick={() => step(1)} disabled={!matches.length} title={t('search.next')} aria-label={t('search.next')}>↓</button>
    <button class="btn ghost" onclick={close} title={t('search.close')} aria-label={t('search.close')}>✕</button>
  </div>
{/if}

<style>
  .search {
    position: absolute;
    top: 8px;
    right: 22px;
    /* in the narrow subagent panel, it fits */
    max-width: calc(100% - 30px);
    z-index: 6;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 4px 4px 10px;
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  }
  input {
    width: 200px;
    min-width: 60px;
    flex: 0 1 auto;
    background: transparent;
    border: none;
    outline: none;
    color: var(--text);
    font: inherit;
    font-size: var(--fs-sm);
  }
  /* The field has no edge of its own: the bar's says it has the focus. */
  .search:has(input:focus) {
    border-color: var(--focus-ring);
  }
  .count {
    /* fixed, so the bar does not change width (and move the field) as the count changes */
    width: 96px;
    font-size: var(--fs-xs);
    text-align: right;
    white-space: nowrap;
  }
</style>

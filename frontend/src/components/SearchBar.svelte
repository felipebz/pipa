<script lang="ts">
  import { getContext, onMount, tick, untrack } from 'svelte'
  import type { TabView } from '../lib/tab.svelte'
  import type { Msg, ToolRun } from '../lib/transcript'
  import type { LazyList } from '../lib/lazy.svelte'
  import { closedAround, findMatches, fold, foldedText, rangesIn, scrollWithin, shown, type Match } from '../lib/search'
  import { mod } from '../lib/mac'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { steady } from '../lib/place'
  import { t } from '../lib/i18n.svelte'
  import { openModal } from '../lib/layers'

  // Ctrl+F in a conversation: finds the query in every message, the ones far
  // from the view included, and shows the matches one at a time.
  let {
    messages,
    tools = {},
    lazy,
    root,
    claims,
    onReveal,
    request,
    memory,
    partial = false,
  }: {
    messages: Msg[]
    /** its tool calls: their cards are searched as they show */
    tools?: Record<string, ToolRun>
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
    /** the conversation has messages of before that are not loaded: the search does not see them */
    partial?: boolean
  } = $props()

  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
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
    if (mod(e) && !e.altKey && e.key.toLowerCase() === 'f' && !openModal() && claims(document.activeElement)) {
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
  /** the last request: one more on the same query searches again, for its own message */
  let asked = $state(0)
  $effect(() => {
    const r = request
    if (!r || r.seq === handled) return
    handled = r.seq
    if (memory) memory.findSeq = r.seq
    open = true
    query = r.query
    target = r.key
    targetIndex = undefined
    asked = r.seq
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
    lazy.reveal('search', null)
    layer?.remove()
    layer = undefined
    const done = async () => {
      release()
      await tick()
    }
    if (root) void steady(root, done).then(leaveRoom)
  }

  // What the search opened to show a match (cards, blocks of details, tabs); each goes back when the search goes elsewhere.
  const opened = new Set<HTMLElement>()
  /** on: open, or which of the tabs; false: as it was */
  function tell(el: HTMLElement, on: boolean | number) {
    if (el instanceof HTMLDetailsElement) el.open = on !== false
    else el.dispatchEvent(new CustomEvent('pipa-search', { detail: on, bubbles: true }))
  }
  function release(keep?: Node | null) {
    for (const el of opened) {
      if (keep && el.contains(keep)) continue
      tell(el, false)
      opened.delete(el)
    }
  }

  // The bar covers the top of the conversation, where its first messages cannot be scrolled down
  // from under it: room above them, only while a match there needs it.
  let bar = $state<HTMLDivElement>()
  let room = 0
  function setRoom(px: number) {
    const inner = root?.firstElementChild as HTMLElement | null | undefined
    if (!inner || px === room) return
    inner.style.marginTop = px ? `${px}px` : ''
    root!.scrollTop += px - room
    room = px
  }
  /** The room goes once it is out of sight: before that, the conversation would move up. */
  function leaveRoom() {
    if (!open && room && root && root.scrollTop >= room) setRoom(0)
  }
  $effect(() => {
    const el = root
    el?.addEventListener('scroll', leaveRoom, { passive: true })
    return () => el?.removeEventListener('scroll', leaveRoom)
  })
  /** How far down the view a match must be to clear the bar: 0 beside it. */
  function clear(range: Range, view: DOMRect): number {
    const b = bar?.getBoundingClientRect()
    return b && [...range.getClientRects()].some((r) => r.right > b.left - 4 && r.left < b.right + 4) ? b.bottom - view.top + 8 : 0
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
    void asked
    // A card says how its call went, and a reply is whole only once it ended.
    void messages.at(-1)?.streaming
    for (const id in tools) void [tools[id].status, tools[id].result]
    const timer = setTimeout(() => {
      const found = findMatches(messages, q, tools, conversation?.cwd())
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
      for (; i < end; i++) foldedText(list[i], tools, conversation?.cwd())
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
    // The user in the conversation: a tab picked may leave its size as it was; a block they open or close is theirs from then on.
    const el = root
    const used = (e: Event) => {
      const block = e.type === 'click' && (e.target as Element).closest('summary')?.parentElement
      if (block) opened.delete(block)
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(paint)
    }
    el.addEventListener('click', used)
    el.addEventListener('keyup', used)
    return () => {
      el.removeEventListener('click', used)
      el.removeEventListener('keyup', used)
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
      release()
      paint()
      return
    }
    onReveal?.()
    const latest = lazy.reveal('search', m.key)
    const frame = () => new Promise((r) => requestAnimationFrame(r))
    await tick()
    const el = element(m.key)
    if (!el) return
    // Off screen a reply is not laid out (content-visibility), and the ones
    // around it settle their sizes as they come on screen: bring it into
    // view, then center the match itself, until it stays put.
    const q = fold(query.trim())
    /** what was opened for this match: once each */
    const tried = new Set<Element>()
    // Closed meanwhile, or the view taken to another message, the search leaves the page alone.
    const going = () => open && current === i && latest()
    for (let tries = 0; tries < 8 && going(); tries++) {
      const ranges = rangesIn(el, q)
      const range = ranges[m.index]
      // A match in something closed (a command, details, a tab behind): it opens to show it. Without a
      // place for it at all, the commands of the reply open, in case the count differs from what the page holds.
      const command = range ? undefined : [...el.querySelectorAll<HTMLElement>('.tool')].find((c) => c.querySelector('.full') && !opened.has(c))
      const closed = (command ? [{ hides: command, opens: command, part: undefined }] : closedAround(range)).filter((c) => !tried.has(c.hides))
      release(range?.startContainer ?? command)
      if (closed.length) {
        for (const { hides, opens, part } of closed) {
          tried.add(hides)
          opened.add(opens)
          tell(opens, part ?? true)
        }
        await tick()
        continue
      }
      // A block around it that scrolls (a long command) shows the match first.
      if (range && scrollWithin(range)) {
        await frame()
        if (!going()) break
      }
      const box = range?.getBoundingClientRect()
      const view = root.getBoundingClientRect()
      if (!box || box.height === 0 || !shown(range)) el.scrollIntoView({ block: 'center' })
      else {
        const least = clear(range!, view)
        setRoom(Math.max(0, least - (box.top - view.top + root.scrollTop - room)))
        const middle = (root.clientHeight - box.height) / 2
        const off = range!.getBoundingClientRect().top - view.top - (least ? Math.max(least, middle) : middle)
        if (Math.abs(off) < 2) break
        root.scrollTop += off
      }
      await frame()
      await frame()
    }
    if (open && current === i) paint()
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
    lazy.reveal('search', null)
    release()
    layer?.remove()
  })
</script>

<svelte:window onkeydown={keydown} onfocusin={focusMoved} />

{#if open}
  <div class="search" role="search" bind:this={bar}>
    <div class="line">
      <input bind:this={input} bind:value={query} onkeydown={inputKey} placeholder={t('search.placeholder')} aria-label={t('search.placeholder')} />
      <span class="count faint">
        {#if searched === query && matches.length}{t('search.count', { i: current + 1, n: matches.length })}{/if}
      </span>
      <button class="btn ghost" onclick={() => step(-1)} disabled={!matches.length} title={t('search.previous')} aria-label={t('search.previous')}>↑</button>
      <button class="btn ghost" onclick={() => step(1)} disabled={!matches.length} title={t('search.next')} aria-label={t('search.next')}>↓</button>
      <button class="btn ghost" onclick={close} title={t('search.close')} aria-label={t('search.close')}>✕</button>
    </div>
    {#if query.trim() && searched === query && !matches.length}
      <div class="none faint" role="status" title={t('search.noneHint')}>{t('search.none')}</div>
    {/if}
    {#if partial}<div class="none faint" role="note">{t('search.partial')}</div>{/if}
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
    padding: 4px 4px 4px 10px;
    background: var(--bg-elev);
    border: 1px solid var(--field-border);
    border-radius: var(--radius);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  /* Under the field, in the bar's own width: neither moves. */
  .none {
    width: 0;
    min-width: 100%;
    padding: 2px 6px 3px 0;
    font-size: var(--fs-xs);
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

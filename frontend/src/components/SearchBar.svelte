<script lang="ts">
  import { tick } from 'svelte'
  import type { Msg } from '../lib/transcript'
  import type { LazyList } from '../lib/lazy.svelte'
  import { findMatches, fold, rangesIn, type Match } from '../lib/search'
  import { t } from '../lib/i18n.svelte'

  // Ctrl+F in a conversation: finds the query in every message, the ones far
  // from the view included, and shows the matches one at a time.
  let {
    messages,
    lazy,
    root,
    name,
    claims,
    onReveal,
  }: {
    messages: Msg[]
    lazy: LazyList
    /** the scrolling element of the conversation */
    root: HTMLElement | undefined
    /** names the highlights (::highlight(<name>-match), ::highlight(<name>-current)) */
    name: 'chat' | 'sub'
    /** whether Ctrl+F with this element focused is for this conversation */
    claims: (focused: Element | null) => boolean
    /** a match is about to show: the view must stop following the end */
    onReveal?: () => void
  } = $props()

  let open = $state(false)
  let query = $state('')
  let matches = $state.raw<Match[]>([])
  let current = $state(-1)
  let input = $state<HTMLInputElement>()
  const highlights = typeof CSS !== 'undefined' && 'highlights' in CSS

  function keydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f' && claims(document.activeElement)) {
      e.preventDefault()
      open = true
      void tick().then(() => input?.select())
    }
  }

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
    unmarkHeads()
    if (highlights) {
      CSS.highlights.delete(`${name}-match`)
      CSS.highlights.delete(`${name}-current`)
    }
  }

  const element = (key: string) => root?.querySelector<HTMLElement>(`.msg[data-key="${CSS.escape(key)}"]`) ?? null

  // Matches follow the query and the conversation; a new query starts at the
  // first match from the top of the view down, or, with none below (the view
  // at the end, as usual), at the last one: the most recent.
  let lastQuery = ''
  $effect(() => {
    if (!open) return
    const q = query
    void messages.length
    const timer = setTimeout(() => {
      const found = findMatches(messages, q)
      const keep = q === lastQuery && current >= 0 ? found.findIndex((m) => m.key === matches[current]?.key && m.index === matches[current]?.index) : -1
      matches = found
      if (keep >= 0) {
        current = keep
        paint()
        return
      }
      lastQuery = q
      const top = root?.getBoundingClientRect().top ?? 0
      const first = found.findIndex((m) => (element(m.key)?.getBoundingClientRect().bottom ?? Infinity) >= top)
      void go(found.length ? (first >= 0 ? first : found.length - 1) : -1)
    }, 120)
    return () => clearTimeout(timer)
  })

  // Replies that render as the view moves get their matches marked.
  $effect(() => {
    if (!open) return
    void lazy.shown.size
    const frame = requestAnimationFrame(paint)
    return () => cancelAnimationFrame(frame)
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
    for (let tries = 0; tries < 6 && current === i; tries++) {
      const ranges = rangesIn(el, q)
      const range = ranges[m.index] ?? ranges.at(-1)
      const box = range?.getBoundingClientRect()
      const view = root.getBoundingClientRect()
      if (!box || box.height === 0) el.scrollIntoView({ block: 'center' })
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
   * Marks the matches in the replies on the page, and the current one apart.
   * A match in a tool card's head marks the head instead: WebKitGTK paints
   * highlights in that text at the wrong place.
   */
  function paint() {
    if (!highlights || !root) return
    const q = fold(query.trim())
    const all: Range[] = []
    const heads = new Set<Element>()
    let currentRange: Range | undefined
    let currentHead: Element | null = null
    const m = matches[current]
    if (q) {
      for (const el of root.querySelectorAll<HTMLElement>('.msg')) {
        if (el.querySelector(':scope > .far')) continue
        const ranges = rangesIn(el, q)
        const mine = m && el.dataset.key === m.key ? (ranges[m.index] ?? ranges.at(-1)) : undefined
        for (const r of ranges) {
          const head = r.startContainer.parentElement?.closest('.tool .head')
          if (head) {
            heads.add(head)
            if (r === mine) currentHead = head
          } else {
            all.push(r)
            if (r === mine) currentRange = r
          }
        }
      }
    }
    CSS.highlights.set(`${name}-match`, new Highlight(...all))
    if (currentRange) CSS.highlights.set(`${name}-current`, new Highlight(currentRange))
    else CSS.highlights.delete(`${name}-current`)
    unmarkHeads()
    for (const h of heads) h.classList.add('search-hit')
    currentHead?.classList.add('search-current')
  }

  function unmarkHeads() {
    for (const h of root?.querySelectorAll('.search-hit, .search-current') ?? []) h.classList.remove('search-hit', 'search-current')
  }

  $effect(() => () => close())
</script>

<svelte:window onkeydown={keydown} />

{#if open}
  <div class="search" role="search">
    <input bind:this={input} bind:value={query} onkeydown={inputKey} placeholder={t('search.placeholder')} aria-label={t('search.placeholder')} />
    <span class="count faint">
      {#if query.trim()}
        {matches.length ? t('search.count', { i: current + 1, n: matches.length }) : t('search.none')}
      {/if}
    </span>
    <button class="btn ghost" onclick={() => step(-1)} disabled={!matches.length} title={t('search.previous')}>↑</button>
    <button class="btn ghost" onclick={() => step(1)} disabled={!matches.length} title={t('search.next')}>↓</button>
    <button class="btn ghost" onclick={close} title={t('search.close')}>✕</button>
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
    border: 1px solid var(--border);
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
  .count {
    min-width: 64px;
    font-size: var(--fs-xs);
    text-align: right;
    white-space: nowrap;
  }
</style>

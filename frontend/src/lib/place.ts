import type { Attachment } from 'svelte/attachments'

/** What was at the top of a view: an element across its edge, by the part of it above, or the first one below, by the gap. */
type Spot = { el: Element; above: number } | { el: Element; gap: number }

/** The first child that ends below y; children run down the page. Boxes that take no height, or do not scroll along, are no place to hold on to. */
export function childAt(el: Element, y: number): Element | null {
  const all = el.children
  let i = 0
  // A long list by halves: its rows are one under the other.
  if (all.length > 32) {
    let end = all.length
    while (i < end) {
      const mid = (i + end) >> 1
      if (all[mid].getBoundingClientRect().bottom > y) end = mid
      else i = mid + 1
    }
  }
  for (; i < all.length; i++) {
    const r = all[i].getBoundingClientRect()
    if (r.height && r.bottom > y && ['static', 'relative'].includes(getComputedStyle(all[i]).position)) return all[i]
  }
  return null
}

const holdsText = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue!.trim())

function spotAt(view: Element): Spot | null {
  const top = view.getBoundingClientRect().top
  let el = childAt(view, top)
  while (el) {
    const r = el.getBoundingClientRect()
    if (r.top >= top) return { el, gap: r.top - top }
    const inner = holdsText(el) ? null : childAt(el, top)
    if (!inner) return { el, above: (top - r.top) / r.height }
    el = inner
  }
  return null
}

/**
 * Makes a change to what a view holds, and leaves what is at its top where it
 * is; when the change took that away, what it was in shows from its top.
 */
export async function steady(view: HTMLElement, change: () => unknown) {
  const spot = spotAt(view)
  const at = spot?.el.getBoundingClientRect().top
  await change()
  if (!spot || at === undefined) return
  let el: Element | null = spot.el
  while (el && el !== view && !(el.checkVisibility() && el.getClientRects().length)) el = el.parentElement
  if (!el || el === view) return
  const now = el.getBoundingClientRect().top
  const off = el === spot.el ? now - at : Math.min(0, now - view.getBoundingClientRect().top)
  if (Math.abs(off) >= 1) view.scrollTop += off
}

/**
 * Keeps what is read in a scrolling view where it is when the view's width
 * changes: its text wraps anew, and what is above grows or shrinks. (The
 * browser holds a place of its own, by the top of a block: not the lines
 * read halfway down a long one.)
 */
export class Place {
  private spot: Spot | null = null
  private width: number
  /** the scroll position it set, whose event is not the reader's */
  private own = -1
  /** since the last change of width, until the reader scrolls: what lays out late above does not move them either */
  private holding = false

  constructor(private readonly view: HTMLElement) {
    this.width = view.clientWidth
  }

  /** The view, or what it holds, changed its size: before it is painted, back to where the reader was; not when it follows its end. */
  resized(following = false) {
    const { view, spot } = this
    if (view.clientWidth !== this.width) {
      this.width = view.clientWidth
      this.holding = true
    }
    if (following) {
      this.spot = null
      return
    }
    if (!this.holding || !spot?.el.isConnected) return this.keep()
    const r = spot.el.getBoundingClientRect()
    const off = ('gap' in spot ? r.top - spot.gap : r.top + spot.above * r.height) - view.getBoundingClientRect().top
    if (Math.abs(off) >= 1) view.scrollTop += off
    this.own = view.scrollTop
  }

  /** The view scrolled; whether it was the reader: not it, nor the browser before the change of width was seen here. */
  scrolled(): boolean {
    if (this.view.scrollTop === this.own || this.view.clientWidth !== this.width) return false
    this.own = -1
    this.holding = false
    this.keep()
    return true
  }

  private keep() {
    this.spot = spotAt(this.view)
  }
}

/** Attachment: a scrolling element whose reader keeps their place when its width changes. */
export const keepPlace: Attachment<HTMLElement> = (node) => {
  const place = new Place(node)
  const ro = new ResizeObserver(() => place.resized())
  ro.observe(node)
  const scroll = () => {
    place.scrolled()
  }
  node.addEventListener('scroll', scroll, { passive: true })
  return () => {
    ro.disconnect()
    node.removeEventListener('scroll', scroll)
  }
}

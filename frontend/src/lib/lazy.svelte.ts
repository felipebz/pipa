import { SvelteSet } from 'svelte/reactivity'
import { startsTurn, type Msg } from './transcript'
import { toolLabel, toolSummary } from './tools'

/**
 * Which messages of a long list render in full: those near the view. The
 * others show as plain text (plainText), cheap to lay out and still found by
 * the browser's search. A message renders when it comes within `render` of
 * the view and goes back to text when it leaves `keep`; the gap between the
 * two keeps a message at the edge from flipping on every scroll.
 */
export class LazyList {
  readonly shown = new SvelteSet<string>()
  /** a message that renders wherever it is: the one search shows */
  revealed = $state<string | null>(null)
  private keys = new Map<Element, string>()
  private near?: IntersectionObserver
  private far?: IntersectionObserver

  constructor(
    private render = 1500,
    private keep = 4000,
  ) {}

  /** Starts watching once the scrolling element exists: the margins extend it, not the window. */
  setRoot(root: HTMLElement) {
    this.disconnect()
    this.near = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) this.shown.add(this.keys.get(e.target)!)
      },
      { root, rootMargin: `${this.render}px 0px` },
    )
    this.far = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (!e.isIntersecting) this.shown.delete(this.keys.get(e.target)!)
      },
      { root, rootMargin: `${this.keep}px 0px` },
    )
    for (const el of this.keys.keys()) {
      this.near.observe(el)
      this.far.observe(el)
    }
  }

  /** Watches one message's element; returns what stops it. */
  observe(el: Element, key: string): () => void {
    this.keys.set(el, key)
    this.near?.observe(el)
    this.far?.observe(el)
    return () => {
      this.keys.delete(el)
      this.near?.unobserve(el)
      this.far?.unobserve(el)
      this.shown.delete(key)
    }
  }

  disconnect() {
    this.near?.disconnect()
    this.far?.disconnect()
    this.near = this.far = undefined
  }
}

/**
 * A message as plain text, shown while it is far from the view: its text as
 * written (markdown source) and a line per tool call, as the card heads it.
 * Thinking is left out, as a rendered message shows it folded.
 */
export function plainText(msg: Msg): string {
  if (!Array.isArray(msg.content)) return String(msg.content ?? '')
  const out: string[] = []
  for (const b of msg.content) {
    if (b?.type === 'text' && b.text) out.push(b.text)
    else if (b?.type === 'toolCall') out.push(`${toolLabel(b.name)} ${toolSummary(b.name, b.arguments ?? {})}`)
  }
  return out.join('\n\n')
}

/**
 * A guess of a message's rendered height in pixels, for the space it takes
 * before it is first laid out (contain-intrinsic-size): close enough that
 * the scrollbar of a long conversation does not jump much as it renders.
 * Rows of about 95 characters at prose line height, code a bit tighter;
 * cards by what they open with: an edit its diff, a task its subagents.
 */
export function estimateHeight(msg: Msg): number {
  if (!Array.isArray(msg.content)) return 60
  let h = startsTurn(msg) ? 48 : 16
  for (const b of msg.content) {
    if (b?.type === 'text' && b.text) {
      let code = false
      for (const line of String(b.text).split('\n')) {
        if (line.startsWith('```')) {
          code = !code
          h += code ? 40 : 10
          continue
        }
        h += code ? 20 : 26 * Math.max(1, Math.ceil(line.length / 95))
      }
      h += (String(b.text).match(/```mermaid/g)?.length ?? 0) * 260
      h += (String(b.text).match(/!\[[^\]]*\]\(/g)?.length ?? 0) * 200
    } else if (b?.type === 'toolCall') {
      h += b.name === 'edit' ? 420 : b.name === 'task' ? 120 : 40
    } else if (b?.type === 'image') {
      h += 220
    }
  }
  return Math.round(h)
}

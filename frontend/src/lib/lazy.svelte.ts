import { changeCards, changesOmitted } from './fileChanges'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { startsTurn, type Msg, type ToolRun } from './transcript'
import { cardText } from './tools'
import { SUGGEST } from './suggestions'
import { NOTIFY } from './notices'

/** What brings a message far from the view into it: Ctrl+F, or going to a pinned one. */
type Revealer = 'search' | 'jump'

/**
 * Which messages of a long list render in full: those near the view. The
 * others show as plain text (plainText), cheap to lay out and still found by
 * the browser's search. A message renders when it comes within `render` of
 * the view and goes back to text when it leaves `keep`; the gap between the
 * two keeps a message at the edge from flipping on every scroll.
 */
export class LazyList {
  readonly shown = new SvelteSet<string>()
  /** messages that render wherever they are: the one search shows, and the one gone to */
  private readonly held = new SvelteMap<Revealer, string>()
  private turn = 0
  private readonly keys = new Map<Element, string>()
  private near?: IntersectionObserver
  private far?: IntersectionObserver

  constructor(
    private readonly render = 1500,
    private readonly keep = 4000,
  ) {}

  /**
   * Has a message render wherever it is, in place of the last one `by` had; null
   * lets go of it. What it returns says whether this is still the last message
   * revealed: only then is the view for the caller to move.
   */
  reveal(by: Revealer, key: string | null): () => boolean {
    if (key === null) {
      this.held.delete(by)
      return () => false
    }
    this.held.set(by, key)
    const turn = ++this.turn
    return () => turn === this.turn
  }

  revealed(key: string): boolean {
    for (const k of this.held.values()) if (k === key) return true
    return false
  }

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
export function plainText(msg: Msg, tools: Record<string, ToolRun> = {}, cwd?: string): string {
  if (!Array.isArray(msg.content)) return String(msg.content ?? '')
  const out: string[] = []
  for (const b of msg.content) {
    if (b?.type === 'text' && b.text) out.push(b.text)
    else if (b?.type === 'toolCall') out.push(cardText(tools[b.id], b, cwd))
  }
  return out.join('\n\n')
}

/** The blocks of a reply that show: its text, its tools, and its thinking unless that is hidden. */
export function shownBlocks(content: any, hideThinking: boolean): any[] {
  if (!Array.isArray(content)) return []
  return content.filter((b) => b?.type === 'toolCall' || (b?.type === 'text' && b.text) || (b?.type === 'thinking' && b.thinking && !hideThinking))
}

/**
 * A guess of a message's rendered height in pixels, for the space it takes
 * before it is first laid out (contain-intrinsic-size): close enough that
 * the scrollbar of a long conversation does not jump much as it renders.
 * Rows of about 95 characters at prose line height, code a bit tighter;
 * cards by what they open with: an edit its diff, a task its subagents;
 * tools: the calls, for the cards of the files a command changed.
 * Next to a card a reply has no margin, and a card has 10 pixels to the text
 * in its reply (Message.svelte). At the interface's own size: what sets it scales it.
 */
export function estimateHeight(msg: Msg, hideThinking = false, tools: Record<string, ToolRun> = {}): number {
  if (msg.tan) return 44
  if (!Array.isArray(msg.content)) return 60
  let h = startsTurn(msg) ? 48 : 16
  if (msg.role === 'assistant') {
    const types = shownBlocks(msg.content, hideThinking).map((b) => b.type)
    h = (types[0] === 'toolCall' ? 0 : 10) + (types.at(-1) === 'toolCall' ? 0 : 12)
    h += types.filter((type) => type === 'thinking').length * 30
    h += types.filter((type, i) => i > 0 && [type, types[i - 1]].sort().join() === 'text,toolCall').length * 10
  }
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
      h += b.name === 'edit' ? 420 : b.name === 'task' ? 120 : b.name === SUGGEST ? 64 : b.name === NOTIFY ? 30 + Math.floor(String(b.arguments?.message ?? '').length / 100) * 20 : 32
      h += changeCards(tools[b.id]).length * 32 + (changesOmitted(tools[b.id]) ? 26 : 0)
    } else if (b?.type === 'image') {
      h += 220
    }
  }
  return Math.round(h)
}

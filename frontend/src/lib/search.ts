// Search in a conversation. Matches are found in the conversation's data,
// so a reply far from the view (shown as plain text, see lazy.svelte.ts)
// counts like one on screen; on screen they are marked with the CSS Custom
// Highlight API, which leaves the page's DOM alone.
import type { Msg } from './transcript'
import { contentText } from './format'
import { markdownText } from './markdown'
import { toolLabel, toolSummary } from './tools'
import { Lru } from './lru'

/** One character as search compares it: no case, no accent ("Ç" → "c"); any space is " ". */
function foldChar(ch: string): string {
  if (/\s/.test(ch)) return ' '
  // A letter keeps its base; an astral character (emoji) stays as it is.
  return ch.length === 1 ? ch.normalize('NFD').toLowerCase().charAt(0) : ch
}

/**
 * Text as search compares it: without case or accents, each run of spaces
 * and line breaks one space ("Ação\n  ÉPICA" → "acao epica"). The page puts
 * its own spaces between elements, which this makes no matter.
 */
export function fold(s: string): string {
  let out = ''
  for (const ch of s) {
    const f = foldChar(ch)
    if (f !== ' ' || (out && !out.endsWith(' '))) out += f
  }
  return out
}

const texts = new Lru<string, string>(5000)

/**
 * The text a message shows by default, which search looks in: a reply's
 * text without markdown and its tool cards' heads, a prompt's text, a note.
 * Folded thinking and tool output are left out, as they are not on screen
 * until opened.
 */
export function searchText(msg: Msg): string {
  if (!Array.isArray(msg.content)) return String(msg.content ?? '')
  if (msg.role !== 'assistant') return contentText(msg.content)
  const out: string[] = []
  for (const b of msg.content) {
    if (b?.type === 'text' && b.text) {
      let text = texts.get(b.text)
      if (text === undefined) texts.set(b.text, (text = markdownText(b.text)))
      out.push(text)
    } else if (b?.type === 'toolCall') out.push(`${toolLabel(b.name)} ${toolSummary(b.name, b.arguments ?? {})}`)
  }
  return out.join('\n')
}

/** Where a folded query occurs in folded text, without overlaps. */
export function occurrences(text: string, query: string): number[] {
  const out: number[] = []
  if (!query) return out
  for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) out.push(i)
  return out
}

/** One match: the message it is in and which of its occurrences. */
export interface Match {
  key: string
  index: number
}

/** Every match of query in the messages, in order. */
export function findMatches(messages: Msg[], query: string): Match[] {
  const q = fold(query.trim())
  const out: Match[] = []
  if (!q) return out
  for (const m of messages) {
    const n = occurrences(fold(searchText(m)), q).length
    for (let i = 0; i < n; i++) out.push({ key: m.key, index: i })
  }
  return out
}

/** Parts of a rendered message that are not its text: buttons, labels, open card bodies, folded thinking. */
const SKIP =
  '.code-head, .uactions, .meta, .tool .body, .tool .time, .tool .chev, .tool .st, .tool .intent, .tool .add, .tool .del, details.thinking, .typing'

/**
 * The ranges of a folded query in an element's text, as search counts it:
 * text nodes outside SKIP, folded as one text (fold), so a match may span
 * elements and the page's spacing between them does not count.
 */
export function rangesIn(el: Element, query: string): Range[] {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  })
  // The folded text, and for each of its characters the node and offset it came from.
  let text = ''
  const nodes: Text[] = []
  const offsets: number[] = []
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    let offset = 0
    for (const ch of n.data) {
      const f = foldChar(ch)
      if (f !== ' ' || (text && !text.endsWith(' '))) {
        for (let k = 0; k < f.length; k++) {
          text += f[k]
          nodes.push(n)
          offsets.push(offset + k)
        }
      }
      offset += ch.length
    }
  }
  return occurrences(text, query).map((i) => {
    const r = document.createRange()
    const last = i + query.length - 1
    r.setStart(nodes[i], offsets[i])
    r.setEnd(nodes[last], offsets[last] + 1)
    return r
  })
}

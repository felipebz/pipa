// Search in a conversation. Matches are found in the conversation's data,
// so a reply far from the view (shown as plain text, see lazy.svelte.ts)
// counts like one on screen; on screen they are marked with the CSS Custom
// Highlight API, which leaves the page's DOM alone.
import type { Msg, ToolRun } from './transcript'
import { contentText } from './format'
import { mentionText } from './promptMentions'
import { promptText } from './prompt'
import { markdownText } from './markdown'
import { cardText } from './tools'
import { cardJobs } from './jobs'
import { CONTINUATION } from './goal'
import { t } from './i18n.svelte'
import { readWorkpool } from './workpool'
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
  // Most text is ASCII: lower case and spaces do it, without a look at each character.
  if (/^[\x00-\x7f]*$/.test(s)) return s.toLowerCase().replace(/\s+/g, ' ').replace(/^ /, '')
  let out = ''
  for (const ch of s) {
    const f = foldChar(ch)
    if (f !== ' ' || (out && !out.endsWith(' '))) out += f
  }
  return out
}

const texts = new Lru<string, string>(5000)
const folds = new Lru<string, string>(5000)

/**
 * The text a message shows by default, which search looks in: a reply's
 * text without markdown and its tool cards' heads, a prompt's text, a note.
 * Folded thinking and tool output are left out, as they are not on screen
 * until opened. tools: the conversation's calls, whose cards say how they went;
 * cwd: its folder, which the files a command changed are shown from.
 */
export function searchText(msg: Msg, tools: Record<string, ToolRun> = {}, cwd?: string): string {
  // A divider, and what the conversation does not show at all.
  if (msg.mark || msg.customType === CONTINUATION || (msg.display === false && msg.role === 'custom')) return ''
  if (msg.advisor) return msg.advisor.map((n) => markdownText(n.note)).join('\n')
  // A command: what was typed, and its output as it shows, without markdown.
  if (msg.role === 'command') return [msg.command, markdownText(String(msg.content ?? ''))].filter(Boolean).join('\n')
  // The user's shell command and what it printed, as they are.
  if (msg.shell) return [msg.command, msg.shell.output.trimEnd()].filter(Boolean).join('\n')
  // A /tan: its name and what was asked; its report is folded.
  if (msg.tan) return `${t('tan.name')} ${msg.tan.work}`
  // Finished jobs: the card's lines; what they gave the agent is folded.
  if (msg.jobs) return cardJobs(msg.jobs).map((j) => t('jobs.finished', { name: j.name })).join('\n')
  if (!Array.isArray(msg.content)) return String(msg.content ?? '')
  // A subagent's batch of a workpool: its items, as they show.
  const work = msg.role === 'user' && msg.attribution === 'agent' ? readWorkpool(contentText(msg.content)) : null
  if (work) return work.items.map(markdownText).join('\n')
  if (msg.role === 'user') return promptText(mentionText(contentText(msg.content), msg.mentions))
  if (msg.role !== 'assistant') return contentText(msg.content)
  const out: string[] = []
  for (const b of msg.content) {
    if (b?.type === 'text' && b.text) {
      let text = texts.get(b.text)
      if (text === undefined) {
        text = markdownText(b.text)
        texts.set(b.text, text)
      }
      out.push(text)
    } else if (b?.type === 'toolCall') out.push(cardText(tools[b.id], b, cwd))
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

/**
 * A message's search text, folded. Kept per text: typing a query searches
 * the same messages again and again, and opening the bar prepares them all.
 */
export function foldedText(m: Msg, tools?: Record<string, ToolRun>, cwd?: string): string {
  const text = searchText(m, tools, cwd)
  let folded = folds.get(text)
  if (folded === undefined) {
    folded = fold(text)
    folds.set(text, folded)
  }
  return folded
}

/** Every match of query in the messages, in order. */
export function findMatches(messages: Msg[], query: string, tools?: Record<string, ToolRun>, cwd?: string): Match[] {
  const q = fold(query.trim())
  const out: Match[] = []
  if (!q) return out
  for (const m of messages) {
    const n = occurrences(foldedText(m, tools, cwd), q).length
    for (let i = 0; i < n; i++) out.push({ key: m.key, index: i })
  }
  return out
}

/** A piece of a snippet: text, and whether it is a match. */
export interface SnippetPart {
  text: string
  hit: boolean
}

/**
 * A message's text as a search result shows it: on one line, from a little
 * before the first match of query (`lead` characters) for about `length`
 * characters, cut between words, with "…" where text is left out and every
 * match in it marked. before/after: text was already cut off there.
 */
export function snippet(text: string, query: string, opts: { before?: boolean; after?: boolean; lead?: number; length?: number } = {}): SnippetPart[] {
  const { lead = 40, length = 160 } = opts
  const line = text.replace(/\s+/g, ' ').trim()
  const q = fold(query.trim())
  const { text: folded, map } = foldNode(line, true)
  // Each match as a range of the line.
  const found = q ? occurrences(folded, q).map((i) => [map?.[i] ?? i, (map?.[i + q.length - 1] ?? i + q.length - 1) + 1]) : []
  const [first, firstEnd] = found[0] ?? [0, 0]

  // Words cut short at either end are left out.
  let start = Math.max(0, first - lead)
  if (start > 0 ? line[start - 1] !== ' ' : opts.before) {
    const space = line.indexOf(' ', start)
    if (space >= 0 && space < first) start = space + 1
  }
  let end = Math.max(Math.min(line.length, start + length), firstEnd)
  if (end < line.length ? line[end] !== ' ' : opts.after) {
    const space = line.lastIndexOf(' ', end - 1)
    if (space >= firstEnd && space > start) end = space
  }

  const parts: SnippetPart[] = []
  if (start > 0 || opts.before) parts.push({ text: '…', hit: false })
  let pos = start
  for (const [s, e] of found) {
    if (s < pos || e > end) continue
    if (s > pos) parts.push({ text: line.slice(pos, s), hit: false })
    parts.push({ text: line.slice(s, e), hit: true })
    pos = e
  }
  if (end > pos) parts.push({ text: line.slice(pos, end).trimEnd(), hit: false })
  if (end < line.length || opts.after) parts.push({ text: '…', hit: false })
  return parts
}

/** Parts of a rendered message that are not its text: buttons, labels, open card bodies, thinking (folded or hidden). */
const SKIP =
  '.code-head, .prompt .scheduled, .diagram, .step-mark, .remote-img, .inline-img-failed, .uactions, .meta, .mark, .adv-head, .adv-meta, .btw .from, .sys:not(.job) > summary, .job-facts, .job .sys-body, .tool .sum .vis, .tool .wait, .tool .count, .tool .time, .tool .chev, .tool .st, .tool .intent, .tool .add, .tool .del, .shell .sigil, .shell .facts, .shell .aside, .shell .more, .suggestion .acts, .tan .who, .thinking, .typing, .workpool .label, .workpool .rules'

/**
 * A text node's data folded as fold does, with where each folded character
 * came from (null when nothing moved). leadingSpace: the text before ended
 * with a space, so a space starting this one goes.
 */
function foldNode(data: string, leadingSpace: boolean): { text: string; map: number[] | null } {
  if (/^[\x00-\x7f]*$/.test(data)) {
    const lower = data.toLowerCase()
    if (!/\s\s|[\t\n\r\f\v]/.test(lower) && !(leadingSpace && lower.startsWith(' '))) return { text: lower, map: null }
  }
  let text = ''
  const map: number[] = []
  let space = leadingSpace
  let offset = 0
  for (const ch of data) {
    const f = foldChar(ch)
    if (f !== ' ' || !space) {
      for (let k = 0; k < f.length; k++) {
        text += f[k]
        map.push(offset + k)
      }
      space = f === ' '
    }
    offset += ch.length
  }
  return { text, map }
}

/**
 * The ranges of a folded query in an element's text, as search counts it:
 * text nodes outside SKIP, folded as one text (fold), so a match may span
 * elements and the page's spacing between them does not count. Each node
 * is folded on its own; most need no character map.
 */
export function rangesIn(el: Element, query: string): Range[] {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    // A tool's body is searched only where it holds the command (.searchable); its output and cards are not.
    acceptNode: (n) => {
      const p = n.parentElement
      if (!p || p.closest(SKIP) || (p.closest('.tool .body') && !p.closest('.searchable'))) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const nodes: Text[] = []
  const starts: number[] = []
  const maps: (number[] | null)[] = []
  let text = ''
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const f = foldNode(n.data, text === '' || text.endsWith(' '))
    if (!f.text) continue
    nodes.push(n)
    starts.push(text.length)
    maps.push(f.map)
    text += f.text
  }
  // The node a folded index is in, and the offset in its data.
  const at = (i: number): [Text, number] => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= i) lo = mid
      else hi = mid - 1
    }
    const local = i - starts[lo]
    return [nodes[lo], maps[lo]?.[local] ?? local]
  }
  return occurrences(text, query).map((i) => {
    const r = document.createRange()
    r.setStart(...at(i))
    const [node, offset] = at(i + query.length - 1)
    r.setEnd(node, Math.min(offset + 1, node.data.length))
    return r
  })
}

/** The elements around a match, inside its message, that cut off what sticks out of them (an ellipsis, a scrolling code block). */
function clips(r: Range): HTMLElement[] {
  const out: HTMLElement[] = []
  for (let el = r.startContainer.parentElement; el && !el.matches('.msg'); el = el.parentElement) {
    const s = getComputedStyle(el)
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') out.push(el)
  }
  return out
}

/** A match the page cuts off (the end of a long line, under an ellipsis, past the end of a scrolling block): it is there but not to be seen. */
export function clipped(r: Range): boolean {
  const boxes = [...r.getClientRects()]
  return clips(r).some((el) => {
    const c = el.getBoundingClientRect()
    return boxes.some((b) => b.right > c.right + 1 || b.left < c.left - 1 || b.bottom > c.bottom + 1 || b.top < c.top - 1)
  })
}

/** Scrolls the blocks around a match (a command taller than its box) to show it in the middle; whether any moved. */
export function scrollWithin(r: Range): boolean {
  const b = r.getBoundingClientRect()
  let moved = false
  for (const el of clips(r)) {
    const s = getComputedStyle(el)
    const c = el.getBoundingClientRect()
    if (/auto|scroll/.test(s.overflowY) && (b.top < c.top || b.bottom > c.bottom)) {
      el.scrollTop += b.top - c.top - el.clientHeight / 2 + b.height / 2
      moved = true
    }
    if (/auto|scroll/.test(s.overflowX) && (b.left < c.left || b.right > c.right)) {
      el.scrollLeft += b.left - c.left - el.clientWidth / 2 + b.width / 2
      moved = true
    }
  }
  return moved
}

/** Whether a match has a place on the page to be marked at. */
export function shown(r: Range | undefined): boolean {
  return !!r && !closedAround(r).length && !clipped(r) && [...r.getClientRects()].some((b) => b.width > 0)
}

/** Something closed around a match, which search opens to show it. */
export interface Closed {
  /** what keeps the match out of sight */
  hides: Element
  /** what is told to open (SearchBar), and which of its parts, for tabs */
  opens: HTMLElement
  part?: number
}

/** All that is closed around a match: a card (a command, a folded output), blocks of details, tabs behind another, one in the other too. */
export function closedAround(r: Range | undefined): Closed[] {
  const out: Closed[] = []
  const at = r?.startContainer.parentElement
  const card = at?.closest('.full')?.closest<HTMLElement>('.tool') ?? at?.closest('.shell-body.folded')?.closest<HTMLElement>('.shell')
  if (card) out.push({ hides: card, opens: card })
  for (let el = at ?? null, from: Element | null = null; el && !el.matches('.msg'); from = el, el = el.parentElement) {
    if (el instanceof HTMLDetailsElement && !el.open && !from?.matches('summary')) out.push({ hides: el, opens: el })
    else if (el.hidden && el.matches('[role="tabpanel"]')) {
      const group = el.parentElement!
      out.push({ hides: el, opens: group, part: [...group.querySelectorAll(':scope > [role="tabpanel"]')].indexOf(el) })
    }
  }
  return out
}

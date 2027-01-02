// What the mentions of a prompt show: a sent one's, and those of a queued text.
import { CLOSES, OPENS, addressesIn, isForge, isGit } from './addresses'
import { TRAILING } from './chips'
import { conversationName, cut } from './conversations.svelte'
import { gitName } from './gitRefs.svelte'
import type { Mention } from './modelMentions'

/** What an address shows in a chip: what pipa knows it to be, else omp's label. */
export function addressName(url: string, label?: string): string {
  if (isForge(url)) return `#${url.slice(url.lastIndexOf('/') + 1)}`
  if (!isGit(url)) return conversationName(url, label)
  const name = gitName(url, label)
  // A branch goes by its name, whole.
  return url.startsWith('git://branch/') ? name : cut(name)
}

/** A text omp keeps with the addresses as names, to show it. */
export function withNames(text: string): string {
  let out = ''
  let from = 0
  for (const { start, url } of addressesIn(text)) {
    out += text.slice(from, start) + addressName(url)
    from = start + url.length
  }
  return out + text.slice(from)
}

const shownName = (m: Mention) => (m.url ? addressName(m.url, m.name) : m.name)

/** Whether the token at [start, end) stands on its own there, as omp reads it. */
function standsAlone(text: string, start: number, end: number, address: boolean): boolean {
  const before = text[start - 1]
  const after = text[end]
  return (
    (before === undefined || /\s/.test(before) || (address && OPENS.includes(before))) &&
    (after === undefined || /\s/.test(after) || TRAILING.includes(after) || (address && CLOSES.includes(after)))
  )
}

/** omp's MODEL_MENTION_TAG_RE: a mention as the model reads it, `<MDL id="1" agent="m1" name="…"/>` or the older `<model agent=… name=…/>`. */
const TAG = /<(?:MDL|model)(?:\s+id="[1-9]\d*")?\s+agent="(m\d+)"\s+name="([^"]*)"\/>/g
const ENTITIES: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' }

export type MentionPart = { text: string; mention?: undefined } | { text: string; mention: Mention }

/**
 * A prompt's text in parts, its mentions apart: each ^ token and address omp
 * registered (mentions, in order) and each mention tag.
 */
export function mentionParts(text: string, mentions: Mention[] | undefined): MentionPart[] {
  const found: { start: number; end: number; mention: Mention }[] = []
  if (mentions?.length) {
    let from = 0
    for (const m of mentions) {
      const token = m.url ?? `^${m.selector}`
      for (let i = text.indexOf(token, from); i >= 0; i = text.indexOf(token, i + 1)) {
        if (standsAlone(text, i, i + token.length, !!m.url)) {
          found.push({ start: i, end: i + token.length, mention: m })
          from = i + token.length
          break
        }
      }
    }
  }
  if (text.includes('<')) {
    for (const t of text.matchAll(TAG)) {
      const name = t[2].replace(/&(?:amp|quot|apos|lt|gt);/g, (e) => ENTITIES[e])
      found.push({ start: t.index, end: t.index + t[0].length, mention: { name, agent: t[1] } })
    }
    found.sort((a, b) => a.start - b.start)
  }
  if (!found.length) return [{ text }]
  const parts: MentionPart[] = []
  let at = 0
  for (const f of found) {
    if (f.start < at) continue
    if (f.start > at) parts.push({ text: text.slice(at, f.start) })
    parts.push({ text: shownName(f.mention), mention: f.mention })
    at = f.end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}

/** A prompt's text with its mentions as their names. */
export function mentionText(text: string, mentions: Mention[] | undefined): string {
  if (!mentions?.length && !text.includes('<')) return text
  return mentionParts(text, mentions)
    .map((p) => p.text)
    .join('')
}

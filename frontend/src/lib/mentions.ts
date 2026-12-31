// @ mentions in the composer, by omp's rules (utils/file-mentions.ts): an @ at the
// start or after whitespace or one of ([{<"'` opens a mention; a path with spaces
// goes in quotes, and omp strips leading ([{<"'` and trailing )]}>.,;:!?"'` from an
// unquoted one. Conversations and git's are offered there too, and go in as chips (lib/chips.ts).
import type { SessionSummary } from './bridge'
import { conversations, fullTitle } from './conversations.svelte'
import { samePath } from './paths'
import { fold } from './search'
import { inFolder, type SessionPlace } from './sessionFamily.svelte'

const BOUNDARY = /[\s([{<"'`]/
const LEADING = /^[`"'([{<]/
const TRAILING = /[)\]}>.,;:!?"'`]$/

/** The mention the caret is in: where its @ is, how far it runs, and what was typed after the @. */
export interface MentionToken {
  /** index of the @ */
  start: number
  /** end of the mention, past the caret when it is in the middle of one */
  end: number
  /** what was typed so far, without its quote or prefix */
  query: string
  /** the quote the path opened with, if any */
  quote: '"' | "'" | ''
  /** the kind its prefix asks for */
  kind?: TitledKind
}

/** The kinds of mention looked for by title, spaces and all, each with omp's prefix for it alone. */
export type TitledKind = 'chats' | 'git'
const PREFIXES: Record<TitledKind, string> = { chats: 'chat:', git: 'git:' }
/** How many conversations are listed. */
const MAX_CHATS = 20

/** The mention at the caret. One with the prefix of one of kinds goes on over spaces; with spaces, any does, for a list of titles. */
export function mentionAt(text: string, caret: number, kinds: readonly TitledKind[] = [], spaces = false): MentionToken | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const at = text.lastIndexOf('@', caret - 1)
  if (at < lineStart) return null
  if (at > 0 && !BOUNDARY.test(text[at - 1])) return null
  const typed = text.slice(at + 1, caret)
  const q = typed[0]
  if (q === '"' || q === "'") {
    const query = typed.slice(1)
    if (query.includes(q)) return null
    const close = text.indexOf(q, caret)
    const newline = text.indexOf('\n', caret)
    const end = close >= 0 && (newline < 0 || close < newline) ? close + 1 : caret
    return { start: at, end, query, quote: q }
  }
  const kind = kinds.find((k) => typed.startsWith(PREFIXES[k]))
  if ((spaces || kind ? /@/ : /[\s@]/).test(typed)) return null
  let end = caret
  while (end < text.length && !/\s/.test(text[end])) end++
  return kind ? { start: at, end, query: typed.slice(PREFIXES[kind].length), quote: '', kind } : { start: at, end, query: typed, quote: '' }
}

/** Whether the path goes in quotes: omp would read it wrong without them, or it is absolute, as an attached file's is (lib/files.ts). */
function needsQuotes(path: string): boolean {
  return /[\s@]/.test(path) || LEADING.test(path) || TRAILING.test(path) || /^(?:\/|[A-Za-z]:\/)/.test(path)
}

/**
 * Text and caret after choosing path for the mention at token. A file ends the
 * mention with a space. A folder keeps it open, the caret after its slash (inside
 * the quotes, when it needs them), so the next choice is a path inside it.
 */
export function insertMention(text: string, token: MentionToken, path: string, dir: boolean): { text: string; caret: number } {
  const full = dir ? `${path}/` : path
  // A path already in quotes stays in them.
  const fitting = path.includes('"') ? "'" : '"'
  const quote = token.quote || (needsQuotes(path) ? fitting : '')
  const head = `@${quote}${full}`
  const tail = quote || ''
  const after = text.slice(token.end)
  if (dir) {
    return { text: text.slice(0, token.start) + head + tail + after, caret: token.start + head.length }
  }
  const space = after.startsWith(' ') || after.startsWith('\n') ? '' : ' '
  const inserted = head + tail + space
  return { text: text.slice(0, token.start) + inserted + after, caret: token.start + inserted.length }
}

/** Whether the mention goes over spaces without quotes, as a path cannot. */
export const spaced = (token: MentionToken) => !token.quote && /\s/.test(token.query)

/** Text and caret with the mention at the caret without its prefix; as a path, in quotes when it has spaces. */
export function withoutPrefix(text: string, token: MentionToken, caret: number, path: boolean): { text: string; caret: number } {
  const quote = path && spaced(token) ? '"' : ''
  const head = `${text.slice(0, token.start)}@${quote}${token.query}`
  return { text: head + text.slice(caret, token.end) + quote + text.slice(token.end), caret: head.length }
}

/**
 * The conversations to offer for a mention, the newest first: those of the
 * tab's folder and profile, but for its own, whose title has every word typed.
 * total: how many there are, past the ones listed too.
 */
export function chatsFor(token: MentionToken, place: SessionPlace, own: { id: string; file: string }): { list: SessionSummary[]; total: number } {
  const words = fold(token.query).split(' ').filter(Boolean)
  const isOwn = (s: SessionSummary) => s.id === own.id || [s.file, ...(s.family ?? [])].some((f) => samePath(f, own.file))
  // The list is by date already.
  const all = conversations().filter((s) => {
    if ((s.profile ?? '') !== place.profile || !inFolder(s, place) || isOwn(s)) return false
    const title = fold(fullTitle(s))
    return title && words.every((w) => title.includes(w))
  })
  return { list: all.slice(0, MAX_CHATS), total: all.length }
}

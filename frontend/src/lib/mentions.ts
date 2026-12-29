// @ mentions in the composer, by omp's rules (utils/file-mentions.ts): an @ at the
// start or after whitespace or one of ([{<"'` opens a mention; a path with spaces
// goes in quotes, and omp strips leading ([{<"'` and trailing )]}>.,;:!?"'` from an
// unquoted one.

const BOUNDARY = /[\s([{<"'`]/
const LEADING = /^[`"'([{<]/
const TRAILING = /[)\]}>.,;:!?"'`]$/

/** The mention the caret is in: where its @ is, how far it runs, and what was typed after the @. */
export interface MentionToken {
  /** index of the @ */
  start: number
  /** end of the mention, past the caret when it is in the middle of one */
  end: number
  /** the path typed so far, without its quote */
  query: string
  /** the quote the path opened with, if any */
  quote: '"' | "'" | ''
}

export function mentionAt(text: string, caret: number): MentionToken | null {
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
  if (/[\s@]/.test(typed)) return null
  let end = caret
  while (end < text.length && !/\s/.test(text[end])) end++
  return { start: at, end, query: typed, quote: '' }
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

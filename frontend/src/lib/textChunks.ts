// A text in pieces a page can lay out one at a time: 5 MB of it at once, with an
// element per line, takes seconds.

/** Lines that lay out together. */
export interface TextChunk {
  /** the number of its first line */
  first: number
  /** each line, with its line break */
  rows: string[]
  /** goes on with the line the chunk before began */
  goesOn: boolean
}

export interface SplitText {
  chunks: TextChunk[]
  lines: number
}

const MAX_ROWS = 400
const MAX_CHARS = 60_000
/** A longer line is cut in chunks of its own: a word this long takes the engines time to wrap. */
const MAX_LINE = 20_000

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff

/** Splits a text; the rows, one after the other, are the text again, with \n for its line breaks. */
export function splitText(raw: string): SplitText {
  const text = raw.replace(/\r\n?/g, '\n')
  const chunks: TextChunk[] = []
  let first = 1
  let rows: string[] = []
  let size = 0
  const flush = () => {
    if (!rows.length) return
    chunks.push({ first, rows, goesOn: false })
    first += rows.length
    rows = []
    size = 0
  }
  for (let at = 0; at < text.length; ) {
    const br = text.indexOf('\n', at)
    const end = br < 0 ? text.length : br + 1
    if (end - at > MAX_LINE + 1) {
      flush()
      for (let goesOn = false; at < end; goesOn = true) {
        let to = end - at <= MAX_LINE + 1 ? end : at + MAX_LINE
        if (to < end && isHighSurrogate(text.charCodeAt(to - 1))) to--
        chunks.push({ first, rows: [text.slice(at, to)], goesOn })
        at = to
      }
      first++
      continue
    }
    if (rows.length === MAX_ROWS || size + end - at > MAX_CHARS) flush()
    rows.push(text.slice(at, end))
    size += end - at
    at = end
  }
  flush()
  return { chunks, lines: first - 1 }
}

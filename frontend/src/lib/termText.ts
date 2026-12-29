import { ansiSpans, type AnsiSpan } from './ansi'

/** A piece of a line of terminal text: its look, and the link it is when it is one. */
export interface TermPart extends AnsiSpan {
  url?: string
}

const URL = /https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g

/**
 * Terminal text as lines of parts: its ANSI colors kept, web addresses made
 * links, a carriage return over what its line held. The last line has no
 * newline yet: it is where the cursor is, a prompt.
 */
export function termLines(text: string): TermPart[][] {
  return text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((line) => {
      const over = line.lastIndexOf('\r')
      const shown = over >= 0 ? line.slice(over + 1) : line
      return ansiSpans(shown).flatMap((span) => linked(span))
    })
}

function linked(span: AnsiSpan): TermPart[] {
  const parts: TermPart[] = []
  let at = 0
  for (const m of span.text.matchAll(URL)) {
    if (m.index > at) parts.push({ ...span, text: span.text.slice(at, m.index) })
    parts.push({ ...span, text: m[0], url: m[0] })
    at = m.index + m[0].length
  }
  if (at < span.text.length) parts.push({ ...span, text: span.text.slice(at) })
  return parts
}

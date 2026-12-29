// How a prompt shows: as the user typed it, except fenced code blocks and
// `inline code`, which show as code. The rest of Markdown stays literal, so
// `foo_bar`, `#123` or `<T>` read as written: that is what the model got.

export type PromptPart =
  | { kind: 'text'; text: string }
  /** `like this` */
  | { kind: 'inline'; text: string }
  /** a fenced block, with the first word of its info string */
  | { kind: 'code'; text: string; lang: string }

const OPEN = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\n]*)$/

/**
 * A prompt in parts. A fence needs its closing line (same character, at
 * least as long) to be code; one left open is text, as the user may be
 * quoting a fence.
 */
export function promptParts(text: string): PromptPart[] {
  const parts: PromptPart[] = []
  const lines = text.split('\n')
  let plain: string[] = []
  const flush = () => {
    if (plain.length) inlineParts(plain.join('\n'), parts)
    plain = []
  }
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN.exec(lines[i])
    // A backtick fence's info string cannot hold a backtick.
    if (open && !(open[1].startsWith('`') && open[2].includes('`'))) {
      const fence = open[1]
      const close = new RegExp(String.raw`^ {0,3}${fence.startsWith('`') ? '`' : '~'}{${fence.length},}[ \t]*$`)
      const end = lines.findIndex((l, j) => j > i && close.test(l))
      if (end > 0) {
        flush()
        parts.push({ kind: 'code', text: lines.slice(i + 1, end).join('\n'), lang: open[2].trim().split(/\s+/)[0] ?? '' })
        i = end
        continue
      }
    }
    plain.push(lines[i])
  }
  flush()
  return parts
}

/** `code` within a line, as CommonMark reads it: the same run of backticks closes it. */
const INLINE = /(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g

function inlineParts(text: string, out: PromptPart[]) {
  let at = 0
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push({ kind: 'text', text: text.slice(at, m.index) })
    // One space on each side pads a span that starts or ends with a backtick.
    const body = m[2]
    out.push({ kind: 'inline', text: body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && body.trim() ? body.slice(1, -1) : body })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) })
}

/** The text a prompt shows, without fences or backticks: what search looks in. */
export function promptText(text: string): string {
  return promptParts(text)
    .map((p) => (p.kind === 'code' ? `\n${p.text}\n` : p.text))
    .join('')
}

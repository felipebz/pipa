/** A run of text with the look its ANSI codes gave it. */
export interface AnsiSpan {
  text: string
  /** one of the basic colors, by name; bright ones count as the plain one */
  color?: AnsiColor
  bold?: boolean
  dim?: boolean
}

export type AnsiColor = 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'

const COLORS: AnsiColor[] = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']

// Escape sequences: CSI (ESC [ … final byte), OSC (ESC ] … BEL or ESC \, as in
// hyperlinks), a character set (ESC ( B) and any other two-byte one. The CSI
// ones ending in m set colors.
const ESCAPES = /\x1b\[([0-9;:?]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_]/g

/**
 * Splits a line an extension wrote for the terminal into what it shows: the
 * basic colors, bold and dim kept; every other escape (256 and true colors,
 * backgrounds, cursor moves, links) dropped, so no code shows as text.
 */
export function ansiSpans(line: string): AnsiSpan[] {
  const out: AnsiSpan[] = []
  let style: Omit<AnsiSpan, 'text'> = {}
  let at = 0
  const push = (text: string) => {
    if (!text) return
    const last = out.at(-1)
    if (last && last.color === style.color && !!last.bold === !!style.bold && !!last.dim === !!style.dim) last.text += text
    else out.push({ text, ...style })
  }
  for (const m of line.matchAll(ESCAPES)) {
    push(line.slice(at, m.index))
    at = m.index + m[0].length
    if (m[2] === 'm') style = sgr(m[1], style)
  }
  push(line.slice(at))
  // Other control characters (a stray ESC, a bell) show as nothing.
  for (const s of out) s.text = s.text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
  return out.filter((s) => s.text)
}

/** Applies one SGR sequence's parameters to a style. */
function sgr(params: string, style: Omit<AnsiSpan, 'text'>): Omit<AnsiSpan, 'text'> {
  const next = { ...style }
  const codes = params === '' ? [0] : params.split(/[;:]/).map(Number)
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]
    if (c === 0) {
      delete next.color
      delete next.bold
      delete next.dim
    } else if (c === 1) next.bold = true
    else if (c === 2) next.dim = true
    else if (c === 22) {
      delete next.bold
      delete next.dim
    } else if (c >= 30 && c <= 37) next.color = COLORS[c - 30]
    else if (c >= 90 && c <= 97) next.color = COLORS[c - 90]
    else if (c === 39) delete next.color
    // 256 and true colors: their parameters are skipped, the color left as it was.
    else if (c === 38 || c === 48) i += codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0
  }
  return next
}

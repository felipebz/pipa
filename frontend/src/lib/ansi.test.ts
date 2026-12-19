import { describe, expect, it } from 'vitest'
import { ansiSpans } from './ansi'

describe('a line an extension wrote for the terminal', () => {
  it('keeps the basic colors, bold and dim, bright ones as the plain color', () => {
    expect(ansiSpans('\x1b[32m✓ ok\x1b[0m · \x1b[1;91mfail\x1b[22m now\x1b[39m')).toEqual([
      { text: '✓ ok', color: 'green' },
      { text: ' · ' },
      { text: 'fail', color: 'red', bold: true },
      { text: ' now', color: 'red' },
    ])
    expect(ansiSpans('\x1b[2mquiet\x1b[m loud')).toEqual([{ text: 'quiet', dim: true }, { text: ' loud' }])
  })

  it('drops every other escape, showing none of it: 256 and true colors, backgrounds, cursor moves, links, stray bytes', () => {
    const line = '\x1b[38;5;208mor\x1b[38;2;10;20;30mange\x1b[48;5;1m bg\x1b[0m\x1b[2K\x1b[1G \x1b]8;;https://x.test\x07link\x1b]8;;\x07\x07 \x1b(Bend\x1b'
    const spans = ansiSpans(line)
    expect(spans.map((s) => s.text).join('')).toBe('orange bg link end')
    expect(spans.every((s) => !s.color)).toBe(true)
    // A 256 color's index is not read as a basic color.
    expect(ansiSpans('\x1b[38;5;31mx')).toEqual([{ text: 'x' }])
  })

  it('without codes is one plain run', () => {
    expect(ansiSpans('plain text')).toEqual([{ text: 'plain text' }])
    expect(ansiSpans('')).toEqual([])
  })
})

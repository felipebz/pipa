import { describe, expect, it } from 'vitest'
import { splitText } from './textChunks'

const whole = (text: string) => splitText(text).chunks.flatMap((c) => c.rows).join('')

describe('splitText', () => {
  it('counts lines as an editor does, but for the one after the last line break', () => {
    expect(splitText('a\nb\n').lines).toBe(2)
    expect(splitText('a\nb').lines).toBe(2)
    expect(splitText('\n\n').lines).toBe(2)
    expect(splitText('').lines).toBe(0)
  })

  it('reads every kind of line break', () => {
    expect(splitText('a\r\nb\rc\nd').chunks[0].rows).toEqual(['a\n', 'b\n', 'c\n', 'd'])
  })

  it('keeps the number of the first line of each chunk, and the text whole', () => {
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n')
    const { chunks, lines } = splitText(text)
    expect(lines).toBe(1000)
    expect(chunks.map((c) => c.first)).toEqual([1, 401, 801])
    for (const c of chunks) expect(c.rows[0]).toBe(`line ${c.first}\n`)
    expect(whole(text)).toBe(text)
  })

  it('cuts a very long line in chunks that count as one line', () => {
    const text = `a\n${'x'.repeat(45_000)}\nb\n`
    const { chunks, lines } = splitText(text)
    expect(lines).toBe(3)
    expect(chunks.map((c) => [c.first, c.goesOn, c.rows.length])).toEqual([
      [1, false, 1],
      [2, false, 1],
      [2, true, 1],
      [2, true, 1],
      [3, false, 1],
    ])
    expect(Math.max(...chunks.map((c) => c.rows[0].length))).toBeLessThanOrEqual(20_001)
    expect(whole(text)).toBe(text)
  })

  it('never cuts a character in two', () => {
    const text = 'x' + '😀'.repeat(20_000)
    const { chunks } = splitText(text)
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(c.rows[0].isWellFormed()).toBe(true)
    expect(whole(text)).toBe(text)
  })
})

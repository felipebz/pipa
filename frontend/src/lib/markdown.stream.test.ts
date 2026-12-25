// A reply as it streams: each version renders from the one before, and must show what the whole text would.
import { describe, expect, test, vi } from 'vitest'

vi.mock('./bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string, p?: object) => key + (p ? JSON.stringify(p) : ''), tn: (key: string) => key, i18n: { locale: 'en' } }))

// Without a page there is nothing to sanitize with; markdown.browser.test.ts has the sanitizer.
vi.stubGlobal('window', {})
vi.mock('dompurify', () => ({ default: () => ({ setConfig() {}, sanitize: (html: string) => html }) }))

import { Lru } from './lru'
import { markdownHtml, renderMarkdown, type Rendered } from './markdown'
import { PIECES } from './__fixtures__/markdownPieces'

function random(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
}

/** Streams the text in pieces of up to `most` characters, checking each version. */
function stream(text: string, next: () => number, most: number, breaks = false) {
  let last: Rendered | undefined
  for (let at = 0; at < text.length; ) {
    at = Math.min(text.length, at + 1 + Math.floor(next() * most))
    last = renderMarkdown(text.slice(0, at), breaks, last)
    expect(last.blocks.join(''), JSON.stringify(text.slice(0, at))).toBe(markdownHtml(text.slice(0, at), breaks))
  }
}

describe('a reply streaming shows what its whole text would', () => {
  test('character by character, each construct after another', () => {
    for (let i = 0; i < PIECES.length; i++) stream(PIECES[i] + PIECES[(i + 7) % PIECES.length], () => 0, 1)
  })

  test('in pieces of any size, in any order', () => {
    const next = random(42)
    for (let run = 0; run < 60; run++) {
      const text = Array.from({ length: 8 }, () => PIECES[Math.floor(next() * PIECES.length)]).join('')
      stream(text, next, 24, run % 2 === 1)
    }
  })

  test('a definition at the end makes links of what came before', () => {
    stream('See [the docs] and [x][1].\n\n## Part\n\ntext\n\nmore\n\n[the docs]: https://a.example\n[1]: src/app.go "Title"\n\nand [the docs] again.\n', () => 0, 1)
  })
})

test('a text that only grew keeps the blocks it had, and one that did not starts over', () => {
  const first = renderMarkdown('# One\n\ntwo\n\nthree\n\nfou')
  const more = renderMarkdown('# One\n\ntwo\n\nthree\n\nfour', false, first)
  expect(more.blocks).toHaveLength(4)
  expect(more.blocks[1]).toBe(first.blocks[1])
  expect(renderMarkdown('# Two\n\ntwo', false, more).blocks).toEqual(['<h1>Two</h1>\n', '<p>two</p>\n'])
  // Line breaks are part of how a text renders: another way of it is not the same text grown.
  const plain = renderMarkdown('a\nb\n\nc\n\nd')
  expect(renderMarkdown('a\nb\n\nc\n\nd!', true, plain).blocks[0]).toBe('<p>a<br>b</p>\n')
})

test.each(['plain', 'with a link: [x][1]\n\n[1]: https://a.example\n'])('a reply that streamed leaves one render of it in memory, not one per version: %s', (head) => {
  const kept = vi.spyOn(Lru.prototype, 'set')
  const dropped = vi.spyOn(Lru.prototype, 'delete')
  let last: Rendered | undefined
  for (let n = 1; n <= 50; n++) last = renderMarkdown(`${head}\n\nkept or not ` + 'word '.repeat(n), false, last)
  expect(kept).toHaveBeenCalledTimes(50)
  expect(dropped).toHaveBeenCalledTimes(49)
})

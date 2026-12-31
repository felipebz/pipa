// @vitest-environment happy-dom
// Text of a model or a command, made to have a regular expression try again at every character: with time that
// grows with the square of its length, each of these would freeze the window for a second or more.
import { expect, test, vi } from 'vitest'
import { addressesIn } from './addresses'
import { foldersLeft } from './changes'
import { goalLine } from './context'
import { findFileRefs, parseFileRef } from './filerefs'
import { renderMarkdown } from './markdown'
import { editPaths, editPreview, pathListing, selectorLine } from './tools'

vi.mock('./bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, i18n: { locale: 'en' }, has: () => false }))

const long = (s: string) => s.repeat(60_000)

test.each<[string, () => unknown]>([
  ['an <img> with a long name in it', () => renderMarkdown(`<img ${long('a')}>`)],
  ['a long fence in a block', () => renderMarkdown(`::: note\n${long('~')}\u2028\n:::`)],
  ['a long extension in output', () => findFileRefs(`.${long('a')}-:12`)],
  ['a long extension in inline code', () => parseFileRef(`.${long('a')}-`)],
  ['a folder heading of spaces', () => pathListing(`#${long(' ')}\r`)],
  ['a match row of spaces', () => pathListing(`# a/\n## b.ts\n${long(' ')}x`)],
  ['an edited path with spaces', () => editPaths({ input: `*** Add File: a${long(' ')}x` })],
  ['an edit operation with spaces', () => editPreview(`@@:open${long(' ')}x\r`)],
  ['a long line number', () => selectorLine(`a:${long('1')}x`)],
  ['a folder with many slashes', () => foldersLeft({ messages: [{ mark: { kind: 'move', from: `${long('/')}x`, to: '/' } }] } as any)],
  ['an address with much punctuation in it', () => addressesIn(`git://diff/${long(',')}x`)],
  ['an objective with a heading of spaces', () => goalLine(`# ${long(' ')}\u2028x`)],
])('%s takes no time', (_, run) => {
  const start = performance.now()
  run()
  expect(performance.now() - start).toBeLessThan(400)
})

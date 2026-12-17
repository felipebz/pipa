import { describe, expect, it } from 'vitest'
import { insertMention, mentionAt } from './mentions'

/** Text with | marking the caret. */
function at(marked: string) {
  const caret = marked.indexOf('|')
  const text = marked.replace('|', '')
  return { text, caret, token: mentionAt(text, caret) }
}

/** Chooses path for the mention at the caret; returns the result with | at the new caret. */
function choose(marked: string, path: string, dir = false) {
  const { text, token } = at(marked)
  if (!token) throw new Error(`no mention in ${marked}`)
  const r = insertMention(text, token, path, dir)
  return r.text.slice(0, r.caret) + '|' + r.text.slice(r.caret)
}

describe('mentionAt', () => {
  it('finds a mention at the start, after a space and after an opening bracket or quote', () => {
    expect(at('@sr|').token).toMatchObject({ start: 0, query: 'sr', quote: '' })
    expect(at('look at @src/a|').token).toMatchObject({ start: 8, query: 'src/a' })
    expect(at('(@ma|').token).toMatchObject({ start: 1, query: 'ma' })
    expect(at('@|').token).toMatchObject({ query: '' })
  })

  it('is not a mention inside a word, after a space in it or on another line', () => {
    expect(at('me@exa|').token).toBeNull()
    expect(at('@src done|').token).toBeNull()
    expect(at('@src\nnext|').token).toBeNull()
    expect(at('no mention|').token).toBeNull()
  })

  it('reads a quoted path with spaces until its closing quote', () => {
    expect(at('see @"my no|').token).toMatchObject({ start: 4, query: 'my no', quote: '"' })
    expect(at("@'a b|").token).toMatchObject({ query: 'a b', quote: "'" })
    expect(at('@"done" now|').token).toBeNull()
  })
})

describe('insertMention', () => {
  it('inserts a file and a space, in the middle of the text too', () => {
    expect(choose('read @ma| please', 'main.go')).toBe('read @main.go| please')
    expect(choose('@ma|', 'main.go')).toBe('@main.go |')
    expect(choose('@ma|in.go next', 'cmd/main.go')).toBe('@cmd/main.go| next')
  })

  it('quotes paths omp would read wrong unquoted', () => {
    expect(choose('@my|', 'docs/my notes.md')).toBe('@"docs/my notes.md" |')
    expect(choose('@ve|', 'version(1)')).toBe('@"version(1)" |')
    expect(choose('@sa|', 'say "hi".txt')).toBe(`@'say "hi".txt' |`)
    expect(choose('@"my|"', 'docs/my notes.md')).toBe('@"docs/my notes.md" |')
  })

  it('keeps a folder open with the caret after its slash', () => {
    expect(choose('@sr|', 'src', true)).toBe('@src/|')
    expect(choose('@doc|', 'my docs', true)).toBe('@"my docs/|"')
    // the next choice, inside it, closes the quotes
    expect(choose('@"my docs/|"', 'my docs/a b.md')).toBe('@"my docs/a b.md" |')
  })
})

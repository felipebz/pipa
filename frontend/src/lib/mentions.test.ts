// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SessionSummary } from './bridge'
import { setConversations } from './conversations.svelte'
import { mention } from './files'
import { chatsFor, insertMention, mentionAt, withoutPrefix } from './mentions'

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

  // An added folder's: whole, and in quotes, as an attached file's mention (lib/files.ts).
  it('puts an absolute path in quotes, whatever is in it, and keeps a folder of it open', () => {
    expect(choose('see @a|', '/srv/lib/a.go')).toBe(`see ${mention('/srv/lib/a.go')} |`)
    expect(choose('@no|', '/srv/my lib/notes.md')).toBe(`${mention('/srv/my lib/notes.md')} |`)
    expect(choose('@sa|', '/srv/say "hi".txt')).toBe(`${mention('/srv/say "hi".txt')} |`)
    expect(choose('@a|', 'C:/src/my lib/a.cs')).toBe('@"C:/src/my lib/a.cs" |')
    expect(choose('@sr|', '/srv/my lib/src', true)).toBe('@"/srv/my lib/src/|"')
    expect(choose('@"/srv/my lib/src/|"', '/srv/my lib/src/a.go')).toBe('@"/srv/my lib/src/a.go" |')
  })

  it('keeps a folder open with the caret after its slash', () => {
    expect(choose('@sr|', 'src', true)).toBe('@src/|')
    expect(choose('@doc|', 'my docs', true)).toBe('@"my docs/|"')
    // the next choice, inside it, closes the quotes
    expect(choose('@"my docs/|"', 'my docs/a b.md')).toBe('@"my docs/a b.md" |')
  })
})

describe('conversations offered for a mention', () => {
  const conv = (id: string, more = {}) => ({ id, file: `/s/w/2026_${id}.jsonl`, cwd: '/w', title: '', preview: '', profile: '', modified: '2026-01-01T00:00:00Z', ...more }) as unknown as SessionSummary
  const KINDS = ['chats', 'git'] as const
  const place = { cwd: '/w', bucket: '/s/w', profile: '' }
  const own = { id: 'own', file: '/s/w/2026_own.jsonl' }
  const ids = (typed: string, from = own) => chatsFor(mentionAt(typed, typed.length, KINDS)!, place, from).list.map((s) => s.id)
  beforeEach(() =>
    setConversations([
      conv('own', { title: 'Parser, this one' }),
      conv('a', { title: 'Fix the parser' }),
      conv('b', { preview: 'Ação do parser em lote' }),
      conv('elsewhere', { title: 'Parser elsewhere', cwd: '/other', file: '/s/other/2026_elsewhere.jsonl' }),
      conv('work', { title: 'Parser at work', profile: 'work' }),
      conv('c', { title: 'Parser tests' }),
      conv('d', { title: 'Parser docs' }),
      conv('unnamed'),
    ]),
  )
  afterEach(() => setConversations([]))

  it('by the words of the title or of the first message, without case or accents', () => {
    expect(ids('see @PARSER')).toEqual(['a', 'b', 'c', 'd'])
    expect(ids('see @acao')).toEqual(['b'])
    expect(ids('see @nothing')).toEqual([])
    expect(ids('see @')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('all of the folder and profile but the own one after @chat:, the newest first, and filtered over spaces', () => {
    expect(ids('@chat:')).toEqual(['a', 'b', 'c', 'd'])
    expect(ids('@chat:parser the')).toEqual(['a'])
    // A row that has the own conversation folded into it is the own one.
    setConversations([conv('newer', { title: 'Parser', family: [own.file] }), conv('a', { title: 'Parser' })])
    expect(ids('@chat:')).toEqual(['a'])
  })

  it('twenty at most, and how many there are', () => {
    setConversations(Array.from({ length: 30 }, (_, i) => conv(`n${i}`, { title: 'Parser' })))
    const r = chatsFor(mentionAt('@pars', 5, KINDS)!, place, own)
    expect([r.list.length, r.total]).toEqual([20, 30])
  })

  it('goes over spaces where titles are looked for', () => {
    expect(mentionAt('see @the parser', 15)).toBeNull()
    expect(mentionAt('see @the parser', 15, KINDS, true)).toEqual({ start: 4, end: 15, query: 'the parser', quote: '' })
    expect(ids('@chat:the parser')).toEqual(['a'])
  })

  it('the prefix goes and leaves one mention, in quotes when it has spaces', () => {
    const out = (text: string, caret: number, path = true) => {
      const r = withoutPrefix(text, mentionAt(text, caret, KINDS)!, caret, path)
      return r.text.slice(0, r.caret) + '|' + r.text.slice(r.caret)
    }
    expect(out('see @chat: now', 10)).toBe('see @| now')
    expect(out('see @chat:parser now', 13)).toBe('see @par|ser now')
    expect(out('see @chat:the parser', 20)).toBe('see @"the parser|"')
    expect(out('see @chat:the parser', 20, false)).toBe('see @the parser|')
    expect(out('see @git:the parser', 19)).toBe('see @"the parser|"')
  })

  it('@chat: is a path like any other where conversations are not offered', () => {
    expect(mentionAt('@chat:a b', 9)).toBeNull()
    expect(mentionAt('@chat:a b', 9, KINDS)).toEqual({ start: 0, end: 9, query: 'a b', quote: '', kind: 'chats' })
    expect(mentionAt('@src/a b', 8, KINDS)).toBeNull()
  })
})

import { describe, expect, test, vi } from 'vitest'
import { findMatches, fold, occurrences, searchText, snippet, type SnippetPart } from './search'
import type { Msg } from './transcript'

vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, has: () => true, i18n: { locale: 'en' } }))

const reply = (...content: unknown[]): Msg => ({ key: `a${content.length}`, role: 'assistant', streaming: false, content })

describe('search', () => {
  test('folds case, accents and runs of spaces', () => {
    expect(fold('Ação\n  ÉPICA')).toBe('acao epica')
    expect(fold('Edit  pkg/a.go')).toBe(fold('Edit pkg/a.go'))
    expect(fold('İstanbul')).toHaveLength('İstanbul'.length)
    const s = 'x 😀 Ç'
    expect(fold(s)).toHaveLength(s.length)
    expect(fold(s).slice(-1)).toBe('c')
  })

  test('looks in what a reply shows: text without markdown, card heads; not thinking or tool output', () => {
    const msg = reply(
      { type: 'thinking', thinking: 'hidden plan' },
      { type: 'text', text: '## Título\n\nUse **`go test`** and [the docs](https://x.dev).\n\n- one\n- two\n\n| a | b |\n|---|---|\n| c | d |\n\n![logo](logo.png)\n\n```go\nfunc main() {}\n```' },
      { type: 'toolCall', id: 't', name: 'bash', arguments: { command: 'make build' } },
    )
    const text = searchText(msg)
    expect(text).toContain('Título\n')
    expect(text).toContain('Use go test and the docs.')
    expect(text).toContain('one\ntwo\n')
    expect(text).toContain('func main() {}')
    expect(text).toContain('tool.bash make build')
    expect(text).not.toContain('**')
    expect(text).not.toContain('hidden plan')
    expect(text).not.toContain('logo')
  })

  test('lists every match in order, without overlaps, accents and case aside', () => {
    expect(occurrences('aaaa', 'aa')).toEqual([0, 2])
    const msgs: Msg[] = [
      { key: 'u1', role: 'user', streaming: false, content: [{ type: 'text', text: 'Fix the Parser' }] },
      { key: 'a1', role: 'assistant', streaming: false, content: [{ type: 'text', text: 'The parser and the **parser** tests: análise do parser.' }] },
      { key: 'u2', role: 'user', streaming: false, content: [{ type: 'text', text: 'nothing here' }] },
    ]
    expect(findMatches(msgs, 'PARSER')).toEqual([
      { key: 'u1', index: 0 },
      { key: 'a1', index: 0 },
      { key: 'a1', index: 1 },
      { key: 'a1', index: 2 },
    ])
    expect(findMatches(msgs, 'analise')).toEqual([{ key: 'a1', index: 0 }])
    expect(findMatches(msgs, '   ')).toEqual([])
  })

  test("finds the user's shell commands and what they printed, as they are", () => {
    const shell = (output: string, running = false) => ({ output, exitCode: 0, cancelled: false, truncated: false, excluded: false, running })
    const msgs: Msg[] = [
      { key: 's1', role: 'bashExecution', command: 'git push', content: '', streaming: false, shell: shell('To **github**.com\n   main -> main\n') },
      { key: 's2', role: 'bashExecution', command: 'git status', content: '', streaming: false, shell: shell('', true) },
    ]
    expect(searchText(msgs[0])).toBe('git push\nTo **github**.com\n   main -> main')
    expect(findMatches(msgs, 'git').map((m) => [m.key, m.index])).toEqual([['s1', 0], ['s1', 1], ['s2', 0]])
    expect(findMatches(msgs, 'main -> main')).toEqual([{ key: 's1', index: 0 }])
  })
})

describe('snippet', () => {
  // A snippet as text, matches in [brackets].
  const show = (parts: SnippetPart[]) => parts.map((p) => (p.hit ? `[${p.text}]` : p.text)).join('')

  test('marks every match, without case or accents, as the query was typed', () => {
    expect(show(snippet('Revise a Configuração do ÍNDICE e o índice novo', 'indice'))).toBe('Revise a Configuração do [ÍNDICE] e o [índice] novo')
    expect(show(snippet('migração  do\n\níndice', 'migracao do indice'))).toBe('[migração do índice]')
  })

  test('starts a little before the first match and ends between words', () => {
    const words = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ')
    const text = `${words} alvo ${words}`
    const s = show(snippet(text, 'ALVO', { lead: 12, length: 40 }))
    expect(s).toBe('…w57 w58 w59 [alvo] w0 w1 w2 w3 w4 w5 w6 w7…')
  })

  test('leaves out a word cut off by the search, and shows the cuts it made', () => {
    expect(show(snippet('lavra antes alvo depois pala', 'alvo', { before: true, after: true }))).toBe('…antes [alvo] depois…')
    // With no match (a query Go matched differently), the text still shows.
    expect(show(snippet('only text here', 'zzz'))).toBe('only text here')
  })

  test('keeps characters outside the Basic Multilingual Plane whole', () => {
    expect(show(snippet('pipa 🪁 voa alto', 'voa'))).toBe('pipa 🪁 [voa] alto')
    expect(show(snippet('a 🪁 b', '🪁'))).toBe('a [🪁] b')
  })
})

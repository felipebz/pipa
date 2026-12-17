import { describe, expect, test, vi } from 'vitest'
import { findMatches, fold, occurrences, searchText } from './search'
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
})

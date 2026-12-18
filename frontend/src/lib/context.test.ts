import { describe, expect, test, vi } from 'vitest'
import { commandLine, markText, modesOf } from './context'
import { markOf } from './transcript'

vi.mock('./i18n.svelte', () => ({ t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key) }))

describe('dividers', () => {
  test('say what ran, its mode, and the context before and after', () => {
    expect(markText({ kind: 'shake', mode: 'elide', before: 14710, after: 10809 })).toBe('mark.shake · elide: mark.tokens(15k,11k)')
    expect(markText({ kind: 'compact', mode: 'soft', before: 142_000, after: 61_000 })).toBe('mark.compact · soft: mark.tokens(142k,61k)')
    // `/compact shake` is a shake: its mode is not said twice.
    expect(markText({ kind: 'shake', mode: 'shake', before: 2000, after: 1500 })).toBe('mark.shake: mark.tokens(2.0k,1.5k)')
    expect(markText({ kind: 'clear' })).toBe('mark.clear')
  })

  test('show the tokens freed when omp recorded no after, as a shake entry does', () => {
    const mark = markOf({ method: 'shake', tokensBefore: 14710, tokensFreed: 3901 })
    expect(mark).toEqual({ kind: 'shake', mode: undefined, before: 14710, after: undefined, freed: 3901 })
    expect(markText(mark)).toBe('mark.shake: mark.freed(3.9k)')
    expect(markOf({ method: 'handoff', tokensBefore: 9000, tokensAfter: 4000 })).toMatchObject({ kind: 'handoff', mode: undefined, after: 4000, freed: undefined })
    expect(markOf({ method: 'snapcompact', tokensBefore: 9000, tokensAfter: 4000 })).toMatchObject({ kind: 'compact', mode: 'snapcompact' })
  })
})

describe('menu commands', () => {
  const commands = [
    { name: 'compact', subcommands: [{ name: 'snapcompact', description: 'images' }, { name: 'soft', description: 'local', usage: '[focus]' }] },
    { name: 'handoff' },
  ]

  test('take their modes from omp: a mode with a usage takes a focus', () => {
    expect(modesOf(commands, 'compact')).toEqual([
      { name: 'snapcompact', description: 'images', focus: false },
      { name: 'soft', description: 'local', focus: true },
    ])
    expect(modesOf(commands, 'handoff')).toEqual([])
    expect(modesOf(commands, 'shake')).toBeNull()
  })

  test('are the slash command with its mode and focus', () => {
    expect(commandLine('compact')).toBe('/compact')
    expect(commandLine('compact', 'soft', '  the parser ')).toBe('/compact soft the parser')
    expect(commandLine('handoff', undefined, '')).toBe('/handoff')
    expect(commandLine('shake', 'images')).toBe('/shake images')
  })
})

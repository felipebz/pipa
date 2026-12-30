import { describe, expect, test, vi } from 'vitest'
import { commandLine, contextReport, goalLine, markText, modesOf } from './context'
import { breakdown } from './__fixtures__/contextBreakdown'
import { frames } from './__fixtures__/recordings'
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

  test("say what happened to a goal, with its budget when set and what it used when it ended", () => {
    const goal = { kind: 'goal', objective: 'Ship the parser', tokensUsed: 41_500, timeUsedSeconds: 75 } as const
    expect(markText({ ...goal, status: 'set', tokensUsed: 0, timeUsedSeconds: 0 })).toBe('goal.mark.set(Ship the parser)')
    expect(markText({ ...goal, status: 'set', tokensUsed: 0, timeUsedSeconds: 0, tokenBudget: 50_000 })).toBe('goal.mark.set(Ship the parser) · goal.budgetOf(50k)')
    expect(markText({ ...goal, status: 'complete' })).toBe('goal.mark.complete(Ship the parser) · goal.tokens(42k) · 1m15s')
    expect(markText({ ...goal, status: 'budget-limited', tokenBudget: 40_000, timeUsedSeconds: 0 })).toBe('goal.mark.budget-limited(Ship the parser) · goal.tokens(42k / 40k)')
    // A long objective is cut.
    expect(markText({ ...goal, status: 'dropped', objective: 'x'.repeat(100) })).toMatch(/^goal\.mark\.dropped\(x{80}…\)/)
    // One written as a document is told by its Objective section.
    expect(markText({ ...goal, status: 'dropped', objective: '## Objective\nShip the **parser**\n\n## Boundaries\nparser/', timeUsedSeconds: 0 })).toBe('goal.mark.dropped(Ship the parser) · goal.tokens(42k)')
  })
})

describe('goalLine', () => {
  test('a document gives the text of its Objective section, wherever it is, without the markdown', () => {
    expect(goalLine('## Objective\n\nAccept **trailing** commas\nin `lists`.\n\n- and maps\n\n## Success criteria\n- tests pass')).toBe('Accept trailing commas in lists. and maps')
    expect(goalLine('## Context\nOld parser.\n\n### **Objective:**\nShip it\n## Boundaries\nparser/')).toBe('Ship it')
    expect(goalLine('# Objective #\nShip it')).toBe('Ship it')
  })

  test('without that section, or with it empty, the first that says something', () => {
    expect(goalLine('## Objetivo\nLançar a versão\n## Limites\nparser/')).toBe('Lançar a versão')
    expect(goalLine('## Objective\n\n## Success criteria\n- tests pass')).toBe('tests pass')
    expect(goalLine('# Ship it')).toBe('Ship it')
  })

  test('any other objective is itself, to the letter', () => {
    for (const o of ['Ship it', 'Close #12 and **test**', 'Ship it\nthen rest', 'Run:\n```sh\n# build\nmake\n```', '#12 is open']) expect(goalLine(o)).toBe(o)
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

describe('what fills the context window', () => {
  test("omp's categories in its order and by its labels, without the empty ones, then the auto-compaction room and the free one", () => {
    expect(contextReport(breakdown)).toEqual({
      window: 200000,
      percent: 3,
      parts: [
        { kind: 'used', label: 'System Prompt', tokens: 2109 },
        { kind: 'used', label: 'Built-in Tools', tokens: 3236 },
        { kind: 'used', label: 'User / Developer Messages', tokens: 7 },
        { kind: 'used', label: 'Assistant Messages', tokens: 156 },
        { kind: 'used', label: 'Assistant Thinking', tokens: 13 },
        { kind: 'used', label: 'Tool Calls', tokens: 10 },
        { kind: 'used', label: 'Tool Output', tokens: 673 },
        { kind: 'buffer', tokens: 30000 },
        { kind: 'free', tokens: 163796 },
      ],
    })
  })

  test('no room is kept with auto-compaction off, and none is free in a full window', () => {
    const { thresholdTokens: _, ...off } = { ...breakdown, autoCompactBufferTokens: 0, freeTokens: 0 }
    expect(contextReport(off).parts.every((p) => p.kind === 'used')).toBe(true)
  })
})

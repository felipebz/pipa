import { describe, expect, test, vi } from 'vitest'
import { commandLine, goalLine, markText, modesOf, parseContextReport } from './context'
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

describe("/context's report", () => {
  // The first /context output of the recorded session, as omp wrote it.
  const real = String(frames('context').find((f) => f.type === 'command_output' && String(f.text).startsWith('Context window:'))?.text)

  test('reads every category by the label omp gives it, then the auto-compaction buffer and free room', () => {
    expect(real.split('\n')[1]).toMatch(/^ {2}System prompt +\[/)
    expect(parseContextReport(real)).toEqual({
      window: 200000,
      percent: 7,
      parts: [
        { label: 'System prompt', tokens: 2945, kind: 'used' },
        { label: 'System tools', tokens: 6062, kind: 'used' },
        { label: 'System context', tokens: 819, kind: 'used' },
        { label: 'Skills', tokens: 1363, kind: 'used' },
        { label: 'Messages', tokens: 3521, kind: 'used' },
        { label: 'Auto-compact buf', tokens: 30000, kind: 'buffer' },
        { label: 'Free', tokens: 155290, kind: 'free' },
      ],
      notes: [],
    })
  })

  test('keeps the snapcompact estimates omp adds below, as text', () => {
    const text = real + '\nSnapcompact (estimated wire savings):\n  Tool results: 2 of 3 imaged, 5200 text tokens → 2 frames ≈ 1600 tokens (saves ~3600)\n  Estimated next request: ~10800 tokens on the wire'
    const r = parseContextReport(text)
    expect(r).toMatchObject({ percent: 7, notes: ['Snapcompact (estimated wire savings):', 'Tool results: 2 of 3 imaged, 5200 text tokens → 2 frames ≈ 1600 tokens (saves ~3600)', 'Estimated next request: ~10800 tokens on the wire'] })
    expect('parts' in r && r.parts).toHaveLength(7)
  })

  test('gives the text back as it came when it is not that format', () => {
    // What omp says without a model, and the real report with a row it would not write.
    const none = 'Context usage is unavailable: no model is selected for this session.'
    expect(parseContextReport(none)).toEqual({ raw: none })
    const changed = real.replace(/\n {2}Skills .*\n/, '\n  Skills: 1363 tokens\n')
    expect(parseContextReport(changed)).toEqual({ raw: changed })
    expect(parseContextReport('Context window: 200000 tokens (0% used)')).toEqual({ raw: 'Context window: 200000 tokens (0% used)' })
  })
})

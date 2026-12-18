import { describe, expect, test } from 'vitest'
import { recording } from './__fixtures__/recordings'
import { trimEntries } from './__fixtures__/entries'
import { SessionTree } from './branches'
import { goalChange, goalFrom, goalMarks, type Goal, type GoalState } from './goal'

const goal = (over: Partial<Goal> = {}): Goal => ({ id: 'g1', objective: 'Ship it', status: 'active', tokensUsed: 0, timeUsedSeconds: 0, ...over })
const state = (over: Partial<Goal> = {}, enabled = true): GoalState => ({ enabled, mode: 'active', goal: goal(over) })

describe('goalFrom', () => {
  test("reads omp's GoalModeState, and nothing else", () => {
    expect(goalFrom({ enabled: true, mode: 'exiting', goal: goal({ status: 'complete' }), reason: 'completed' })).toEqual({ enabled: true, mode: 'exiting', goal: goal({ status: 'complete' }) })
    expect(goalFrom(null)).toBeNull()
    expect(goalFrom({ enabled: true, goal: null })).toBeNull()
    expect(goalFrom({ goal: { objective: 'no id' } })).toBeNull()
  })
})

describe('goalChange', () => {
  test('a new goal is set when it starts with nothing used', () => {
    expect(goalChange(null, state())).toMatchObject({ kind: 'goal', status: 'set', objective: 'Ship it' })
    expect(goalChange(state({ id: 'old', status: 'complete' }), state({ id: 'g2' }))).toMatchObject({ status: 'set' })
  })

  test('a goal restored with its session is not a new one', () => {
    // omp restores a running goal paused, and one out of budget as it was.
    expect(goalChange(null, state({ status: 'paused', tokensUsed: 900 }, false))).toBeNull()
    expect(goalChange(null, state({ status: 'budget-limited', tokensUsed: 900 }))).toBeNull()
    expect(goalChange(null, state({ status: 'active', tokensUsed: 900 }))).toBeNull()
  })

  test('the same goal ends complete, out of budget or dropped, once', () => {
    const active = state({ tokensUsed: 500 })
    expect(goalChange(active, state({ status: 'complete', tokensUsed: 800 }, false))).toMatchObject({ status: 'complete', tokensUsed: 800 })
    expect(goalChange(active, state({ status: 'budget-limited', tokenBudget: 600, tokensUsed: 700 }))).toMatchObject({ status: 'budget-limited', tokenBudget: 600 })
    expect(goalChange(active, state({ status: 'dropped' }, false))).toMatchObject({ status: 'dropped' })
    expect(goalChange(state({ status: 'complete' }), state({ status: 'complete', tokensUsed: 900 }))).toBeNull()
    // Pausing, resuming and spending tokens leave no divider.
    expect(goalChange(active, state({ status: 'paused' }, false))).toBeNull()
    expect(goalChange(state({ status: 'paused' }, false), active)).toBeNull()
    expect(goalChange(active, state({ tokensUsed: 9000 }))).toBeNull()
    expect(goalChange(active, null)).toBeNull()
  })
})

describe('goalMarks', () => {
  test("read a session's goals from its mode changes: set, out of budget, dropped, and completed by its own entry", () => {
    const { entries, leafId } = trimEntries(recording('reopen-goal').find((l) => l.pipa === 'response' && l.command === 'get_entries')?.data)
    const tree = new SessionTree(entries, leafId)
    const marks = [...tree.marksAfter().values()].flat()
    expect(marks.map((m) => (m.kind === 'goal' ? `${m.status}: ${m.objective}` : m.kind))).toEqual([
      'set: Tidy the notes in 2 rounds',
      'complete: Tidy the notes in 2 rounds',
      'set: Index the docs in 9 rounds',
      'budget-limited: Index the docs in 9 rounds',
      'dropped: Index the docs in 9 rounds',
      'set: Write the report slowly in 30 rounds',
    ])
    expect(marks[1]).toMatchObject({ tokensUsed: expect.any(Number) })
    expect(marks[2]).toMatchObject({ tokenBudget: 20000 })
    // The first goal opens the session, before any message.
    expect(tree.marksAfter().get('')).toEqual([marks[0]])
  })

  test('a paused goal resumed, and a mode change of another kind, add nothing', () => {
    const g = { objective: 'Ship it', tokensUsed: 0, timeUsedSeconds: 0 }
    expect(
      goalMarks([
        { type: 'mode_change', mode: 'plan' },
        { type: 'mode_change', mode: 'none' },
        { type: 'mode_change', mode: 'goal', goal: { ...g, status: 'active' } },
        { type: 'mode_change', mode: 'goal_paused', goal: { ...g, status: 'paused', tokensUsed: 10 } },
        { type: 'mode_change', mode: 'goal', goal: { ...g, status: 'active', tokensUsed: 10 } },
      ]).map((m) => `${m.at}:${m.mark.status}`),
    ).toEqual(['2:set'])
  })
})

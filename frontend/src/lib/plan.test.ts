import { describe, expect, test } from 'vitest'
import { recording } from './__fixtures__/recordings'
import { trimEntries } from './__fixtures__/entries'
import { SessionTree } from './branches'
import { planMarks, planPreview, planSlug } from './plan'

describe('planMarks', () => {
  test("read a session's plan mode from its mode changes: on, off, and a new plan file is no new divider", () => {
    const { entries, leafId } = trimEntries(recording('plan-mode').find((l) => l.pipa === 'response' && l.command === 'get_entries')?.data)
    const tree = new SessionTree(entries, leafId)
    const marks = [...tree.marksAfter().values()].flat()
    // /plan on, /plan off and /plan <task> at once (whose plan file then changed), the approval.
    expect(marks).toEqual([
      { kind: 'plan', on: true },
      { kind: 'plan', on: false },
    ])
    // The toggles came before any message; the approval after the turn that proposed the plan.
    expect(tree.marksAfter().get('')).toEqual(marks.slice(0, 1))
  })

  test('a restart that plan mode came back from leaves no divider; one it did not says it is off', () => {
    const plan = { type: 'mode_change', mode: 'plan' }
    const none = { type: 'mode_change', mode: 'none' }
    const message = { type: 'message' }
    expect(planMarks([plan, message, none, { type: 'custom' }, plan, message, none, plan]).map((m) => [m.at, m.mark])).toEqual([[0, { kind: 'plan', on: true }]])
    expect(planMarks([plan, message, none, message, plan]).map((m) => m.at)).toEqual([0, 2, 4])
    expect(planMarks([plan, message, none]).map((m) => m.at)).toEqual([0, 2])
    // On only for a review of the plan.
    expect(planMarks([message, plan, none, message])).toEqual([])
  })

  test('a goal leaves no plan divider', () => {
    expect(planMarks([{ type: 'mode_change', mode: 'goal' }, { type: 'mode_change', mode: 'none' }, { type: 'message' }])).toEqual([])
  })
})

describe('planSlug and planPreview', () => {
  const title = 'Approve plan "demo" and start implementation?\n\n# Split the parser\n\n## Context'
  test("the plan's name comes from omp's question, else from its file", () => {
    expect(planSlug(title, '/s/local/demo-plan.md')).toBe('demo')
    expect(planSlug('Something else', '/s/local/demo-plan.md')).toBe('demo')
    expect(planSlug(undefined, 'C:\\s\\local\\PLAN.md')).toBe('PLAN')
  })

  test("the preview is what follows omp's question", () => {
    expect(planPreview(title)).toBe('# Split the parser\n\n## Context')
    expect(planPreview('no preview')).toBe('')
  })
})

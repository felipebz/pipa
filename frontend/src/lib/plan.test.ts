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
    // /plan on, /plan off, /plan <task> (whose plan file then changed), the approval.
    expect(marks).toEqual([
      { kind: 'plan', on: true },
      { kind: 'plan', on: false },
      { kind: 'plan', on: true },
      { kind: 'plan', on: false },
    ])
    // The toggles came before any message; the approval after the turn that proposed the plan.
    expect(tree.marksAfter().get('')).toEqual(marks.slice(0, 3))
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

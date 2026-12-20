import { expect, test } from 'vitest'

import { advisorCost, advisorNotes, advisorOverview, advisorProblem, advisorReply, advisorTrouble, lacksModel, watchdogFile, watchdogWarning } from './advisor'

test('get_state gives the advisors with the model of the live ones; an omp without one says nothing', () => {
  expect(advisorOverview({})).toEqual({ supported: false, enabled: false, advisors: [] })
  expect(advisorOverview({ advisorEnabled: false, advisors: [] })).toEqual({ supported: true, enabled: false, advisors: [] })
  expect(
    advisorOverview({
      advisorEnabled: true,
      advisors: [
        { name: 'default', status: 'running', model: { provider: 'fake', id: 'fake-model' } },
        { name: 'security', status: 'no_model' },
        { status: 'running' },
        { name: 'perf', status: 'error', model: { provider: 'a' } },
      ],
    }),
  ).toEqual({
    supported: true,
    enabled: true,
    advisors: [
      { name: 'default', status: 'running', model: 'fake/fake-model' },
      { name: 'security', status: 'no_model' },
      { name: 'perf', status: 'error' },
    ],
  })
})

test('trouble: on, and an advisor failing, out of quota or without a model, or none at all', () => {
  const on = (...advisors: { name: string; status: string; model?: string }[]) => ({ supported: true, enabled: true, advisors })
  expect(advisorTrouble(on({ name: 'a', status: 'running', model: 'p/m' }))).toBe(false)
  expect(advisorTrouble(on({ name: 'a', status: 'paused' }))).toBe(false)
  for (const status of ['error', 'quota_exhausted', 'no_model']) expect(advisorTrouble(on({ name: 'a', status }))).toBe(true)
  // On with no advisor: nothing reviews.
  expect(advisorTrouble(on())).toBe(true)
  expect(lacksModel(on())).toBe(true)
  // Off is not a trouble, whatever the roster says.
  expect(advisorTrouble({ supported: true, enabled: false, advisors: [{ name: 'a', status: 'error' }] })).toBe(false)
  expect(advisorProblem(on({ name: 'a', status: 'running' }, { name: 'b', status: 'quota_exhausted' }))?.name).toBe('b')
  expect(lacksModel(on({ name: 'a', status: 'running', model: 'p/m' }, { name: 'b', status: 'no_model' }))).toBe(true)
})

test('/advisor on and off: the answers, told from the warnings and from other commands\' output', () => {
  expect(advisorReply('Advisor enabled.')).toBe('enabled')
  expect(advisorReply('Advisor disabled.')).toBe('disabled')
  expect(advisorReply("Advisor setting enabled, but no model is assigned to the 'advisor' role.")).toBe('no_model')
  expect(advisorReply('WATCHDOG.yml: /w/WATCHDOG.yml: failed to parse YAML')).toBe('warning')
  expect(advisorReply('WATCHDOG.yaml: x')).toBe('warning')
  // What /advisor status says, and another command's, are not these.
  expect(advisorReply('Advisor is enabled (a/b). Context: 1 / 2 tokens (50%). Spend: 1 input, 1 output, $0.01.')).toBeNull()
  expect(advisorReply('Context usage')).toBeNull()
  expect(watchdogWarning('WATCHDOG.yml: /w/WATCHDOG.yml: broken')).toBe('/w/WATCHDOG.yml: broken')
})

test('the cost is the last amount of the Spend or Totals line; none when omp says none', () => {
  expect(advisorCost('Advisor is enabled (fake/fake-model). Context: 2,747 / 200,000 tokens (1%). Spend: 2,660 input, 85 output, $0.0123.')).toBe(0.0123)
  expect(advisorCost('Advisors enabled (2):\n  • a (p/m) — context 1 / 2 (50%) tokens, $0.0100\n  • b [error] — context 1 tokens, $0.0200\nTotals: 10 input, 5 output, $0.0300.')).toBe(0.03)
  expect(advisorCost('Advisor is disabled.')).toBeNull()
  expect(advisorCost("Advisor setting is enabled, but no model is assigned to the 'advisor' role.")).toBeNull()
  expect(advisorCost('Advisor "sec" is quota exhausted.')).toBeNull()
})

const card = (notes: unknown, over: Record<string, unknown> = {}) => ({ role: 'custom', customType: 'advisor', display: true, details: { notes }, ...over })

test('the notes of an advisor card, whatever their severity; those with no text or an unknown severity are cleaned', () => {
  expect(
    advisorNotes(
      card([
        { note: 'Check the error path.', severity: 'blocker', advisor: 'security', turn: 4 },
        { note: '  Prefer a table.  ', severity: 'concern', turn: 2, turnsAgo: 2 },
        { note: 'Rename it.', severity: 'nit' },
        { note: 'No severity.' },
        { note: 'Odd severity.', severity: 'critical', advisor: '', turnsAgo: 0 },
        { note: '   ' },
        { severity: 'nit' },
        null,
      ]),
    ),
  ).toEqual([
    { note: 'Check the error path.', severity: 'blocker', advisor: 'security', turn: 4 },
    { note: 'Prefer a table.', severity: 'concern', turn: 2, turnsAgo: 2 },
    { note: 'Rename it.', severity: 'nit' },
    { note: 'No severity.' },
    { note: 'Odd severity.' },
  ])
})

test('only an advisor card with notes is one', () => {
  expect(advisorNotes(card([]))).toBeUndefined()
  expect(advisorNotes(card([{ note: ' ' }]))).toBeUndefined()
  expect(advisorNotes({ role: 'custom', customType: 'advisor', details: {} })).toBeUndefined()
  expect(advisorNotes({ role: 'custom', customType: 'advisor' })).toBeUndefined()
  expect(advisorNotes(card([{ note: 'x' }], { customType: 'other' }))).toBeUndefined()
  expect(advisorNotes(card([{ note: 'x' }], { role: 'assistant' }))).toBeUndefined()
})

test('the WATCHDOG.yml a warning names is the absolute path it starts with; none when it names none', () => {
  expect(watchdogFile('/w/WATCHDOG.yml: failed to parse YAML (Unexpected token)')).toBe('/w/WATCHDOG.yml')
  expect(watchdogFile('/w/svc/.omp/WATCHDOG.yaml: advisor "sec": unknown tool')).toBe('/w/svc/.omp/WATCHDOG.yaml')
  expect(watchdogFile('C:\\Users\\u\\agent\\WATCHDOG.yml: failed to parse')).toBe('C:\\Users\\u\\agent\\WATCHDOG.yml')
  // The first of several.
  expect(watchdogFile('/a/WATCHDOG.yml: x; /b/WATCHDOG.yml: y')).toBe('/a/WATCHDOG.yml')
  // No path, a relative one, a path that is not the file's.
  expect(watchdogFile('advisor "sec": unknown tool')).toBeUndefined()
  expect(watchdogFile('.omp/WATCHDOG.yml: x')).toBeUndefined()
  expect(watchdogFile('failed (a/b) then /w/other.yml: x')).toBeUndefined()
})

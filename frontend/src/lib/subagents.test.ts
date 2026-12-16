import { expect, test } from 'vitest'
import { history } from './__fixtures__/recordings'
import { subagentsFromHistory } from './subagents'

test('background tasks take their final status from the async-result message', () => {
  const list = subagentsFromHistory(history('reopen-subagents'))
  expect(list.map(({ id, status, durationMs, cost }) => ({ id, status, durationMs, cost }))).toEqual([
    { id: 'MapRoutes', status: 'completed', durationMs: 1066, cost: undefined },
    { id: 'ReviewTests', status: 'completed', durationMs: 1070, cost: undefined },
  ])
  expect(list[0].task).toBe("Complete assignment thoroughly:\n\nList the project's HTTP routes.")
})

test('cancelled background tasks read as aborted, not failed', () => {
  // omp records a cancelled job as "failed" in details.jobs; its task-result says cancelled.
  expect(subagentsFromHistory(history('reopen-cancelled')).map(({ id, status, durationMs }) => ({ id, status, durationMs }))).toEqual([
    { id: 'MapRoutes', status: 'aborted', durationMs: 2333 },
    { id: 'ReviewTests', status: 'aborted', durationMs: 2332 },
  ])
})

test('a background task whose result never arrived is not shown as running', () => {
  const msgs = history('reopen-subagents').filter((m) => !(m && typeof m === 'object' && 'customType' in m && m.customType === 'async-result'))
  expect(subagentsFromHistory(msgs).map((s) => s.status)).toEqual(['aborted', 'aborted'])
})

// Shaped as omp's SingleResult (task/task-details.ts), for a task run in the foreground.
test('foreground tasks take status, duration and cost from details.results', () => {
  const result = (id: string, extra: Record<string, unknown>) => ({
    index: 0, id, agent: 'explore', agentSource: 'bundled', task: 'Look', assignment: 'Look around', exitCode: 0,
    output: '', stderr: '', truncated: false, durationMs: 2500, tokens: 10, requests: 1,
    usage: { input: 1, output: 1, cost: { input: 0.01, output: 0.02, total: 0.03 } }, ...extra,
  })
  const list = subagentsFromHistory([
    {
      role: 'toolResult', toolName: 'task', toolCallId: 'call_1', timestamp: 1000,
      details: {
        projectAgentsDir: null,
        totalDurationMs: 2600,
        results: [result('Ok', {}), result('Broken', { exitCode: 1, error: 'boom' }), result('Stopped', { aborted: true })],
      },
    },
  ])
  expect(list.map(({ id, agent, status, durationMs, cost, parentToolCallId, startedAt }) => ({ id, agent, status, durationMs, cost, parentToolCallId, startedAt }))).toEqual([
    { id: 'Ok', agent: 'explore', status: 'completed', durationMs: 2500, cost: 0.03, parentToolCallId: 'call_1', startedAt: 1000 },
    { id: 'Broken', agent: 'explore', status: 'failed', durationMs: 2500, cost: 0.03, parentToolCallId: 'call_1', startedAt: 1000 },
    { id: 'Stopped', agent: 'explore', status: 'aborted', durationMs: 2500, cost: 0.03, parentToolCallId: 'call_1', startedAt: 1000 },
  ])
})

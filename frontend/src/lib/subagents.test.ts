import { ASSIGNED, workpoolText } from './__fixtures__/workpool'
import { describe, expect, test } from 'vitest'
import { history } from './__fixtures__/recordings'
import { activity, subagentRun, subagentsFromHistory } from './subagents'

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

test('a foreground task keeps the model and reasoning it ran with', () => {
  const list = subagentsFromHistory([
    {
      role: 'toolResult', toolName: 'task', toolCallId: 'call_1', timestamp: 1000,
      details: { results: [{ index: 0, id: 'Ok', agent: 'task', exitCode: 0, resolvedModel: 'anthropic/claude-x', resolvedThinkingLevel: 'high' }] },
    },
  ])
  expect(list.map(({ model, thinking }) => ({ model, thinking }))).toEqual([{ model: 'anthropic/claude-x', thinking: 'high' }])
})

describe('what a subagent runs with', () => {
  const none = { messages: [] }
  test("omp's resolved model and reasoning win over what the task asked", () => {
    const run = subagentRun(
      { resolvedModel: 'p/b', resolvedThinkingLevel: 'low', resolvedModelIsFallback: true, contextTokens: 1200, contextWindow: 200000 },
      { model: 'p/a', effort: 'hi', isolated: true },
      none,
    )
    expect(run).toEqual({ model: 'p/b', fallback: true, thinking: 'low', askedModel: 'p/a', askedEffort: 'hi', isolated: true, contextTokens: 1200, contextWindow: 200000 })
  })

  test('without progress: the model of its last reply, else what the task asked', () => {
    const replies = { messages: [{ role: 'assistant', model: 'p/old' }, { role: 'user' }, { role: 'assistant', model: 'p/new' }] }
    expect(subagentRun(undefined, { model: 'p/a', effort: 'med', isolated: false }, replies)).toMatchObject({ model: 'p/new', thinking: 'med', fallback: false })
    expect(subagentRun(undefined, { model: 'p/a', isolated: false }, none)).toMatchObject({ model: 'p/a', thinking: undefined })
    expect(subagentRun(undefined, undefined, none)).toMatchObject({ model: undefined, isolated: false })
  })
})

test('what a subagent is at: its own words, the call that runs, then the newest it did', () => {
  // Newest first, as omp keeps them.
  const recent = { recentTools: [{ tool: 'edit', args: 'b.go' }, { tool: 'read', args: 'a.go' }], recentOutput: ['the last line', 'the first line'] }
  const running = (progress: Record<string, unknown>) => activity({ status: 'running', progress, description: 'Look around' })
  expect(running({ ...recent, stage: 'checking the tests', currentToolIntent: 'run them', currentTool: 'bash', currentToolArgs: 'go test' })).toBe('checking the tests')
  expect(running({ ...recent, currentToolIntent: 'run them', currentTool: 'bash', currentToolArgs: 'go test' })).toBe('run them')
  expect(running({ ...recent, currentTool: 'bash', currentToolArgs: 'go test' })).toBe('bash go test')
  expect(running(recent)).toBe('edit b.go')
  expect(running({ recentTools: [], recentOutput: ['|', '```go', '##', ...recent.recentOutput] })).toBe('the last line')
  expect(running({})).toBe('Look around')
  // Ended, what it was about to do says nothing.
  expect(activity({ status: 'completed', progress: { ...recent, stage: 'checking the tests', lastIntent: 'run them' } })).toBe('edit b.go')
  expect(activity({ status: 'started', task: 'Do it' })).toBe('Do it')
})

test("what a subagent of a workpool is at, when only its task says: the first item of the batch it has now", () => {
  const first = workpoolText('review-1-b1', 'Check the links', 'Check the paths')
  expect(activity({ status: 'started', assignment: first, task: ASSIGNED + first })).toBe('Check the links')
  expect(activity({ status: 'started', assignment: first, task: workpoolText('review-1-b2', 'Check the tests') })).toBe('Check the tests')
  expect(activity({ status: 'started', assignment: first, progress: { stage: 'reading' } })).toBe('reading')
})

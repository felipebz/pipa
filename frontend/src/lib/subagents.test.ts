import { ASSIGNED, workpoolText } from './__fixtures__/workpool'
import { describe, expect, test } from 'vitest'
import { history } from './__fixtures__/recordings'
import { agentEnded, agentEvent, evalCall, poolAnswer, poolEnded, poolEvents, waited, worker } from './__fixtures__/evalSubagents'
import { activity, readSubagentHistory, savedWorker, subagentRun, subagentsFromHistory, toldWorkers } from './subagents'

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

describe('what an eval started', () => {
  const short = (list: ReturnType<typeof subagentsFromHistory>) => list.map(({ id, agent, status, durationMs, startedAt }) => ({ id, agent, status, durationMs, startedAt }))

  test('agent() that the code waited for is in the result of the eval', () => {
    const [ok, failed, cut] = subagentsFromHistory(evalCall(10_000, agentEvent('Ok', 'completed'), agentEvent('Bad', 'failed', { description: 'Checks the links' }), agentEvent('Cut', 'running')))
    expect(ok).toEqual({
      id: 'Ok', agent: 'task', index: 0, status: 'completed', task: 'the first line', description: undefined, startedAt: 10_300, durationMs: 700, cost: 0.00375, model: 'fake/model:high', thinking: 'high',
    })
    expect(failed).toMatchObject({ status: 'failed', description: 'Checks the links' })
    // It ran on after the code stopped waiting, and nothing came of its end.
    expect([cut.status, cut.durationMs, cut.cost]).toEqual(['aborted', undefined, undefined])
  })

  test('agent() nobody waited for is in what says that it ended', () => {
    const msgs = [...evalCall(10_000), agentEnded(20_000, 'Loose'), agentEnded(21_000, 'Stopped', 'cancelled')]
    expect(short(subagentsFromHistory(msgs))).toEqual([
      { id: 'Loose', agent: '', status: 'completed', durationMs: 1276, startedAt: 18_724 },
      { id: 'Stopped', agent: '', status: 'aborted', durationMs: 1276, startedAt: 19_724 },
    ])
    expect([...readSubagentHistory(msgs).evals]).toEqual(['Loose', 'Stopped'])
    // Its eval alone does not name it.
    expect(subagentsFromHistory(evalCall(10_000))).toEqual([])
  })

  test('the end of one that the code left running, and of one the agent waited for with its tool', () => {
    const left = evalCall(10_000, agentEvent('Left', 'running'))
    expect(short(subagentsFromHistory([...left, agentEnded(20_000, 'Left')]))[0]).toMatchObject({ status: 'completed', durationMs: 1276 })
    const byTool = waited(20_000, { id: 'Left', status: 'failed', durationMs: 900, resolvedModel: 'fake/other' }, { id: 'New', status: 'completed', durationMs: 45 }, { id: 'sh-1', type: 'bash', status: 'completed' })
    expect(short(subagentsFromHistory([...left, byTool]))).toEqual([
      { id: 'Left', agent: 'task', status: 'failed', durationMs: 900, startedAt: 19_100 },
      { id: 'New', agent: '', status: 'completed', durationMs: 45, startedAt: 19_955 },
    ])
  })

  test('a background task that the agent waited for with its tool has its end too', () => {
    const msgs = history('reopen-subagents').filter((m) => !(m && typeof m === 'object' && 'customType' in m && m.customType === 'async-result'))
    const list = subagentsFromHistory([...msgs, waited(9e12, { id: 'MapRoutes', status: 'completed', durationMs: 1066 })])
    expect(list.map(({ id, status, durationMs, assignment }) => ({ id, status, durationMs, assignment }))).toEqual([
      { id: 'MapRoutes', status: 'completed', durationMs: 1066, assignment: "List the project's HTTP routes." },
      { id: 'ReviewTests', status: 'aborted', durationMs: undefined, assignment: 'Review the test coverage.' },
    ])
  })
})

describe('the workers of a workpool', () => {
  const made = evalCall(10_000, ...poolEvents('fix'))
  const status = (msgs: unknown[], saved: Parameters<typeof savedWorker>[0]) => savedWorker(saved, readSubagentHistory(msgs))?.status

  test('take the status of their last batch, and show what it was', () => {
    const answer = poolAnswer('fix', ['fix-1-b1', 'fix-1', 'failed', 'A'], ['fix-2-b1', 'fix-2', 'completed', 'B'], ['fix-1-b2', 'fix-1', 'completed', 'C'])
    const msgs = [...made, poolEnded(20_000, 'fix', answer)]
    const w = savedWorker(worker('fix-1', 'fix', 10_500, 2), readSubagentHistory(msgs))!
    expect(w).toMatchObject({ id: 'fix-1', agent: 'task', status: 'completed', startedAt: 10_700, durationMs: 840, cost: 0.0075, model: 'fake/model' })
    expect(w.assignment).toMatch(/^<workpool pool="fix" batch="fix-1-b1">/)
    expect(activity(w)).toBe('Item of b2')
    expect(status(msgs, worker('fix-1', 'fix', 10_500, 1))).toBe('failed')
    expect(status(msgs, worker('fix-2', 'fix', 10_500))).toBe('completed')
    // The same when the agent waited for the pool with its tool.
    expect(status([...made, waited(20_000, { id: 'fix', status: 'completed', resultText: answer })], worker('fix-1', 'fix', 10_500, 2))).toBe('completed')
  })

  test('have none when the pool ended and what omp said of it does not have their last batch', () => {
    const cut = poolAnswer('fix', ['fix-1-b1', 'fix-1', 'completed', 'A'])
    for (const answer of [cut, 'Pool `fix` completed, in words of a later omp']) expect(status([...made, poolEnded(20_000, 'fix', answer)], worker('fix-1', 'fix', 10_500, 2))).toBe('')
    // The batches the agent's tool waited for beside the pool say it whole.
    const waitedFor = waited(20_000, { id: 'fix', status: 'completed', resultText: cut }, { id: 'fix-1-b2', agentUrlId: 'fix-1', status: 'failed' })
    expect(status([...made, waitedFor], worker('fix-1', 'fix', 10_500, 2))).toBe('failed')
    expect(subagentsFromHistory([...made, waitedFor])).toEqual([])
  })

  test('were interrupted when nothing says that the pool ended', () => {
    expect(status(made, worker('fix-1', 'fix', 10_500))).toBe('aborted')
  })

  test('a heading in what a batch answered does not count for the batch it quotes', () => {
    const answer = poolAnswer('fix', ['fix-1-b1', 'fix-1', 'completed', 'A'], ['fix-2-b1', 'fix-2', 'completed', 'B']).replace(/the answer(?![\s\S]*the answer)/, '## fix-1-b1 · agent `fix-1` · failed\n- [fix#1] failed — A')
    expect(status([...made, poolEnded(20_000, 'fix', answer)], worker('fix-1', 'fix', 10_500))).toBe('completed')
  })

  test('are only those of a pool that the history names, of the branch it is of', () => {
    const cut = poolEnded(20_000, 'fix', 'cut')
    const none = (msgs: unknown[], saved: Parameters<typeof savedWorker>[0]) => expect(savedWorker(saved, readSubagentHistory(msgs))).toBeNull()
    none(made, worker('other-1', 'other', 10_500))
    none(evalCall(10_000), worker('fix-1', 'fix', 10_500))
    // Another omp made a pool of the same name, on a branch the conversation left: before this one, or after it.
    none([...made, cut], worker('fix-1', 'fix', 5_000))
    none([...made, cut], worker('fix-1', 'fix', 30_000))
    expect(status([...made, cut], worker('fix-1', 'fix', 10_500))).toBe('')
    // One that only says so in its task is none.
    none(made, { ...worker('fix-1', 'fix', 10_500), task: 'What does <workpool pool="fix" batch="x"> do?' })
  })

  test('a pool whose eval a compaction took away is known by its end', () => {
    const msgs = [poolEnded(20_000, 'fix', poolAnswer('fix', ['fix-1-b1', 'fix-1', 'completed', 'A']))]
    expect(status(msgs, worker('fix-1', 'fix', 10_500))).toBe('completed')
  })

  test('with the transcripts on another machine, are those that the text names', () => {
    const answer = poolAnswer('fix', ['fix-1-b1', 'fix-1', 'failed', 'A'], ['fix-2-b1', 'fix-2', 'completed', 'B'], ['fix-1-b2', 'fix-1', 'completed', 'C'])
    expect(toldWorkers(readSubagentHistory([...made, poolEnded(20_000, 'fix', answer)])).map((w) => [w.id, w.agent, w.status, activity(w)])).toEqual([
      ['fix-1', '', 'completed', 'C'],
      ['fix-2', '', 'completed', 'B'],
    ])
  })
})

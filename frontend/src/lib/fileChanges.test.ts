import { describe, expect, test, vi } from 'vitest'
import { agentDiffs, touchedPaths } from './changes'
import { addJobChanges, BATCH, changeCards, changeRuns, changesOmitted, type JobChanges } from './fileChanges'
import { trimEntries } from './__fixtures__/entries'
import recorded from './__fixtures__/changedFiles.json'
import { cardText, changeStats } from './tools'
import { applyEvent, fromHistory, newTranscript, type ToolRun, type Transcript } from './transcript'

vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string, n: number) => `${key}(${n})`, has: () => false }))

const CWD = '/work/proj'
function replay(events: unknown[], full = false): Transcript {
  const t = newTranscript()
  for (const e of events) applyEvent(t, e, full)
  return t
}
/** The recorded conversation (omp 19.9.1), as it went and as it opens again. */
const live = () => replay(recorded.live)
function reopened(): Transcript {
  const t = fromHistory(recorded.reopened)
  addJobChanges(t.tools, trimEntries({ entries: recorded.jobs }).entries.flatMap((e) => e.changes ?? []))
  return t
}
/** What shows below each command, by the command. */
const shown = (t: Transcript) =>
  Object.fromEntries(
    Object.values(t.tools)
      .filter((r) => r.name === 'bash' || r.name === 'eval')
      .map((r) => [r.args.command ?? r.args.code, [...changeCards(r, CWD).map((c) => cardText(c)), changesOmitted(r)]]),
  )
const FILES = (letter: string, n: number) => Array.from({ length: n }, (_, i) => `write ${letter}${i + 1}.txt`).join(' ')

test('the files each command changed, the same as it went and once reopened, a failed and a background one included', () => {
  const want = {
    "sed -i 's/dois/DOIS/' a.txt; printf 'novo\\n' > 'novo arq.txt'; rm del.txt; mv old.txt new.txt; sed -i 's/linha/LINHA/' big.txt": [
      'edit a.txt',
      'write novo arq.txt',
      'edit del.txt',
      'edit old.txt → new.txt',
      'edit big.txt',
      0,
    ],
    'echo y >> fail.txt; exit 3': ['edit fail.txt', 0],
    "open('ev.txt','w').write('oi\\n')": ['write ev.txt', 0],
    'for i in $(seq 12); do echo $i > n$i.txt; done': [`tool.changed(12) ${FILES('n', 12)}`, 0],
    'for i in $(seq 40); do echo $i > m$i.txt; done': [`tool.changed(32) ${FILES('m', 32)}`, 8],
    'sleep 63; echo bg >> a.txt': ['edit a.txt', 0],
  }
  expect(shown(live())).toEqual(want)
  expect(shown(reopened())).toEqual(want)
})

test("a subagent's command has them too", () => {
  expect(shown(replay(recorded.subagent, true))).toEqual({ 'echo sub > sub.txt': ['write sub.txt', 0] })
})

test('a tool that has the name of nothing here is a tool as any', () => {
  expect(cardText({ id: 'x', name: 'changes', args: {}, status: 'error' })).toBe('changes ')
})

test('what a background command changed stays when its call says later that it runs, or ended after it', () => {
  const result = (state: string, more = {}) => ({ content: [], details: { async: { state, type: 'bash' }, ...more } })
  const last = result('completed', { changes: [file('/work/proj/a')] })
  const start = { type: 'tool_execution_start', toolCallId: 'c', toolName: 'bash', args: { command: 'x' } }
  const update = { type: 'tool_execution_update', toolCallId: 'c', partialResult: last }
  const end = { type: 'tool_execution_end', toolCallId: 'c', toolName: 'bash', result: result('running') }
  const message = { type: 'message_end', message: { role: 'toolResult', toolCallId: 'c', toolName: 'bash', ...result('running') } }
  for (const events of [[start, end, message, update], [start, end, update, message], [start, update, end, message]]) {
    const t = replay(events)
    expect([t.tools.c.status, changeRuns(t.tools.c, CWD).map((r) => r.args.path)]).toEqual(['done', ['a']])
  }
})

test('they show once the command ended, and once each', () => {
  const t = newTranscript()
  const seen: number[] = []
  for (const e of recorded.live.slice(0, recorded.live.findIndex((x) => x.type === 'tool_execution_end') + 3) as any[]) {
    applyEvent(t, e)
    const run = Object.values(t.tools)[0]
    if (run?.partial?.details?.changes || run?.result) seen.push(changeRuns(run).length)
  }
  expect(seen[0]).toBe(0)
  expect(seen.at(-1)).toBe(5)
  expect(new Set(seen)).toEqual(new Set([0, 5]))
})

test('the filter of the Changes panel has them, reopened too, a file gone or moved included', () => {
  for (const t of [live(), reopened()]) {
    const paths = [...touchedPaths([t], CWD)]
    expect(paths).toHaveLength(6 + 1 + 1 + 12 + 32)
    expect(paths).toEqual(expect.arrayContaining(['a.txt', 'novo arq.txt', 'del.txt', 'new.txt', 'old.txt', 'big.txt', 'fail.txt', 'ev.txt', 'n12.txt'].map((f) => `${CWD}/${f}`)))
    // The diffs of files outside git stay those of the agent's own edits.
    expect(agentDiffs([t], CWD).size).toBe(0)
  }
})

const run = (details: unknown, more: Partial<ToolRun> = {}): ToolRun => ({ id: 'c', name: 'bash', args: { command: 'x' }, status: 'done', result: { content: [], details }, ...more })
const file = (path: string, tool = 'write', inner: unknown = {}, args = {}) => ({ tool, args: { path, ...args }, inner })

describe('what omp lists', () => {
  test('in a form not known is left out, the rest shows', () => {
    const changes = [null, 'x', 7, [], {}, { tool: 'edit' }, { tool: 'rm', args: { path: '/a' } }, { tool: 'edit', args: { path: 3 } }, { tool: 'write', args: { path: '' } }, file('/w/ok', 'edit', null), file('/w/odd', 'edit', { diff: 5, path: [], move: {} }), file('/w/text', 'write', 'x', { content: 9 })]
    const runs = changeRuns(run({ changes }), '/w')
    expect(runs.map((r) => [r.name, r.args, r.result.details])).toEqual([
      ['edit', { path: 'ok' }, {}],
      ['edit', { path: 'odd' }, {}],
      ['write', { path: 'text' }, {}],
    ])
    expect(changeStats(runs)).toBeNull()
    for (const details of [undefined, null, 'x', [], { changes: 'x' }, { changes: {} }]) expect(changeCards(run(details))).toEqual([])
    for (const n of [0, -1, 1.5, '3', null]) expect(changesOmitted(run({ changesOmitted: n }))).toBe(0)
  })

  test('is of an ended bash or eval only', () => {
    const details = { changes: [file('/w/a')], changesOmitted: 2 }
    expect([changeRuns(run(details, { status: 'running' })).length, changesOmitted(run(details, { status: 'running' }))]).toEqual([0, 0])
    expect(changeRuns(run(details, { name: 'read' }))).toEqual([])
    expect(changeRuns(run(details, { status: 'error' }))).toHaveLength(1)
  })

  test('has a card for each of nine files, and one for ten', () => {
    const files = (n: number) => run({ changes: Array.from({ length: n }, (_, i) => file(`/w/${i}`)) })
    expect(changeCards(files(9)).map((c) => c.name)).toEqual(Array(9).fill('write'))
    expect(changeCards(files(10)).map((c) => c.name)).toEqual([BATCH])
  })

  test('counts the lines of new files as added', () => {
    const changes = [file('/w/a', 'edit', { diff: ' 1|x\n-2|y\n+2|z\n+3|k' }), file('/w/b', 'write', {}, { content: 'one\ntwo\n' }), file('/w/c', 'write', {}, { content: 'no end' }), file('/w/d', 'write', {}, { content: '' })]
    expect(changeStats(changeRuns(run({ changes })))).toEqual({ add: 5, del: 1 })
    expect(changeStats(changeRuns(run({ changes: [...changes, file('/w/e', 'edit', { diff: '', diffOmitted: true })] })))).toBeNull()
  })

  test('shows a path from the folder, and whole outside it', () => {
    const paths = (cwd: string, ...list: string[]) => changeRuns(run({ changes: list.map((p) => file(p)) }), cwd).map((r) => r.args.path)
    expect(paths('/w', '/w/a b.go', '/wide/c.go')).toEqual(['a b.go', '/wide/c.go'])
    expect(paths('/w/', '/w/a.go')).toEqual(['a.go'])
    expect(paths('/', '/a.go')).toEqual(['a.go'])
    expect(paths('C:\\Repo', 'c:\\repo\\src\\a.go', 'D:\\b.go')).toEqual(['src\\a.go', 'D:\\b.go'])
  })
})

test("a background command's files go to its call, and never over what its result says", () => {
  const tools: Record<string, ToolRun> = { a: run({ async: { state: 'running' } }, { id: 'a', status: 'running' }), b: run({ changes: [file('/w/own')] }, { id: 'b' }) }
  const job = (toolCallId: string): JobChanges => ({ toolCallId, changes: [file('/w/job')] })
  addJobChanges(tools, [job('a'), job('b'), job('gone')])
  expect([changeRuns(tools.a, '/w')[0].args.path, changeRuns(tools.b, '/w')[0].args.path, Object.keys(tools)]).toEqual(['job', 'own', ['a', 'b']])
})

// The list of a reopened conversation: what the history tells at once, what the
// session folder adds later, and one that runs again.
import { describe, expect, test, vi } from 'vitest'
import type { SavedSubagent } from './bridge'
import { agentEnded, agentEvent, evalCall, poolEnded, poolEvents, poolAnswer, worker } from './__fixtures__/evalSubagents'
import { ASSIGNED } from './__fixtures__/workpool'
import { Subagents } from './subagents.svelte'

vi.mock('./bridge', () => ({ errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, has: () => false }))

function reopened({ remote = false, live = [] as unknown[] } = {}) {
  const reads: { ids: string[]; pools: string[]; answer: (list: SavedSubagent[] | Error) => Promise<void> }[] = []
  const transcripts: ((messages: unknown[]) => Promise<void>)[] = []
  const settle = () => new Promise<void>((go) => setTimeout(go))
  const list = new Subagents({
    id: 'tab-1',
    call: (async (_tab: string, command: string) => (command === 'get_subagents' ? { subagents: live } : null)) as never,
    toast: () => {},
    looping: () => false,
    sessionFile: () => '/s/a.jsonl',
    transcriptOf: () => new Promise((go) => transcripts.push(async (m) => (go(m), settle()))),
    saved: (_file, ids, pools) => new Promise((go, no) => reads.push({ ids, pools, answer: async (r) => (r instanceof Error ? no(r) : go(r), settle()) })),
    remote,
  })
  return { list, reads, transcripts, shown: () => list.list.map((s) => [s.id, s.agent, s.status]) }
}
const loose: SavedSubagent = { id: 'Loose', agent: 'scout', task: `${ASSIGNED}Look\naround`, model: 'fake/model', startedAt: 12_000 }
const history = [...evalCall(10_000, ...poolEvents('fix')), agentEnded(20_000, 'Loose'), poolEnded(21_000, 'fix', poolAnswer('fix', ['fix-1-b1', 'fix-1', 'completed', 'A']))]

describe('what the session folder adds', () => {
  test('comes after the conversation shows, and completes what the history lacks', async () => {
    const { list, reads, shown } = reopened()
    await list.load(history)
    expect(shown()).toEqual([['Loose', '', 'completed']])
    expect(reads.map(({ ids, pools }) => ({ ids, pools }))).toEqual([{ ids: ['Loose'], pools: ['fix'] }])
    await reads[0].answer([loose, worker('fix-1', 'fix', 10_500), worker('gone-1', 'gone', 10_600)])
    expect(shown()).toEqual([['Loose', 'scout', 'completed'], ['fix-1', 'task', 'completed']])
    expect(list.byId.Loose).toMatchObject({ assignment: 'Look\naround', startedAt: 12_000, endedAt: 13_276, progress: { resolvedModel: 'fake/model' } })
  })

  test('is not asked of a conversation that used neither, nor of one on another machine', async () => {
    const plain = reopened()
    await plain.list.load([...evalCall(10_000), { role: 'user', content: 'hi', timestamp: 1 }])
    expect(plain.reads).toEqual([])
    const there = reopened({ remote: true })
    await there.list.load(history)
    expect(there.reads).toEqual([])
    expect(there.shown()).toEqual([['fix-1', '', 'completed'], ['Loose', '', 'completed']])
  })

  test('is dropped when another conversation took the place, and missed without harm', async () => {
    const { list, reads, shown } = reopened()
    await list.load(history)
    list.clear()
    await list.load([])
    await reads[0].answer([loose, worker('fix-1', 'fix', 10_500)])
    expect(shown()).toEqual([])
    await list.load(history)
    await reads[1].answer(new Error('no folder'))
    expect(shown()).toEqual([['Loose', '', 'completed']])
  })

  test('does not take the place of what omp says of one that runs', async () => {
    const { list, reads, shown } = reopened({ live: [{ id: 'fix-1', agent: 'task', status: 'running', task: 'now' }] })
    await list.load(history)
    list.lifecycle({ id: 'Loose', agent: 'Loose', status: 'started' })
    await reads[0].answer([loose, worker('fix-1', 'fix', 10_500)])
    expect(shown().sort()).toEqual([['Loose', 'scout', 'started'], ['fix-1', 'task', 'running']])
    expect(list.byId['fix-1'].task).toBe('now')
  })
})

describe('one that runs again after the conversation is reopened', () => {
  const user = (text: string, timestamp: number) => ({ role: 'user', timestamp, content: [{ type: 'text', text }] })
  const said = (text: string, timestamp: number) => ({ role: 'assistant', timestamp, content: [{ type: 'text', text }] })
  const says = (m: unknown) => [{ type: 'message_start', message: m }, { type: 'message_end', message: m }]
  const texts = (list: Subagents) => list.byId.Ok.transcript.messages.map((m) => m.content[0].text)
  const start = async () => {
    const r = reopened()
    await r.list.load(evalCall(10_000, agentEvent('Ok', 'completed')))
    await r.reads[0].answer([])
    return r
  }
  const live = (list: Subagents, ...messages: unknown[]) => messages.flatMap(says).forEach((event) => list.event({ id: 'Ok', event }))

  test('is the same row, with its agent, and goes on after the conversation on disk', async () => {
    const { list, transcripts, shown } = await start()
    // omp gives its id for its agent.
    list.lifecycle({ id: 'Ok', agent: 'Ok', status: 'started' })
    expect(shown()).toEqual([['Ok', 'task', 'started']])
    // omp saved the first messages of this run before the file was read.
    live(list, user('more', 500), said('again', 600))
    await transcripts[0]([user('do it', 100), said('done', 200), user('more', 500), said('again', 600)])
    live(list, said('and again', 700))
    expect(texts(list)).toEqual(['do it', 'done', 'more', 'again', 'and again'])
    expect(transcripts).toHaveLength(1)
    list.lifecycle({ id: 'Ok', agent: 'Ok', status: 'completed' })
    expect(shown()).toEqual([['Ok', 'task', 'completed']])
  })

  test('with its conversation open already, or being read', async () => {
    const { list, transcripts } = await start()
    void list.loadTranscript('Ok')
    await transcripts[0]([user('do it', 100), said('done', 200), user('more', 500)])
    live(list, user('more', 500), said('again', 600))
    expect(texts(list)).toEqual(['do it', 'done', 'more', 'again'])

    const other = await start()
    void other.list.loadTranscript('Ok')
    live(other.list, user('more', 500))
    await other.transcripts[0]([user('do it', 100)])
    live(other.list, said('again', 600))
    expect(texts(other.list)).toEqual(['do it', 'more', 'again'])
  })

  test('without a transcript to read, its live messages are kept', async () => {
    const { list, transcripts } = await start()
    live(list, user('more', 500))
    await transcripts[0]([])
    live(list, said('again', 600))
    expect(texts(list)).toEqual(['more', 'again'])
  })
})

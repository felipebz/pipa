import { describe, expect, test } from 'vitest'
import { frames, recording } from './__fixtures__/recordings'
import { btwFrame, injectOf, injectParts, latestTurn, runningTopic, topicsFrom, turnsOf, type BtwTopic } from './btw'

/** A topic as the list compares it: its turns' questions, answers and statuses. */
const shape = (r: BtwTopic) => turnsOf(r).map((x) => `${x.status}|${x.question}|${x.answer}`)

describe('btw frames', () => {
  test('rebuild the topics omp keeps in its history, deltas and all', () => {
    let topics: BtwTopic[] = []
    const streamed: string[] = []
    for (const f of frames('btw')) {
      const next = btwFrame(topics, f)
      if (!next) continue
      topics = next
      if (f.type === 'btw_delta') streamed.push(latestTurn(topics.find((r) => r.id === f.recordId)!).answer)
    }
    // The same topics, newest first, that get_btw_history gives when the conversation is reopened.
    const saved = topicsFrom((recording('reopen-btw').find((l) => l.pipa === 'response' && l.command === 'get_btw_history')?.data as { records?: unknown })?.records)
    expect(topics.map(shape)).toEqual(saved.map(shape))
    expect(topics.map((r) => latestTurn(r).status)).toEqual(['complete', 'cancelled', 'complete'])
    expect(runningTopic(topics)).toBeUndefined()
    // Each delta adds to the answer: what streamed is a start of what each topic ended with.
    expect(streamed.length).toBeGreaterThan(10)
    const finals = topics.flatMap((r) => turnsOf(r).map((x) => x.answer))
    for (const s of streamed) expect(finals.some((a) => a.startsWith(s))).toBe(true)
  })

  test('a cancelled question keeps what it had answered', () => {
    let topics: BtwTopic[] = []
    for (const f of frames('btw')) topics = btwFrame(topics, f) ?? topics
    const cancelled = topics.find((r) => r.question === 'answer slowly please')!
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.answer.length).toBeGreaterThan(0)
  })

  test('are the only frames they take', () => {
    expect(btwFrame([], { type: 'message_update' })).toBeNull()
    expect(btwFrame([], { type: 'btw_delta', recordId: 'gone', delta: 'x' })).toEqual([])
  })
})

describe('inject blocks', () => {
  test('give the prompt omp sends, from the answer itself', () => {
    const done = frames('btw').filter((f) => f.type === 'btw_record' && typeof f.inject === 'string')
    expect(done).toHaveLength(1)
    const record = done[0].record as BtwTopic
    expect(injectOf(latestTurn(record))).toBe(done[0].inject)
    // The first turn, asked without inject, has none.
    expect(injectOf(record)).toBeUndefined()
  })

  test('show while the model writes one, and count only when closed and done', () => {
    expect(injectParts('Sure.\n\n<inject>Stop and')).toEqual({ before: 'Sure.\n\n', inject: 'Stop and', after: '', closed: false })
    expect(injectParts('A <inject>one</inject> B <inject>two</inject> C')).toEqual({ before: 'A <inject>one</inject> B ', inject: 'two', after: ' C', closed: true })
    expect(injectParts('no block')).toBeNull()
    const turn = { question: 'q', answer: 'x <inject> run the tests </inject>', status: 'complete', createdAt: 1, updatedAt: 1 } as const
    expect(injectOf(turn)).toBe('run the tests')
    expect(injectOf({ ...turn, status: 'running' })).toBeUndefined()
    expect(injectOf({ ...turn, answer: 'x <inject> </inject>' })).toBeUndefined()
  })
})

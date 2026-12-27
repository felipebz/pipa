import { describe, expect, test } from 'vitest'
import { frames, recording } from './__fixtures__/recordings'
import { btwFrame, injectOf, injectParts, latestTurn, runningTopic, topicsFrom, turnsOf, type BtwTopic, type BtwTurn } from './btw'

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

  const turn = (answer: string, status: BtwTurn['status'] = 'complete'): BtwTurn => ({ question: ' why does it fail? ', answer, status, createdAt: 1, updatedAt: 1 })

  test('show while the model writes one, and count only when closed and done', () => {
    expect(injectParts(turn('Sure.\n\n<inject>Stop and', 'running'))).toEqual({ before: 'Sure.\n\n', text: 'Stop and', after: '', closed: false })
    expect(injectParts(turn('no block'))).toEqual({ before: 'no block', text: '', after: '', closed: false })
    expect(injectOf(turn('x <inject> run the tests </inject>'))).toBe('run the tests')
    expect(injectOf(turn('x <inject> run the tests </inject>', 'running'))).toBeUndefined()
    expect(injectOf(turn('x <inject>run the tests'))).toBeUndefined()
  })

  test.each(['<inject/>', '<inject />', '<inject></inject>', '<inject> \n </inject>'])('%j passes the question on', (tag) => {
    expect(injectParts(turn(`A ${tag} B`))).toEqual({ before: 'A ', text: 'why does it fail?', after: ' B', closed: true })
    expect(injectOf(turn(tag))).toBe('why does it fail?')
    expect(injectOf(turn(tag, 'running'))).toBeUndefined()
  })

  test('the last closed one counts, and no tag is left around it', () => {
    expect(injectParts(turn('A <inject>one</inject> B <inject>two</inject> C'))).toEqual({ before: 'A one B ', text: 'two', after: ' C', closed: true })
    expect(injectParts(turn('A <inject>one</inject> B <inject/> C'))).toEqual({ before: 'A one B ', text: 'why does it fail?', after: ' C', closed: true })
    expect(injectParts(turn('A <inject>one</inject> B <inject></inject> C'))).toEqual({ before: 'A one B ', text: 'why does it fail?', after: ' C', closed: true })
    expect(injectParts(turn('A <inject/> B <inject>two</inject> C'))).toEqual({ before: 'A  B ', text: 'two', after: ' C', closed: true })
    // An opening with no end after it does not take the place of a closed one.
    expect(injectParts(turn('A <inject/> B <inject>two'))).toEqual({ before: 'A ', text: 'why does it fail?', after: ' B two', closed: true })
  })

  test.each(['Sure. <inject/>', 'Sure. <inject />', 'Sure. <inject></inject>', 'Sure. <inject>Stop it</inject>'])('%j never shows a piece of a tag as it is written', (answer) => {
    for (let n = 1; n <= answer.length; n++) {
      const { before, text, after } = injectParts(turn(answer.slice(0, n), 'running'))
      expect('Sure. '.startsWith(before)).toBe(true)
      expect(['', 'why does it fail?'].includes(text) || 'Stop it'.startsWith(text)).toBe(true)
      expect(after).toBe('')
    }
  })

  test('a follow-up passes its own question on, not the topic\'s', () => {
    const topic: BtwTopic = { ...turn('An answer.'), id: 't', followUps: [{ ...turn('Yes. <inject/>'), question: 'and on Windows?' }] }
    expect(turnsOf(topic).map(injectOf)).toEqual([undefined, 'and on Windows?'])
  })
})

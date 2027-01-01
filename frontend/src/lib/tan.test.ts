import { describe, expect, test } from 'vitest'
import { dispatched, ended, frames, recorded } from './__fixtures__/tan'
import { tanOf, tanWork } from './tan'
import { addCommand, applyEvent, fromHistory, keepTail, newTranscript, noteTan, type Transcript } from './transcript'
import { readSubagentHistory } from './subagents'
import { withoutSubagents, parseJobs, type JobsList } from './jobs'

const user = (text: string, timestamp: number) => ({ role: 'user', content: [{ type: 'text', text }], timestamp })
const reply = (text: string, timestamp: number) => ({ role: 'assistant', content: [{ type: 'text', text }], timestamp, stopReason: 'stop' })
/** What shows: the cards as "id: report", anything else by its text. */
const shown = (t: Transcript) =>
  t.messages.filter((m) => m.display !== false).map((m) => (m.tan ? `${m.tan.id}: ${m.tan.end ? m.tan.end.report || '-' : '…'}` : (m.command ?? (typeof m.content === 'string' ? m.content : m.content[0]?.text))))
const see = (t: Transcript, ...messages: object[]) => messages.flatMap(frames).forEach((f) => applyEvent(t, f))

test('the work of a typed /tan is read as omp does', () => {
  expect(['/tan fix it', ' /tan:fix it ', '/tan\n two\nlines', '/tan', '/tango x', 'tan x'].map(tanWork)).toEqual(['fix it', 'fix it', 'two\nlines', '', '', ''])
})

test('only what omp shows the user of a /tan is its', () => {
  expect(tanOf(recorded('A', 'x'))).toBeNull()
  expect(tanOf({ role: 'custom', customType: 'async-result', details: { agentId: 'A' } })).toBeNull()
  expect(tanOf({ role: 'custom', customType: 'tan-result', details: null })).toBeNull()
  expect(tanOf(ended('A', 'x', '(no output)'))?.end).toMatchObject({ failed: false, report: '', durationMs: 4000 })
})

describe('the card', () => {
  test('takes the place of the command, and its result goes in it', () => {
    const t = newTranscript()
    see(t, user('hi', 1))
    const key = addCommand(t, '/tan  look')
    see(t, user('and now?', 2), dispatched('A', 'look'))
    expect(shown(t)).toEqual(['hi', 'A: …', 'and now?'])
    see(t, ended('A', 'look', 'Fine.'), recorded('A', 'look'))
    expect(shown(t)).toEqual(['hi', 'A: Fine.', 'and now?'])
    expect(t.messages[1].key).toBe(key)
  })

  test('two at once, of the same work too, have one each', () => {
    const t = newTranscript()
    addCommand(t, '/tan one')
    addCommand(t, '/tan same')
    addCommand(t, '/tan same')
    see(t, dispatched('B', 'same'), dispatched('A', 'one'), dispatched('B-2', 'same'), ended('B-2', 'same', '2'), ended('A', 'one', '1'), ended('B', 'same', '3'))
    expect(shown(t).sort()).toEqual(['A: 1', 'B-2: 2', 'B: 3'])
    expect(shown(t)[0]).toBe('A: 1')
  })

  test('one refused keeps its command, and the next of the same work takes its own', () => {
    const t = newTranscript()
    addCommand(t, '/tan look')
    addCommand(t, '/tan look')
    see(t, dispatched('A', 'look'))
    expect(shown(t)).toEqual(['/tan look', 'A: …'])
  })

  test('made during a reply of what the agent says, it stays one when the messages come', () => {
    const t = newTranscript()
    see(t, user('hi', 1))
    noteTan(t, { id: 'A', work: 'look' })
    see(t, reply('Done', 3), dispatched('A', 'look', 2), ended('A', 'look', 'Fine.'))
    expect(shown(t)).toEqual(['hi', 'A: Fine.', 'Done'])
  })
})

describe('a conversation read again', () => {
  // As omp records it: what started during the reply comes after it.
  const saved = [user('hi', 1000), reply('Working', 1100), reply('Done', 9000), dispatched('A', 'look', 3000), dispatched('B', 'cut', 3500), ended('A', 'look', 'Fine.', 6000), user('next', 10_000), recorded('A', 'look', 6000)]

  test('has each card where the /tan started', () => {
    const t = fromHistory(saved)
    expect(shown(t)).toEqual(['hi', 'Working', 'A: Fine.', 'B: …', 'Done', 'next'])
    t.messages.forEach((m, i) => expect(t.index[m.key]).toBe(i))
  })

  test('has the card of one whose start was compacted, and none above the summary', () => {
    const summary = { role: 'compactionSummary', summary: 'x', tokensBefore: 9, timestamp: 8000 }
    expect(shown(fromHistory([summary, ended('A', 'look', 'Fine.', 6000), user('next', 10_000)])).slice(1)).toEqual(['A: Fine.', 'next'])
  })

  test('does not get a second card from what was on screen', () => {
    const before = fromHistory(saved.slice(0, 2))
    noteTan(before, { id: 'A', work: 'look' })
    noteTan(before, { id: 'C', work: 'lost' })
    const t = fromHistory(saved)
    keepTail(t, before)
    expect(shown(t).filter((x) => /^[ABC]:/.test(x!))).toEqual(['A: Fine.', 'B: …', 'C: …'])
  })

  test('keeps the cards that went down with omp before it recorded them, where they were', () => {
    // omp saved what came after them.
    const before = fromHistory(saved.slice(0, 2))
    for (const id of ['X', 'Y']) noteTan(before, { id, work: id })
    see(before, reply('Done', 9000))
    const t = fromHistory(saved.slice(0, 3))
    keepTail(t, before)
    expect(shown(t)).toEqual(['hi', 'Working', 'X: …', 'Y: …', 'Done'])
    t.messages.forEach((m, i) => expect(t.index[m.key]).toBe(i))
  })

  test('tells of its agent: one without an end was interrupted, and a silent end is not known', () => {
    const h = readSubagentHistory([...saved, dispatched('S', 'hush', 20_000), ended('S', 'hush', '(no output)', 21_000), ended('F', 'boom', 'no key', 30_000, { failed: true })])
    expect(h.agents.map((a) => [a.id, a.agent, a.status, a.assignment, a.startedAt, a.durationMs])).toEqual([
      ['A', 'tan', 'completed', 'look', 3000, 4000],
      ['B', 'tan', 'aborted', 'cut', 3500, undefined],
      ['S', 'tan', '', 'hush', 20_000, 4000],
      ['F', 'tan', 'failed', 'boom', 26_000, 4000],
    ])
    expect([...h.tans]).toEqual(['A', 'B', 'S', 'F'])
  })
})

test('its job, whose id is not its agent\'s, is not listed beside its subagent', () => {
  const list = parseJobs('Background Jobs\nRunning: 2\n\n```text\n[tan-run] task (running) — 2s\n  /tan run sleep 2\n[sh-1] bash (running) — 1m\n  make\n```') as JobsList
  expect(withoutSubagents(list, () => false)).toMatchObject({ running: 1, rows: [{ id: 'sh-1' }] })
})

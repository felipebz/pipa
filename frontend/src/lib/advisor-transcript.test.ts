import { expect, test } from 'vitest'
import { applyEvent, fromHistory, newTranscript } from './transcript'

// An advisor card as omp sends it: a custom message whose text is for the
// model (the <advisory> blocks) and whose details hold the notes to show.
const NOTES = [
  { note: 'The retry loop has no cap: **bound it**.', severity: 'blocker', advisor: 'reliability', turn: 3 },
  { note: 'Consider a table for the cases.', severity: 'concern', turn: 3, turnsAgo: 1 },
  { note: 'Rename `x` to something readable.', severity: 'nit', turn: 2, turnsAgo: 2 },
]
const message = {
  role: 'custom',
  customType: 'advisor',
  display: true,
  attribution: 'agent',
  timestamp: 1000,
  content: '<advisory severity="blocker" guidance="weigh, don\'t blindly obey">\nThe retry loop has no cap\n</advisory>',
  details: { notes: NOTES },
}
const EXPECTED = [
  { note: 'The retry loop has no cap: **bound it**.', severity: 'blocker', advisor: 'reliability', turn: 3 },
  { note: 'Consider a table for the cases.', severity: 'concern', turn: 3, turnsAgo: 1 },
  { note: 'Rename `x` to something readable.', severity: 'nit', turn: 2, turnsAgo: 2 },
]

test('a card that comes live carries its notes, with the three severities', () => {
  const t = newTranscript()
  applyEvent(t, { type: 'message_start', messageId: 'm1', message })
  applyEvent(t, { type: 'message_end', messageId: 'm1', message })
  expect(t.messages).toHaveLength(1)
  expect(t.messages[0].advisor).toEqual(EXPECTED)
  expect(t.messages[0].streaming).toBe(false)
})

test('the same card in a conversation that is reopened', () => {
  const t = fromHistory([
    { role: 'user', content: [{ type: 'text', text: 'hello' }], timestamp: 1 },
    { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], timestamp: 2 },
    message,
  ])
  expect(t.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'custom'])
  expect(t.messages[2].advisor).toEqual(EXPECTED)
})

test('a card nests in a reply that streams: the reply goes on and the card stands apart', () => {
  const t = newTranscript()
  applyEvent(t, { type: 'message_start', messageId: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Working' }] } })
  applyEvent(t, { type: 'message_start', messageId: 'm1', message })
  applyEvent(t, { type: 'message_end', messageId: 'm1', message })
  applyEvent(t, { type: 'message_end', messageId: 'a1', message: { role: 'assistant', content: [{ type: 'text', text: 'Working on it.' }] } })
  expect(t.messages.map((m) => [m.role, !!m.advisor])).toEqual([
    ['assistant', false],
    ['custom', true],
  ])
  expect(t.messages[0].content).toEqual([{ type: 'text', text: 'Working on it.' }])
})

test('another custom message, or a card without notes, carries none', () => {
  const t = fromHistory([
    { role: 'custom', customType: 'skill-prompt', display: true, content: 'x', details: { name: 'review' } },
    { ...message, details: {} },
  ])
  expect(t.messages.map((m) => m.advisor)).toEqual([undefined, undefined])
})

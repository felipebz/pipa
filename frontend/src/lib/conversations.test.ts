import { expect, test } from 'vitest'
import type { SessionSummary } from './bridge'
import { findConversation } from './conversations.svelte'

const conv = (id: string, more = {}) => ({ id, file: `/s/w/2026_${id}.jsonl`, cwd: '/w', title: '', preview: '', profile: '', ...more }) as unknown as SessionSummary

test('an address leads to its conversation, by the id or the start only one has, or to a branch folded into a row', () => {
  const list = [conv('01a2-new', { family: ['/s/w/2026_01a2-old.jsonl'], profile: 'work' }), conv('77bb')]
  expect(findConversation(list, 'session://77bb')).toMatchObject({ file: '/s/w/2026_77bb.jsonl', cwd: '/w' })
  expect(findConversation(list, 'session://77?detail=brief')?.file).toBe('/s/w/2026_77bb.jsonl')
  expect(findConversation(list, 'session://01a2-old')).toMatchObject({ file: '/s/w/2026_01a2-old.jsonl', cwd: '/w', profile: 'work' })
  expect(findConversation(list, 'session://01a2')).toBeUndefined()
  expect(findConversation(list, 'session://dead')).toBeUndefined()
})

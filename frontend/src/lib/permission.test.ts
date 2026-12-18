import { describe, expect, test } from 'vitest'
import { approvalTarget } from './permission'
import { newTranscript, type ToolRun } from './transcript'
import type { Subagent } from './tab.svelte'

const run = (id: string, name: string): ToolRun => ({ id, name, args: {}, status: 'pending' })

describe('approval target', () => {
  const main = newTranscript()
  main.tools.call_eval = run('call_eval', 'eval')
  const sub = { id: 'Runner', transcript: newTranscript() } as Subagent
  sub.transcript.tools.call_bash = run('call_bash', 'bash')
  const select = { id: 'r1', method: 'select', approval: true }

  test("a subagent's call is found in its transcript", () => {
    expect(approvalTarget({ ...select, toolCallId: 'call_bash' }, main, [sub])).toMatchObject({ run: { name: 'bash' }, nested: false, subagent: { id: 'Runner' } })
  })

  test('the call itself wins over the one it runs in', () => {
    main.tools.inner = run('inner', 'write')
    expect(approvalTarget({ ...select, toolCallId: 'inner', parentToolCallId: 'call_eval' }, main, [])).toMatchObject({ run: { name: 'write' }, nested: false })
    expect(approvalTarget({ ...select, toolCallId: 'unknown', parentToolCallId: 'call_eval' }, main, [])).toMatchObject({ run: { name: 'eval' }, nested: true })
  })

  test('only approvals have one', () => {
    expect(approvalTarget({ ...select, approval: undefined, toolCallId: 'call_eval' }, main, [])).toBeNull()
    expect(approvalTarget({ id: 'r2', method: 'confirm', approval: true, toolCallId: 'call_eval' }, main, [])).toBeNull()
  })
})

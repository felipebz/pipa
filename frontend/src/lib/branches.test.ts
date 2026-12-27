import { describe, expect, test } from 'vitest'
import { recording } from './__fixtures__/recordings'
import { SessionTree } from './branches'
import { trimEntries } from './__fixtures__/entries'

const lines = recording('branches')
const responses = (command: string) => lines.filter((l) => l.pipa === 'response' && l.command === command)
/** The tree and transcript after the last move: the first branch of the second prompt, of four. */
const last = trimEntries(responses('get_entries').at(-1)!.data)
const tree = new SessionTree(last.entries, last.leafId)
const messages = responses('get_messages').at(-1)!.data as { role: string; timestamp?: number }[]

describe('SessionTree', () => {
  test('ties every message of the transcript to its entry on the active path', () => {
    const ids = messages.map((m) => tree.entryOf(m))
    expect(ids.every(Boolean)).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
    const users = messages.flatMap((m, i) => (m.role === 'user' ? [tree.get(ids[i]!)?.text] : []))
    expect(users).toEqual(['first question', 'second question'])
  })

  test('counts the branches at a prompt, oldest first', () => {
    const [first, second] = messages.filter((m) => m.role === 'user').map((m) => tree.entryOf(m)!)
    expect(tree.siblings(first)).toEqual({ ids: [first], index: 0 })
    const sib = tree.siblings(second)
    expect(sib.index).toBe(0)
    expect(sib.ids.map((id) => tree.get(id)?.text)).toEqual(['second question', 'second question edited', 'second question edited', 'second question edited'])
    expect(tree.branched).toBe(true)
  })

  test('a copy is cut at the last thing said on the active path, after a message at least', () => {
    expect(tree.tip).toBe(tree.entryOf(messages.at(-1)!))
    const path = (...types: string[]) => new SessionTree(types.map((type, i) => ({ id: `e${i}`, parentId: i ? `e${i - 1}` : undefined, type, time: '' })), `e${types.length - 1}`).tip
    expect(path('message', 'custom_message', 'mode_change', 'compaction')).toBe('e1')
    expect([path('custom_message', 'mode_change'), new SessionTree([], '').tip]).toEqual(['', ''])
  })

  test('switching to a branch lands on its newest end', () => {
    const second = tree.entryOf(messages.filter((m) => m.role === 'user')[1])!
    for (const id of tree.siblings(second).ids) {
      const leaf = tree.get(tree.branchLeaf(id))!
      // each branch ends after its answer, never on the prompt itself
      expect(leaf.role === 'user' && leaf.type === 'message').toBe(false)
      let p: string | undefined = leaf.id
      while (p && p !== id) p = tree.get(p)?.parentId
      expect(p, `${leaf.id} is under ${id}`).toBe(id)
    }
  })

  test('draws the tree as omp does: side branches nested above the active one', () => {
    const rows = tree.rows()
    const shape = rows.map((r) => `${r.depth}${r.start ? '↳' : ' '}${r.active ? '•' : ' '}${r.kind}:${r.text.slice(0, 20)}`)
    expect(shape).toEqual([
      '0 •user:first question',
      '0 •assistant:Sure! Here is a quic',
      '1↳ user:second question edit',
      '1  assistant:Sure! Here is a quic',
      '1↳ user:second question edit',
      '1  assistant:Sure! Here is a quic',
      '1↳ user:second question edit',
      '1  assistant:Sure! Here is a quic',
      '0 •user:second question',
      '0 •assistant:Sure! Here is a quic',
    ])
    // the leaf is the answer of the active branch, the last row
    expect(rows.filter((r) => r.leaf)).toEqual([rows.at(-1)])
  })

  test('a message not yet in the entries has no entry', () => {
    expect(tree.entryOf({ role: 'user', timestamp: 1 })).toBeUndefined()
    expect(tree.entryOf({ role: 'user' })).toBeUndefined()
  })
})

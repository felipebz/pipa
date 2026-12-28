import { describe, expect, test } from 'vitest'
import { recording } from './__fixtures__/recordings'
import { SessionTree, type Entry } from './branches'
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

describe('the row of the current point', () => {
  let n = 0
  const entry = (id: string, parentId: string, type: string, more: Partial<Entry> = {}): Entry => ({ id, parentId: parentId || undefined, type, time: new Date(++n * 1000).toISOString(), ...more })
  const user = (id: string, parentId: string) => entry(id, parentId, 'message', { role: 'user', text: id })
  const reply = (id: string, parentId: string, text = id) => entry(id, parentId, 'message', { role: 'assistant', text })
  const talk = () => [user('u1', ''), reply('a1', 'u1'), user('u2', 'a1'), reply('a2', 'u2')]
  /** The rows marked as the current point, and where the tree says it is. */
  const at = (entries: Entry[], leaf: string) => {
    const tree = new SessionTree(entries, leaf)
    return { marked: tree.rows().flatMap((r) => (r.leaf ? [r.id] : [])), leafId: tree.leafId }
  }

  test("omp's record of a reopened conversation at the end: the reply above it", () => {
    expect(at([...talk(), entry('s1', 'a2', 'session_activation')], 's1')).toEqual({ marked: ['a2'], leafId: 's1' })
  })

  test('several records in a row, of any type, and the tool results among them', () => {
    const end = [reply('call', 'a2', ''), entry('r', 'call', 'message', { role: 'toolResult', text: 'out' }), entry('s1', 'r', 'session_activation'), entry('m', 's1', 'model_change'), entry('x', 'm', 'not_known_yet'), entry('s2', 'x', 'session_activation')]
    expect(at([...talk(), ...end], 's2')).toEqual({ marked: ['a2'], leafId: 's2' })
  })

  test('with branches: the one on the active path, not the newest', () => {
    const forked = [...talk(), user('u3', 'a1'), reply('a3', 'u3')]
    expect(at([...forked, entry('s1', 'a2', 'session_activation')], 's1').marked).toEqual(['a2'])
    expect(at([...forked, entry('s1', 'a3', 'session_activation')], 's1').marked).toEqual(['a3'])
    // On the message they branch from, with records below it on a branch of their own.
    expect(at([...forked, entry('s1', 'a1', 'session_activation')], 's1').marked).toEqual(['a1'])
  })

  test('a label at the end, on its own and over a record', () => {
    const label = (parentId: string) => entry('l', parentId, 'label', { targetId: 'a1', label: 'plan' })
    expect(at([...talk(), label('a2')], 'l')).toEqual({ marked: ['a2'], leafId: 'a2' })
    expect(at([...talk(), entry('s1', 'a2', 'session_activation'), label('s1')], 'l')).toEqual({ marked: ['a2'], leafId: 's1' })
  })

  test('a reply without text that is the current point is a row, and the one marked', () => {
    expect(at([...talk(), reply('a3', 'a2', '')], 'a3')).toEqual({ marked: ['a3'], leafId: 'a3' })
  })

  test('nothing said yet: none', () => {
    expect(at([entry('s1', '', 'session_activation')], 's1').marked).toEqual([])
    expect(at([], '').marked).toEqual([])
  })
})

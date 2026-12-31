import { describe, expect, test } from 'vitest'
import { draftFrom, insertChip, rebase, serialize, snapSelection } from './chips'
import type { SessionSummary } from './bridge'
import { setConversations } from './conversations.svelte'
import {
  mentionParts,
  mentionText,
  modelOptions,
  modelTokenAt,
  registeredMentions,
  resolveSelector,
  splitLevel,
  type PickerRow,
} from './modelMentions'

const deep: PickerRow = { provider: 'fake', id: 'fake-deep-model', name: 'Fake Deep Model', thinking: ['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh'] }
const text: PickerRow = { provider: 'fake', id: 'fake-text-model', name: 'Fake Text Model' }
const colon: PickerRow = { provider: 'ollama', id: 'qwen3:8b', name: 'Qwen3 8B' }
const role: PickerRow = { provider: 'fake', id: 'fake-deep-model', name: 'Fake Deep Model', role: 'smol' }
const rows = [deep, text, colon, role]

/** A picker that keeps the rows whose selector holds the query, as omp's fuzzy ranking would. */
const picker = async (q: string) => rows.filter((r) => `${r.provider}/${r.id}`.includes(q.split(':')[0]))
const lookup = async (token: string) => {
  const m = resolveSelector(token.slice(1), rows)
  return m && { token: `^${m.selector}`, name: m.name }
}

describe('the ^ token at the caret', () => {
  test('starts the line or follows whitespace, and runs to the next space', () => {
    expect(modelTokenAt('^', 1)).toEqual({ start: 0, end: 1, query: '' })
    expect(modelTokenAt('ask ^fake/de now', 9)).toEqual({ start: 4, end: 12, query: 'fake' })
    expect(modelTokenAt('a\n^op', 5)).toEqual({ start: 2, end: 5, query: 'op' })
  })

  test('is no token inside a word or after the next space', () => {
    expect(modelTokenAt('x^op', 4)).toBeNull()
    expect(modelTokenAt('^op ', 4)).toBeNull()
  })

  test('a level being typed after a colon', () => {
    expect(splitLevel('deep:')).toEqual({ base: 'deep', typed: '' })
    expect(splitLevel('deep:HI')).toEqual({ base: 'deep', typed: 'hi' })
    expect(splitLevel('deep')).toBeNull()
    expect(splitLevel(':hi')).toBeNull()
    expect(splitLevel('ollama/qwen3:8b')).toBeNull()
  })
})

describe('the models offered', () => {
  test('are the picker models, without its quick role rows', async () => {
    expect(await modelOptions('fake', picker)).toEqual([
      { selector: 'fake/fake-deep-model', name: 'Fake Deep Model' },
      { selector: 'fake/fake-text-model', name: 'Fake Text Model' },
    ])
  })

  test('after a colon, the levels the best models have, matching what was typed', async () => {
    expect(await modelOptions('fake:h', picker)).toEqual([{ selector: 'fake/fake-deep-model:high', name: 'Fake Deep Model · high' }])
    expect((await modelOptions('fake:', picker)).map((o) => o.selector)).toEqual(
      ['minimal', 'low', 'medium', 'high', 'xhigh'].map((l) => `fake/fake-deep-model:${l}`),
    )
  })

  test('a model whose id has the colon comes before levels', async () => {
    const withLevels = async (q: string) => (q.startsWith('ollama') ? [{ ...colon, thinking: ['off', 'low'] }] : [])
    expect(await modelOptions('ollama/qwen3:', withLevels)).toEqual([
      { selector: 'ollama/qwen3:8b', name: 'Qwen3 8B' },
      { selector: 'ollama/qwen3:8b:low', name: 'Qwen3 8B · low' },
    ])
  })
})

describe('a selector names a model', () => {
  test('by its exact provider/id, with a level it has', () => {
    expect(resolveSelector('fake/fake-text-model', rows)).toEqual({ selector: 'fake/fake-text-model', name: 'Fake Text Model' })
    expect(resolveSelector('fake/fake-deep-model:high', rows)).toEqual({ selector: 'fake/fake-deep-model:high', name: 'Fake Deep Model · high' })
    expect(resolveSelector('ollama/qwen3:8b', rows)?.name).toBe('Qwen3 8B')
  })

  test('an abbreviated level is spelled out, auto is no level', () => {
    expect(resolveSelector('fake/fake-deep-model:hi', rows)?.selector).toBe('fake/fake-deep-model:high')
    expect(resolveSelector('fake/fake-deep-model:auto', rows)).toEqual({ selector: 'fake/fake-deep-model', name: 'Fake Deep Model' })
  })

  test('not by a part of its id, a level it lacks or an ambiguous one', () => {
    expect(resolveSelector('fake/fake-deep', rows)).toBeNull()
    expect(resolveSelector('fake/fake-text-model:high', rows)).toBeNull()
    expect(resolveSelector('fake/fake-deep-model:m', rows)).toBeNull()
    expect(resolveSelector('fake/fake-deep-model:off', rows)).toBeNull()
  })
})

describe('a chip in the draft', () => {
  test('replaces the token with the model name and a space, and is sent as the token', () => {
    const r = insertChip('ask ^fa', [], { start: 4, end: 7 }, { token: '^fake/fake-deep-model:high', name: 'Fake Deep Model · high' })
    expect(r.text).toBe('ask Fake Deep Model · high ')
    expect(r.chips).toEqual([{ start: 4, end: 26, token: '^fake/fake-deep-model:high' }])
    expect(r.caret).toBe(27)
    expect(serialize(r.text + 'to review', r.chips)).toBe('ask ^fake/fake-deep-model:high to review')
  })

  test('moves the chips after it', () => {
    const first = insertChip('^a and ^b', [], { start: 7, end: 9 }, { token: '^p/b', name: 'B' })
    const both = insertChip(first.text, first.chips, { start: 0, end: 2 }, { token: '^p/a', name: 'Model A' })
    expect(both.text).toBe('Model A and B ')
    expect(serialize(both.text, both.chips)).toBe('^p/a and ^p/b ')
  })

  test('is sent apart from the words around it, keeping punctuation after it', () => {
    const chips = [{ start: 1, end: 2, token: '^p/m' }]
    expect(serialize('(M), ok', chips)).toBe('( ^p/m), ok')
    expect(serialize('xMy', chips)).toBe('x ^p/m y')
  })

  test('stays when the text around it changes, and goes when an edit cuts it', () => {
    const chips = [{ start: 4, end: 14, token: '^fake/fake-model' }]
    expect(rebase(chips, 'ask Fake Model', 'Fask Fake Model', 1)).toEqual([{ start: 5, end: 15, token: '^fake/fake-model' }])
    // Typing the chip's first letter before it: the change is where the caret is.
    expect(rebase(chips, 'ask Fake Model', 'ask FFake Model', 5)).toEqual([{ start: 5, end: 15, token: '^fake/fake-model' }])
    expect(rebase(chips, 'ask Fake Model', 'ask Fake Model!', 15)).toEqual(chips)
    expect(rebase(chips, 'ask Fake Model', 'ask Fake Mode', 13)).toEqual([])
    expect(rebase(chips, 'ask Fake Model', 'ask ', 4)).toEqual([])
  })

  test('is never cut by the caret or a selection', () => {
    const chips = [{ start: 4, end: 14, token: '^p/m' }]
    expect(snapSelection(chips, 6, 6)).toEqual([4, 4])
    expect(snapSelection(chips, 12, 12)).toEqual([14, 14])
    expect(snapSelection(chips, 2, 6)).toEqual([2, 14])
    expect(snapSelection(chips, 6, 16)).toEqual([4, 16])
    expect(snapSelection(chips, 4, 4)).toEqual([4, 4])
  })

  test('comes back from text omp gave back, keeping punctuation and unknown tokens as text', async () => {
    const d = await draftFrom('compare ^fake/fake-deep-model:high with ^fake/fake-text-model, and ^nope/x stays literal', lookup)
    expect(d.text).toBe('compare Fake Deep Model · high with Fake Text Model, and ^nope/x stays literal')
    expect(d.chips.map((c) => [d.text.slice(c.start, c.end), c.token])).toEqual([
      ['Fake Deep Model · high', '^fake/fake-deep-model:high'],
      ['Fake Text Model', '^fake/fake-text-model'],
    ])
    expect(serialize(d.text, d.chips)).toBe('compare ^fake/fake-deep-model:high with ^fake/fake-text-model, and ^nope/x stays literal')
  })
})

describe('a conversation in the draft', () => {
  const id = '01a2c953-e0d3-74df-b79f-90fdcf2e7e9e'
  const named = async (token: string) => (token.startsWith('session://') ? { token, name: 'The parser' } : null)

  test('is sent as its address, next to what omp lets an address be next to, and apart from the rest', () => {
    const chips = [{ start: 1, end: 2, token: 'session://a' }]
    expect(serialize('(M), ok', chips)).toBe('(session://a), ok')
    expect(serialize('"M"s', chips)).toBe('"session://a"s')
    expect(serialize('xMy', chips)).toBe('x session://a y')
  })

  test('comes back as a chip from text omp gave back, and goes again as it was', async () => {
    for (const given of [`see session://${id}, and (session://${id}).`, `session://${id}`, `^nope/x "session://${id}" \`session://${id}?detail=brief\``]) {
      const d = await draftFrom(given, named)
      expect(d.text).not.toContain('session:')
      expect(d.chips.every((c) => d.text.slice(c.start, c.end) === 'The parser')).toBe(true)
      expect(serialize(d.text, d.chips)).toBe(given)
    }
  })

  test('is not an address with a path, nor one in a word', async () => {
    const given = `xsession://${id} session://${id}/notes`
    expect(await draftFrom(given, named)).toEqual({ text: given, chips: [] })
  })
})

describe('a prompt in the conversation', () => {
  const richText = [
    'compare ',
    { type: 'model', selector: 'fake/fake-deep-model:high', name: 'Fake Deep Model · high', agent: 'm1' },
    ' with ',
    { type: 'model', selector: 'fake/fake-text-model', name: 'Fake Text Model', agent: 'm2' },
    ', and ^nope/x stays literal',
    { type: 'image', n: 1 },
  ]
  const prompt = 'compare ^fake/fake-deep-model:high with ^fake/fake-text-model, and ^nope/x stays literal'

  test('shows the mentions omp registered as their names', () => {
    const mentions = registeredMentions(richText)
    expect(mentions?.map((m) => m.agent)).toEqual(['m1', 'm2'])
    expect(mentionParts(prompt, mentions)).toEqual([
      { text: 'compare ' },
      { text: 'Fake Deep Model · high', mention: mentions![0] },
      { text: ' with ' },
      { text: 'Fake Text Model', mention: mentions![1] },
      { text: ', and ^nope/x stays literal' },
    ])
    expect(registeredMentions(['plain'])).toBeUndefined()
  })

  test('a repeated model takes the next token, not one inside a longer selector', () => {
    const m = registeredMentions([{ type: 'model', selector: 'p/a', name: 'A' }, ' ', { type: 'model', selector: 'p/a', name: 'A' }])
    expect(mentionText('^p/ab ^p/a and ^p/a', m)).toBe('^p/ab A and A')
  })

  test('shows a conversation by the title the list has, else by the label omp gave it', () => {
    const m = registeredMentions(['see ', { type: 'mention', url: 'session://a1', category: 'chat', label: 'The parser and its ma…' }, ' ', { type: 'mention', url: 'git://diff', category: 'vcs', label: 'uncommitted' }])
    expect(m).toEqual([{ url: 'session://a1', name: 'The parser and its ma…' }])
    const said = 'see (session://a1) git://diff'
    expect(mentionText(said, m)).toBe('see (The parser and its ma…) git://diff')
    setConversations([{ id: 'a1', title: 'The parser and its many cases', preview: '' } as SessionSummary])
    expect(mentionText(said, m)).toBe('see (The parser and its many cases) git://diff')
    setConversations([])
  })

  test('shows mention tags, the current and the older form, as their names', () => {
    const tagged = 'ask <MDL id="1" agent="m1" name="GPT &amp; Co · high"/> and <model agent="m2" name="Claude"/> to review'
    const parts = mentionParts(tagged, undefined)
    expect(parts.map((p) => p.text).join('')).toBe('ask GPT & Co · high and Claude to review')
    expect(parts.filter((p) => p.mention).map((p) => p.mention?.agent)).toEqual(['m1', 'm2'])
    expect(mentionText('<MDL agent="x" name="no"/>', undefined)).toBe('<MDL agent="x" name="no"/>')
  })
})

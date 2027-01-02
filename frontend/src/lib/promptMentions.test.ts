// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest'
import type { GitRefs, SessionSummary } from './bridge'
import { setConversations } from './conversations.svelte'
import { rememberCommits } from './gitRefs.svelte'
import { registeredMentions } from './modelMentions'
import { addressName, mentionParts, mentionText, withNames } from './promptMentions'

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
    expect(m).toEqual([{ url: 'session://a1', name: 'The parser and its ma…' }, { url: 'git://diff', name: 'uncommitted' }])
    const said = 'see (session://a1) git://diff'
    expect(mentionText(said, m)).toBe('see (The parser and its ma…) Uncommitted changes')
    setConversations([{ id: 'a1', title: 'The parser and its many cases', preview: '' } as SessionSummary])
    expect(mentionText(said, m)).toBe('see (The parser and its many cases) Uncommitted changes')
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

test("an address shows what pipa knows it to be, else omp's label", () => {
  const conv = { id: '0123456789', title: '', preview: 'first\n  message ' + 'x'.repeat(60) } as SessionSummary
  setConversations([conv])
  expect(addressName('session://0123456789', 'label')).toMatch(/^first message x+…$/)
  expect(addressName('session://abcdefghij', 'label')).toBe('label')
  setConversations([])
  expect(addressName('git://diff', 'uncommitted')).toBe('Uncommitted changes')
  expect(addressName('git://diff/staged', 'staged')).toBe('Staged changes')
  expect(addressName('git://diff/origin/main', 'vs origin/main')).toBe('Changes since origin/main')
  expect(addressName('git://diff/a..b', 'vs a..b')).toBe('vs a..b')
  expect(addressName('git://branch/feature/x', 'feature/x')).toBe('feature/x')
  // The title of a commit is known once the repository is read.
  expect(addressName('git://commit/abcdef123', 'abcdef1')).toBe('abcdef1')
  rememberCommits({ commits: [{ sha: 'abcdef123', title: 'Fix the parser' }] } as GitRefs)
  expect(addressName('git://commit/abcdef123', 'abcdef1')).toBe('abcdef123 Fix the parser')
})

test('a queued text shows its addresses by name, and keeps what is not one', () => {
  expect(withNames('see (session://abcdefghij), xsession://0123456789')).toBe('see (abcdefgh), xsession://0123456789')
  expect(withNames('session://abcdefghij: a? [session://abcdefghij], session://abcdefghij/x')).toBe('abcdefgh: a? [session://abcdefghij], session://abcdefghij/x')
  expect(withNames('pr://12, issue://7. pr://0 mr://3 pr://12/diff')).toBe('#12, #7. pr://0 mr://3 pr://12/diff')
  expect(withNames('git://diff, git://branch/feature/x. git://tag/v1 git://different')).toBe('Uncommitted changes, feature/x. git://tag/v1 git://different')
})

import { expect, test } from 'vitest'
import { MAGIC_KEYWORDS, keywordParts, keywordRanges, noticeKeyword } from './magicKeywords'

const found = (text: string) => keywordRanges(text).map((r) => [text.slice(r.from, r.to), r.keyword.id])

test.each([
  ['ultrathink', 'ultrathink'],
  ['please ultrathink this', 'ultrathink'],
  ['ultrathink.', 'ultrathink'],
  ['really, ultrathink!', 'ultrathink'],
  ['(chillax)', 'chillax'],
  ['"orchestrate"', 'orchestrate'],
  ["it's 'jevify'?", 'jevify'],
  ['run workflowz: now', 'workflow'],
  ['end of a sentence: jevify.\nnext line', 'jevify'],
  ['<b>bold</b> then ultrathink', 'ultrathink'],
  ['a lone < before ultrathink', 'ultrathink'],
  ['an unclosed `tick before ultrathink', 'ultrathink'],
  // A self-closing tag is masked alone: what follows it is prose.
  ['<br/>ultrathink<br/>', 'ultrathink'],
])('a word standing as prose: %j', (text, id) => {
  expect(found(text)).toEqual([[MAGIC_KEYWORDS.find((k) => k.id === id)!.word, id]])
})

test.each([
  'Ultrathink',
  'ULTRATHINK',
  'ultrathinking',
  'preultrathink',
  'ultrathink2',
  '2ultrathink',
  'my_ultrathink',
  'ultrathink_mode',
  'src/ultrathink',
  'ultrathink/notes',
  'C:\\ultrathink',
  'ultrathink\\x',
  'non-ultrathink',
  'ultrathink-mode',
  'workflowz.ts',
  '.ultrathink',
  'foo::ultrathink',
  'ultrathink()',
  'ultrathink(x)',
  'run `ultrathink` here',
  '``code with ` and ultrathink``',
  '```\nultrathink\n```',
  '~~~md\nultrathink\n~~~',
  '```\nchillax in a fence left open runs to the end\n',
  '<note>ultrathink</note>',
  '<note attr="x>y">ultrathink</note>',
  '<!-- ultrathink -->',
  'workflow',
])('not a keyword: %j', (text) => {
  expect(found(text)).toEqual([])
})

test('several, in text order, each where it stands; parts keep the text whole', () => {
  const text = 'jevify the list, then ultrathink; `chillax` stays code and so does ultrathink.md'
  expect(found(text)).toEqual([
    ['jevify', 'jevify'],
    ['ultrathink', 'ultrathink'],
  ])
  const parts = keywordParts(text)
  expect(parts.map((p) => p.text).join('')).toBe(text)
  expect(parts.filter((p) => p.keyword).map((p) => p.keyword!.id)).toEqual(['jevify', 'ultrathink'])
  // Only the keywords asked for.
  expect(keywordParts(text, MAGIC_KEYWORDS.filter((k) => k.id === 'ultrathink')).filter((p) => p.keyword).map((p) => p.text)).toEqual(['ultrathink'])
})

test('a notice names its keyword by id, not by word', () => {
  expect(noticeKeyword('workflow-notice')?.word).toBe('workflowz')
  expect(noticeKeyword('workflowz-notice')).toBeUndefined()
  expect(noticeKeyword('session-agent-notice')).toBeUndefined()
  expect(noticeKeyword(undefined)).toBeUndefined()
})

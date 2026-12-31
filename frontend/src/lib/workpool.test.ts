import { expect, test } from 'vitest'
import { ASSIGNED, workpoolText } from './__fixtures__/workpool'
import { batchName, firstWorkpool, readWorkpool } from './workpool'

test('one item: its text, the pool, the batch and the instructions apart', () => {
  const work = readWorkpool(workpoolText('review-1-b1', 'Check **links.go**\n\n- one\n- "two" & <b>'))!
  expect([work.pool, work.batch, work.items]).toEqual(['review', 'review-1-b1', ['Check **links.go**\n\n- one\n- "two" & <b>']])
  expect(work.rules).toMatch(/^You are a worker[\s\S]+into one yield\.$/)
})

test('several items, one without text among them, in order', () => {
  expect(readWorkpool(workpoolText('b', 'first', '', 'third'))!.items).toEqual(['first', '', 'third'])
  expect(readWorkpool(workpoolText('b', ''))!.items).toEqual([''])
})

test("a heading like an item's inside one's text does not cut it", () => {
  const first = 'See\n\n## Item 5\n\n## Item 1\n\n## Item 2b\n\nand ## Item 2\nthen'
  expect(readWorkpool(workpoolText('b', first, 'second'))!.items).toEqual([first, 'second'])
})

test('other instructions, or none, are read the same', () => {
  expect(readWorkpool('<workpool pool="p" batch="b">\nNew words.\n## Item 1\nx\n</workpool>\n')).toEqual({ pool: 'p', batch: 'b', rules: 'New words.', items: ['x'] })
  expect(readWorkpool('<workpool pool="p" batch="b">\n## Item 1\nx\n</workpool>')).toEqual({ pool: 'p', batch: 'b', rules: '', items: ['x'] })
})

test.each([
  ['no closing tag', workpoolText('b', 'x').replace('\n</workpool>', '')],
  ['text after it', `${workpoolText('b', 'x')}\nmore`],
  ['text before it', ASSIGNED + workpoolText('b', 'x')],
  ['no first item', workpoolText('b', 'x').replace('## Item 1', '## Item 2')],
  ['no batch', workpoolText('b', 'x').replace(' batch="b"', '')],
  ['a common task', '# Target\n\n## Item 1\nCheck `<workpool>`'],
  ['nothing', ''],
])('%s: not a batch', (_, text) => {
  expect(readWorkpool(text)).toBeNull()
})

test("a subagent's first message has the batch after omp's words", () => {
  expect(firstWorkpool(ASSIGNED + workpoolText('b', 'x'))?.items).toEqual(['x'])
  expect(firstWorkpool(`${ASSIGNED}Do it`)).toBeNull()
})

test("a batch goes by its end in its own subagent, and whole in another", () => {
  expect(batchName('fix-1-b2', 'fix-1')).toBe('b2')
  expect(batchName('fix-10-b2', 'fix-1')).toBe('fix-10-b2')
  expect(batchName('fix-1-b2', undefined)).toBe('fix-1-b2')
})

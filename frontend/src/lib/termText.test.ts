import { expect, test } from 'vitest'
import { termLines } from './termText'
import { noModel } from './noModel'

test('colors are kept, addresses become links without the punctuation after them, and the last line is the prompt', () => {
  const lines = termLines('Pick:\n  \x1b[32m1\x1b[0m) Fake AI (https://example.test/login?x=1).\nNumber: ')
  expect(lines.map((l) => l.map((p) => p.text).join(''))).toEqual(['Pick:', '  1) Fake AI (https://example.test/login?x=1).', 'Number: '])
  expect(lines[1][1]).toMatchObject({ text: '1', color: 'green' })
  const link = lines[1].find((p) => p.url)!
  expect(link).toMatchObject({ text: 'https://example.test/login?x=1', url: 'https://example.test/login?x=1' })
  // What follows the link is text again, as it was.
  expect(lines[1].at(-1)).toMatchObject({ text: ').' })
})

test('a carriage return writes over what its line held, and CRLF is a newline', () => {
  expect(termLines('50%\r100%\r\ndone').map((l) => l.map((p) => p.text).join(''))).toEqual(['100%', 'done'])
})

test('omp says it has no model in two ways', () => {
  expect(noModel('omp failed to start: exit status 1\nNo default model selected. Use /login, set an API key')).toBe(true)
  expect(noModel('No models available. Use --model to select a model')).toBe(true)
  expect(noModel('omp failed to start: exec format error')).toBe(false)
})

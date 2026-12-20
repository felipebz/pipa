import { expect, test } from 'vitest'
import { editorOf, fieldText, groupConfig, isNumber, jsonArg, jsonProblem, keyName, shownValue, summarize } from './ompConfig'

const entry = (id: string, over: Record<string, unknown> = {}) => ({ id, type: 'string', description: '', value: null, hasValue: false, redacted: false, options: null, set: false, layer: null, ...over }) as never

test('the control of a key comes from its type: a switch, a number, a select with the choices omp listed, text, and JSON for what is not simple', () => {
  expect(editorOf({ type: 'boolean', options: null })).toBe('switch')
  expect(editorOf({ type: 'number', options: null })).toBe('number')
  expect(editorOf({ type: 'enum', options: ['a', 'b'] })).toBe('select')
  // An enum whose choices did not read is text, not a select with nothing in it.
  expect(editorOf({ type: 'enum', options: null })).toBe('text')
  expect(editorOf({ type: 'string', options: null })).toBe('text')
  expect(editorOf({ type: 'array', options: null })).toBe('json')
  expect(editorOf({ type: 'record', options: null })).toBe('json')
  expect(editorOf({ type: 'something-new', options: null })).toBe('json')
})

test('a scope shows its own layer where it sets the key, else the effective value', () => {
  expect(shownValue({ set: true, layer: 5, value: 3, hasValue: true })).toBe(5)
  expect(shownValue({ set: false, layer: null, value: 3, hasValue: true })).toBe(3)
  expect(shownValue({ set: false, layer: null, value: null, hasValue: false })).toBeUndefined()
  expect(fieldText('two words')).toBe('two words')
  expect(fieldText(7)).toBe('7')
  expect(fieldText(false)).toBe('false')
  expect(fieldText(undefined)).toBe('')
  expect(fieldText(['a'])).toBe('[\n  "a"\n]')
})

test('a JSON box is written only if it parses and is the shape of its type; it goes on one line', () => {
  expect(jsonProblem('[1, 2', 'array')).toBe('invalid')
  expect(jsonProblem('{"a": 1}', 'array')).toBe('notArray')
  expect(jsonProblem('[]', 'array')).toBeNull()
  expect(jsonProblem('[1]', 'record')).toBe('notObject')
  expect(jsonProblem('null', 'record')).toBe('notObject')
  expect(jsonProblem('{}', 'record')).toBeNull()
  expect(jsonProblem('"x"', 'something-new')).toBeNull()
  expect(jsonArg('{\n  "a": [1,\n 2]\n}')).toBe('{"a":[1,2]}')
  expect(isNumber('-1.5')).toBe(true)
  expect(isNumber('')).toBe(false)
  expect(isNumber('1e')).toBe(false)
})

test('the keys group by what comes before their first dot, those without one first as the general group and the rest in omp\'s order, and a search looks at ids and descriptions', () => {
  const list = [entry('tui.maxFps', { description: 'Ceiling on repaints' }), entry('theme'), entry('tui.screen', { description: 'Where it draws' }), entry('display.shimmer')]
  expect(groupConfig(list).map((g) => [g.prefix, g.entries.map((e) => e.id)])).toEqual([
    ['', ['theme']],
    ['tui', ['tui.maxFps', 'tui.screen']],
    ['display', ['display.shimmer']],
  ])
  expect(groupConfig(list, ' DRAWS ').map((g) => g.entries.map((e) => e.id))).toEqual([['tui.screen']])
  expect(groupConfig(list, 'shimmer').map((g) => g.prefix)).toEqual(['display'])
  expect(groupConfig(list, 'no such')).toEqual([])
})

test('a key shows its name within the group, and a list or object that is closed is summed up in a few words', () => {
  expect(keyName('auth.broker.url', 'auth')).toBe('broker.url')
  expect(keyName('theme', '')).toBe('theme')
  expect(keyName('authority', 'auth')).toBe('authority')
  expect(summarize([])).toEqual({ kind: 'empty' })
  expect(summarize({})).toEqual({ kind: 'empty' })
  expect(summarize(['a', 'b', 'c'])).toEqual({ kind: 'items', n: 3 })
  expect(summarize({ a: 1, b: 2 })).toEqual({ kind: 'keys', n: 2 })
  expect(summarize(undefined)).toEqual({ kind: 'unset' })
  expect(summarize(4)).toEqual({ kind: 'value', text: '4' })
})

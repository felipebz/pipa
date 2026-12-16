import { describe, expect, test } from 'vitest'
import { basename, dirname, isInside, samePath, shortPath } from './paths'

describe('basename', () => {
  test.each([
    ['/home/ana/proj', 'proj'],
    ['/home/ana/proj/', 'proj'],
    ['/', '/'],
    ['D:\\sources\\pipa', 'pipa'],
    ['D:\\sources\\pipa\\', 'pipa'],
    ['D:/sources/pipa', 'pipa'],
    ['C:\\', 'C:\\'],
    ['\\\\server\\share\\proj', 'proj'],
    // a backslash is an ordinary character in a POSIX name
    ['/home/ana/a\\b', 'a\\b'],
  ])('%s', (p, want) => expect(basename(p)).toBe(want))
})

describe('dirname', () => {
  test.each([
    ['/home/ana/.omp/agent/sessions/-proj/a.jsonl', '/home/ana/.omp/agent/sessions/-proj'],
    ['/a', '/'],
    ['', ''],
    ['C:\\Users\\ana\\.omp\\agent\\sessions\\--D--proj--\\a.jsonl', 'C:\\Users\\ana\\.omp\\agent\\sessions\\--D--proj--'],
    ['C:\\a.jsonl', 'C:\\'],
    ['D:/x/y.jsonl', 'D:/x'],
  ])('%s', (p, want) => expect(dirname(p)).toBe(want))
})

describe('samePath', () => {
  test('POSIX is exact apart from a trailing slash', () => {
    expect(samePath('/home/ana/proj', '/home/ana/proj/')).toBe(true)
    expect(samePath('/home/ana/Proj', '/home/ana/proj')).toBe(false)
  })
  test('Windows ignores case and separator style', () => {
    expect(samePath('D:\\Sources\\Pipa', 'd:/sources/pipa/')).toBe(true)
    expect(samePath('D:\\sources\\pipa', 'D:\\sources\\pipa2')).toBe(false)
    expect(samePath('C:\\', 'c:/')).toBe(true)
  })
  test('empty never matches', () => expect(samePath('', '')).toBe(false))
})

describe('isInside', () => {
  test('POSIX', () => {
    expect(isInside('/s/-proj/a.jsonl', '/s/-proj')).toBe(true)
    expect(isInside('/s/-proj2/a.jsonl', '/s/-proj')).toBe(false)
    expect(isInside('/s/-proj', '/s/-proj')).toBe(false)
    expect(isInside('/s/-proj/a.jsonl', '')).toBe(false)
  })
  test('Windows', () => {
    const bucket = 'C:\\Users\\Ana\\.omp\\agent\\sessions\\--D--proj--'
    expect(isInside('c:\\users\\ana\\.omp\\agent\\sessions\\--D--proj--\\a.jsonl', bucket)).toBe(true)
    expect(isInside('C:/Users/Ana/.omp/agent/sessions/--D--proj--/a.jsonl', bucket)).toBe(true)
    expect(isInside('C:\\Users\\Ana\\.omp\\agent\\sessions\\--D--proj--x\\a.jsonl', bucket)).toBe(false)
    expect(isInside('D:\\a', 'D:\\')).toBe(true)
  })
})

describe('shortPath', () => {
  test.each([
    ['/home/ana/proj', '/home/ana', '~/proj'],
    ['/home/ana', '/home/ana', '~'],
    ['/home/anabel/proj', '/home/ana', '/home/anabel/proj'],
    ['/opt/x', '', '/opt/x'],
    ['C:\\Users\\ana\\proj', 'C:\\Users\\ana', '~\\proj'],
    ['c:\\users\\ana\\proj', 'C:\\Users\\Ana\\', '~\\proj'],
    ['C:/Users/ana/proj', 'C:\\Users\\ana', '~/proj'],
    ['D:\\sources\\pipa', 'C:\\Users\\ana', 'D:\\sources\\pipa'],
  ])('%s from %s', (p, home, want) => expect(shortPath(p, home)).toBe(want))
})

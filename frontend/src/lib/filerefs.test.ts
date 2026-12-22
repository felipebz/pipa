import { describe, expect, it } from 'vitest'
import { findFileRefs, findUrls, parseFileRef } from './filerefs'

describe('parseFileRef', () => {
  it('reads a path with its line and column', () => {
    expect(parseFileRef('src/app.go:42')).toEqual({ path: 'src/app.go', line: 42, col: undefined })
    expect(parseFileRef('./main.go:3:7')).toEqual({ path: './main.go', line: 3, col: 7 })
    expect(parseFileRef('README.md')).toEqual({ path: 'README.md', line: undefined, col: undefined })
    expect(parseFileRef('internal/agent')).toEqual({ path: 'internal/agent', line: undefined, col: undefined })
    expect(parseFileRef(' ~/x/.env.local ')).toEqual({ path: '~/x/.env.local', line: undefined, col: undefined })
  })

  it('reads Windows paths, drive letter included, and the (line,col) form', () => {
    expect(parseFileRef(String.raw`C:\src\Patio\A.cs(12,5)`)).toEqual({ path: String.raw`C:\src\Patio\A.cs`, line: 12, col: 5 })
    expect(parseFileRef('D:/sources/pipa/app.go:7:2')).toEqual({ path: 'D:/sources/pipa/app.go', line: 7, col: 2 })
    expect(parseFileRef(String.raw`..\lib\x.ts(3)`)).toEqual({ path: String.raw`..\lib\x.ts`, line: 3, col: undefined })
  })

  it('leaves what is not a file name', () => {
    for (const s of ['npm', 'v1.2.3', '1.5', 'foo()', 'a b.go', 'https://x.io/a.go', 'x = 1', '--flag', '...', 'C:', 'src/app.go:']) {
      expect(parseFileRef(s), s).toBeUndefined()
    }
  })
})

describe('findFileRefs', () => {
  it('finds the places compilers and test runners name', () => {
    const out = [
      './cmd/main.go:12:5: undefined: foo',
      'src/app.ts(3,14): error TS2304: Cannot find name',
      String.raw`C:\src\Patio\A.cs(40,9): error CS0103 [C:\src\Patio\Patio.csproj]`,
      'FAILED tests/test_x.py:42: AssertionError',
      '    at Object.<anonymous> (D:/w/a.test.js:8:3)',
      'ok  github.com/x/y 0.1s',
      'version 1.2.3:4 and ratio 3:2',
    ].join('\n')
    expect(findFileRefs(out).map((r) => [r.path, r.line, r.col, out.slice(r.index, r.index + r.length)])).toEqual([
      ['./cmd/main.go', 12, 5, './cmd/main.go:12:5'],
      ['src/app.ts', 3, 14, 'src/app.ts(3,14)'],
      [String.raw`C:\src\Patio\A.cs`, 40, 9, String.raw`C:\src\Patio\A.cs(40,9)`],
      ['tests/test_x.py', 42, undefined, 'tests/test_x.py:42'],
      ['D:/w/a.test.js', 8, 3, 'D:/w/a.test.js:8:3'],
    ])
  })

  it('leaves network paths as text: looking one up would reach the host', () => {
    const out = [String.raw`\\host\share\a.go:3:1: boom`, '//host/share/b.go:4:2: boom', String.raw`\\?\UNC\host\share\c.go:5:1: boom`].join('\n')
    expect(findFileRefs(out)).toEqual([])
    expect(parseFileRef(String.raw`\\host\share\a.go`)).toBeUndefined()
    expect(parseFileRef('//host/share/a.go:3')).toBeUndefined()
  })

  it('needs a line in running text', () => {
    expect(findFileRefs('edited src/app.go and README.md')).toEqual([])
  })
})

describe('findUrls', () => {
  const urls = (text: string) =>
    findUrls(text).map((u) => {
      expect(text.slice(u.index, u.index + u.length)).toBe(u.url)
      return u.url
    })

  it('finds the addresses in an output, without the punctuation around them', () => {
    expect(urls('To https://github.com/a/b\n  Local: http://localhost:5173/, or (see https://ex.com/x).')).toEqual(['https://github.com/a/b', 'http://localhost:5173/', 'https://ex.com/x'])
    expect(urls('https://github.com/login?redirect_uri=http%3A%2F%2F127.0.0.1%3A43761&scope=a+b&state=x-Y_z')).toEqual(['https://github.com/login?redirect_uri=http%3A%2F%2F127.0.0.1%3A43761&scope=a+b&state=x-Y_z'])
  })

  it('keeps a bracket the address opened', () => {
    expect(urls('(https://en.wikipedia.org/wiki/Pipa_(kite))')).toEqual(['https://en.wikipedia.org/wiki/Pipa_(kite)'])
  })

  it('leaves what is not a web address', () => {
    expect(urls('file:///etc/passwd javascript:alert(1) git@github.com:a/b https:// xhttps://a')).toEqual([])
  })
})

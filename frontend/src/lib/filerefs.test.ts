import { describe, expect, it } from 'vitest'
import { findFileRefs, parseFileRef } from './filerefs'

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

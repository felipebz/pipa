import { describe, expect, it } from 'vitest'
import { fileHref, findFileRefs, findUrls, linkRefs, parseFileRef } from './filerefs'

describe('parseFileRef', () => {
  it('reads a path with its line and column', () => {
    expect(parseFileRef('src/app.go:42')).toEqual({ path: 'src/app.go', line: 42, col: undefined })
    expect(parseFileRef('./main.go:3:7')).toEqual({ path: './main.go', line: 3, col: 7 })
    expect(parseFileRef('src/app.go:42-50')).toEqual({ path: 'src/app.go', line: 42, col: undefined })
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

describe('linkRefs', () => {
  const refs = (href: string) => linkRefs(href).map((r) => [r.path, r.line, r.col].filter((v) => v !== undefined))

  it.each([
    ['src/app.go:42', [['src/app.go:42'], ['src/app.go', 42]]],
    ['src/app.go:42:5', [['src/app.go:42:5'], ['src/app.go', 42, 5]]],
    ['src/app.go:42-50', [['src/app.go:42-50'], ['src/app.go', 42]]],
    ['C:/src/App.cs:42-50', [['C:/src/App.cs:42-50'], ['C:/src/App.cs', 42]]],
    ['src/app.go(42)', [['src/app.go(42)'], ['src/app.go', 42]]],
    ['src/app.go(42,5)', [['src/app.go(42,5)'], ['src/app.go', 42, 5]]],
    ['src/app.go#L42', [['src/app.go%23L42'], ['src/app.go', 42]]],
    ['src/app.go#L42C5', [['src/app.go%23L42C5'], ['src/app.go', 42, 5]]],
    ['src/app.go#L42-L50', [['src/app.go%23L42-L50'], ['src/app.go', 42]]],
    ['src/app.go#L42C5-L50C2', [['src/app.go%23L42C5-L50C2'], ['src/app.go', 42, 5]]],
    ['/w/app.go:42', [['/w/app.go:42'], ['/w/app.go', 42]]],
    ['C:/src/App.cs:42:5', [['C:/src/App.cs:42:5'], ['C:/src/App.cs', 42, 5]]],
    [String.raw`C:\src\App.cs(42,5)`, [[String.raw`C:\src\App.cs(42,5)`], [String.raw`C:\src\App.cs`, 42, 5]]],
    ['C:/src/App.cs#L42', [['C:/src/App.cs%23L42'], ['C:/src/App.cs', 42]]],
    ['file:///w/app.go:42', [['file:///w/app.go:42'], ['file:///w/app.go', 42]]],
    ['file:///C:/src/App.cs#L42', [['file:///C:/src/App.cs%23L42'], ['file:///C:/src/App.cs', 42]]],
  ])('the file of that name, then the one before the line: %s', (href, want) => {
    expect(refs(href)).toEqual(want)
  })

  it('reads an escaped name both as it is and unescaped', () => {
    expect(refs('my%20src/app.go:42')).toEqual([['my%2520src/app.go:42'], ['my src/app.go:42'], ['my%2520src/app.go', 42], ['my src/app.go', 42]])
    expect(refs('100%.txt(3)')).toEqual([['100%25.txt(3)'], ['100%25.txt', 3]])
  })

  it('takes a # or ? as part of a name first, then as the end of it', () => {
    expect(refs('C#/app.cs:42')).toEqual([['C%23/app.cs:42'], ['C%23/app.cs', 42], ['C#/app.cs:42']])
    expect(refs('docs/a.md#intro')).toEqual([['docs/a.md%23intro'], ['docs/a.md#intro']])
    expect(refs('app.go?plain=1#L42').at(-1)).toEqual(['app.go?plain=1', 42])
  })

  it('takes no line from the name of a place in a page', () => {
    expect(refs('report.html#fig:3').at(-1)).toEqual(['report.html#fig:3'])
    expect(refs('report.html?part=(3)').at(-1)).toEqual(['report.html?part=(3)'])
  })

  it('leaves an address without a line as it is', () => {
    expect(refs('src/app.go')).toEqual([['src/app.go']])
    expect(refs('docs/')).toEqual([['docs/']])
    expect(refs(':42')).toEqual([[':42']])
  })
})

describe('fileHref', () => {
  it('writes a file that reads as a scheme as the path it is', () => {
    expect(fileHref('app.go:42')).toBe('./app.go:42')
    expect(fileHref('app.go:42-50')).toBe('./app.go:42-50')
    expect(fileHref('app-test.spec.ts:42:5')).toBe('./app-test.spec.ts:42:5')
    expect(fileHref(String.raw`C:\my src\App.cs:42`)).toBe('C:/my src/App.cs:42')
    expect(fileHref('C:%5Csrc%5CApp.cs')).toBe('C:/src/App.cs')
  })

  it('leaves any other address', () => {
    for (const s of ['javascript:42', 'JavaScript:42:5', 'data:42', 'vbscript:42', 'localhost:5173', 'mailto:a@b.c', 'tel:42', 'https://x.io/a.go:42', 'src/app.go:42', 'C:/src/App.cs:42', 'file:///w/app.go:42', 'app.go', 'app.go:42;x', 'app.go:x', 'javascript:x/a.go:42']) {
      expect(fileHref(s), s).toBe(s)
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
      'see src/b.go:42-50 for the loop',
      'ok  github.com/x/y 0.1s',
      'version 1.2.3:4 and ratio 3:2',
    ].join('\n')
    expect(findFileRefs(out).map((r) => [r.path, r.line, r.col, out.slice(r.index, r.index + r.length)])).toEqual([
      ['./cmd/main.go', 12, 5, './cmd/main.go:12:5'],
      ['src/app.ts', 3, 14, 'src/app.ts(3,14)'],
      [String.raw`C:\src\Patio\A.cs`, 40, 9, String.raw`C:\src\Patio\A.cs(40,9)`],
      ['tests/test_x.py', 42, undefined, 'tests/test_x.py:42'],
      ['D:/w/a.test.js', 8, 3, 'D:/w/a.test.js:8:3'],
      ['src/b.go', 42, undefined, 'src/b.go:42-50'],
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

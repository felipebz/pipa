// What the sanitizer lets through needs a real DOM: DOMPurify leaves happy-dom's alone.
import { expect, test, vi } from 'vitest'

vi.mock('./bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import { hrefOf, isLocal, markdownHtml, renderMarkdown, sanitize, type Rendered } from './markdown'
import { PIECES } from './__fixtures__/markdownPieces'

function link(md: string): HTMLAnchorElement {
  const box = document.createElement('div')
  box.innerHTML = renderMarkdown(md).blocks.join('')
  return box.querySelector('a')!
}

test.each([
  ['src/app.go:42', 'src/app.go:42'],
  ['app.go:42', './app.go:42'],
  ['app.go:42:5', './app.go:42:5'],
  ['app.go:42-50', './app.go:42-50'],
  ['app-test.spec.ts:42', './app-test.spec.ts:42'],
  ['app.go(42)', 'app.go(42)'],
  ['app.go(42,5)', 'app.go(42,5)'],
  ['app.go#L42', 'app.go#L42'],
  ['app.go#L42C5', 'app.go#L42C5'],
  ['app.go#L42-L50', 'app.go#L42-L50'],
  ['my%20app.go:42', 'my%20app.go:42'],
  ['<my app.go:42>', 'my%20app.go:42'],
  ['/w/app.go:42', '/w/app.go:42'],
  ['file:///w/my%20app.go:42', 'file:///w/my%20app.go:42'],
  [String.raw`C:\src\App.cs`, 'C:/src/App.cs'],
  [String.raw`C:\src\App.cs:42:5`, 'C:/src/App.cs:42:5'],
  [String.raw`<C:\my src\App.cs(42,5)>`, 'C:/my%20src/App.cs(42,5)'],
  ['C:/src/App.cs#L42', 'C:/src/App.cs#L42'],
  ['file:///C:/src/App.cs:42', 'file:///C:/src/App.cs:42'],
])('a link to a file keeps its address: %s', (dest, href) => {
  const a = link(`[x](${dest})`)
  expect(hrefOf(a)).toBe(href)
  expect(isLocal(hrefOf(a))).toBe(true)
})

test.each(['javascript:42', 'javascript:42:5', 'javascript:42-50', 'JavaScript:42', 'javascript:alert(1)', 'data:42', 'data:text/html,x', 'vbscript:42', 'blob:42', 'ms-settings:42', 'localhost:5173', 'app.go:42;alert(1)', 'app.go:x'])(
  'an unknown scheme loses its address: %s',
  (dest) => {
    expect(link(`[x](${dest})`).hasAttribute('href')).toBe(false)
    // written as an autolink too
    expect(link(`<${dest}>`)?.hasAttribute('href') ?? false).toBe(false)
  },
)

// A reply is sanitized a block at a time: with nothing cut or closed that the whole would not have.
const HOSTILE = [
  '<div align="center">\n\n**inside**\n\n</div>\n\n',
  '<table>\n<tr><td>\n\ncell\n\n</td></tr>\n</table>\n\n',
  '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<svg><style><a title="</style><img src=x onerror=alert(1)>">\n\n',
  '[x](javascript:alert(1)) ![y](https://evil.example/?d=1) <b onclick=alert(1)>b</b>\n\n',
]
test('a reply sanitized block by block, as it streams, is the whole reply sanitized', () => {
  const all = [...PIECES, ...HOSTILE]
  // As the page reads it: a text without tags comes back from the sanitizer as it was written, &quot; and all.
  const onPage = (html: string) => {
    const box = document.createElement('template')
    box.innerHTML = html
    return box.innerHTML
  }
  for (let i = 0; i < all.length; i++) {
    const text = all[i] + all[(i + 5) % all.length] + all[(i + 11) % all.length]
    let last: Rendered | undefined
    for (let at = 7; at < text.length + 7; at += 7) {
      const part = text.slice(0, at)
      last = renderMarkdown(part, false, last)
      expect(onPage(last.blocks.join('')), JSON.stringify(part)).toBe(onPage(sanitize(markdownHtml(part))))
    }
  }
  const box = document.createElement('div')
  box.innerHTML = renderMarkdown(HOSTILE.join('')).blocks.join('')
  expect(box.querySelectorAll('script, svg, [onerror], [onclick], [src^="http"], [href^="javascript"]')).toHaveLength(0)
})

// What the sanitizer lets through needs a real DOM: DOMPurify leaves happy-dom's alone.
import { expect, test, vi } from 'vitest'

vi.mock('./bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))

import { hrefOf, isLocal, renderMarkdown } from './markdown'

function link(md: string): HTMLAnchorElement {
  const box = document.createElement('div')
  box.innerHTML = renderMarkdown(md)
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

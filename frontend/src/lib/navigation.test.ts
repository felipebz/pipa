// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { guardNavigation } from './navigation'

afterEach(() => {
  document.body.innerHTML = ''
})

/** Clicks a link with href, after the app's own handler when handled is true; whether the window would follow it. */
function click(href: string, handled = false) {
  document.body.innerHTML = `<p><a href="${href}"><span>link</span></a></p>`
  const a = document.querySelector('a')!
  if (handled) a.addEventListener('click', (e) => e.preventDefault(), { once: true })
  const e = new MouseEvent('click', { bubbles: true, cancelable: true })
  document.querySelector('span')!.dispatchEvent(e)
  return !e.defaultPrevented
}

test('a link out of the page that nothing handled stays out of the window: http and https open in the browser', () => {
  const open = vi.fn()
  guardNavigation(window, open)
  const followed = Object.fromEntries(['https://evil.example/phish', 'http://evil.example/', 'file:///etc/passwd', '/other', '?q=1', '#part'].map((h) => [h, click(h)]))
  expect(followed).toEqual({
    'https://evil.example/phish': false,
    'http://evil.example/': false,
    'file:///etc/passwd': false,
    '/other': false,
    '?q=1': false,
    '#part': true,
  })
  expect(open.mock.calls).toEqual([['https://evil.example/phish'], ['http://evil.example/']])
  // A link the app handled itself (markdown opens its own) is left to it.
  open.mockClear()
  expect(click('https://example.com/', true)).toBe(false)
  expect(open).not.toHaveBeenCalled()
})

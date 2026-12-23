// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { guardNavigation } from './navigation'

// One guard for the window, as the app has.
const open = vi.fn()
guardNavigation(window, open)

afterEach(() => {
  document.body.innerHTML = ''
  open.mockClear()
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

test('the middle button opens a link as the main one does; the right one, and any other, opens nothing and keeps its menu', () => {
  const press = (button: number) => {
    document.body.innerHTML = '<p><a href="https://example.com/doc"><span>link</span></a></p>'
    const e = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button })
    document.querySelector('span')!.dispatchEvent(e)
    return e.defaultPrevented
  }
  expect(press(1)).toBe(true)
  expect(open.mock.calls).toEqual([['https://example.com/doc']])
  open.mockClear()
  expect([2, 3, 4].map(press)).toEqual([false, false, false])
  expect(open).not.toHaveBeenCalled()
})

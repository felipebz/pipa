// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest'
import { pageUndo } from './undo'

test('where the webview leaves undo to the page, Ctrl+Z and Ctrl+Shift+Z undo and redo once; elsewhere the keys stay the webview\'s', () => {
  const ran: string[] = []
  document.execCommand = vi.fn((command: string) => (ran.push(command), true))
  let own = false
  pageUndo(window, () => own)
  const press = (init: KeyboardEventInit) => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, key: 'z', ...init })
    document.body.dispatchEvent(e)
    return e.defaultPrevented
  }
  expect(press({})).toBe(false)
  expect(ran).toEqual([])

  own = true
  expect([press({}), press({ key: 'Z', shiftKey: true })]).toEqual([true, true])
  expect(ran).toEqual(['undo', 'redo'])
  // Other keys, and one another part of the page took, are not its own.
  expect([press({ key: 'y' }), press({ altKey: true }), press({ ctrlKey: false })]).toEqual([false, false, false])
  document.body.addEventListener('keydown', (e) => e.preventDefault(), { once: true })
  press({})
  expect(ran).toEqual(['undo', 'redo'])
})

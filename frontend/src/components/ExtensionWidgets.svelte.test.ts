// @vitest-environment happy-dom
import { afterEach, expect, test } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'
import ExtensionWidgets from './ExtensionWidgets.svelte'
import type { Widget } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const WIDGETS: Widget[] = [
  { key: 'build', placement: 'aboveEditor', lines: ['\x1b[32m✓\x1b[0m build', '  \x1b[31m✗ test\x1b[0m'] },
  { key: 'clock', placement: 'belowEditor', lines: ['12:00'] },
  { key: 'queue', placement: 'aboveEditor', lines: ['3 jobs'] },
]

test('each side shows its widgets in order, their lines kept, in the theme\'s colors and with no escape code left', () => {
  app = mount(ExtensionWidgets, { target: document.body, props: { widgets: WIDGETS, placement: 'aboveEditor' } })
  flushSync()
  const shown = [...document.querySelectorAll<HTMLElement>('.widget')]
  expect(shown.map((w) => w.dataset.key)).toEqual(['build', 'queue'])
  expect(shown[0].textContent).toBe('✓ build\n  ✗ test')
  expect(shown[0].querySelector('.c-green')?.textContent).toBe('✓')
  expect(shown[0].querySelector('.c-red')?.textContent).toBe('✗ test')
  expect(document.body.innerHTML).not.toContain('\x1b')
  unmount(app)

  app = mount(ExtensionWidgets, { target: document.body, props: { widgets: WIDGETS, placement: 'belowEditor' } })
  flushSync()
  expect([...document.querySelectorAll<HTMLElement>('.widgets.below .widget')].map((w) => w.textContent)).toEqual(['12:00'])
})

test('a side without widgets shows nothing', () => {
  app = mount(ExtensionWidgets, { target: document.body, props: { widgets: [WIDGETS[1]], placement: 'aboveEditor' } })
  flushSync()
  expect(document.querySelector('.widgets')).toBeNull()
})

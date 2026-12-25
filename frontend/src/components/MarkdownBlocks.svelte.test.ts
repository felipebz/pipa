// @vitest-environment happy-dom
// omp's rich blocks in a reply: callouts, tabs, columns and steps, a block
// left open, and one still streaming.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ svc: { ExistingFiles: async () => [] }, call: vi.fn(), errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import Markdown from './Markdown.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function show(text: string) {
  const props = $state({ text })
  app = mount(Markdown, { target: document.body, props })
  flushSync()
  return {
    root: document.querySelector<HTMLElement>('.md')!,
    set(t: string) {
      props.text = t
      flushSync()
    },
  }
}

const tabs = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
const shown = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[role="tabpanel"]')].map((p) => (p.hidden ? '-' : p.textContent!.trim()))
function key(el: HTMLElement, k: string) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
  flushSync()
}

describe('rich blocks', () => {
  test('a callout: its kind, its title, its body', () => {
    const { root } = show(':::warning Careful\nThe **API** changed.\n:::')
    const callout = root.querySelector('.callout.warning')!
    expect(callout.querySelector('.callout-title')!.textContent).toBe('Careful')
    expect(callout.querySelector('strong')!.textContent).toBe('API')
  })

  test('tabs: a click or the arrows pick one, and the pick survives the reply growing', () => {
    const view = show('::::tabs\n:::tab Go\nalpha\n:::\n:::tab Rust\nbeta\n:::\n:::tab Zig\ngamma\n:::\n::::\n\nMore')
    const { root } = view
    expect(shown(root)).toEqual(['alpha', '-', '-'])
    tabs(root)[1].click()
    flushSync()
    expect(shown(root)).toEqual(['-', 'beta', '-'])
    expect(tabs(root).map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false'])
    key(tabs(root)[1], 'ArrowRight')
    expect(shown(root)).toEqual(['-', '-', 'gamma'])
    expect(document.activeElement).toBe(tabs(root)[2])
    // Wraps around; Home and End go to the ends.
    key(tabs(root)[2], 'ArrowRight')
    expect(shown(root)).toEqual(['alpha', '-', '-'])
    key(tabs(root)[0], 'End')
    expect(shown(root)).toEqual(['-', '-', 'gamma'])
    expect(tabs(root).map((t) => t.tabIndex)).toEqual([-1, -1, 0])
    // The reply streams on: new HTML, same tab.
    view.set('::::tabs\n:::tab Go\nalpha\n:::\n:::tab Rust\nbeta\n:::\n:::tab Zig\ngamma\n:::\n::::\n\nMore text')
    expect(shown(root)).toEqual(['-', '-', 'gamma'])
  })

  test('columns: one grid, a cell each, titles on top', () => {
    const { root } = show(':::columns\n:::column Before\nslow\n:::\n:::column After\nfast\n:::\n:::')
    const cells = [...root.querySelectorAll('.columns > .columns-grid > .column')]
    expect(cells.map((c) => [c.querySelector('.column-title')?.textContent, c.querySelector('p')?.textContent])).toEqual([
      ['Before', 'slow'],
      ['After', 'fast'],
    ])
  })

  test('steps: a vertical list of steps, each marked by its status', () => {
    const { root } = show(':::steps\n- ✓ built\n- ✗ tests\n- ○ ship\n:::')
    expect([...root.querySelectorAll('ol.steps > li')].map((li) => [li.className, li.querySelector('.step-mark')!.textContent, li.querySelector('.step-body')!.textContent!.trim()])).toEqual([
      ['step done', '✓', 'built'],
      ['step failed', '✗', 'tests'],
      ['step pending', '', 'ship'],
    ])
  })

  test('a block never closed shows as its text: nothing of it is lost', () => {
    const { root } = show(':::columns\n:::column Before\nslow\n:::\n:::column After\nfast')
    expect(root.querySelector('.columns, .column')).toBeNull()
    expect([...root.querySelectorAll('.directive-text')].map((p) => p.textContent)).toEqual([':::columns', ':::column Before', ':::', ':::column After'])
    expect(root.textContent).toContain('slow')
    expect(root.textContent).toContain('fast')
  })

  test('a block still streaming is text that only grows, until its closer draws it', () => {
    // Plain text inside: a half-written **bold** reflows on its own, block or not.
    const reply = ':::note Heads up\nThe build moved.\n\nRun it again.\n:::\n\nDone.'
    const view = show('')
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
    let before = view.root.textContent!
    let drawn = -1
    for (let n = 1; n <= reply.length; n++) {
      view.set(reply.slice(0, n))
      const callout = view.root.querySelector('.callout')
      if (callout && drawn < 0) drawn = n
      const now = view.root.textContent!
      // Until the closer, each delta only adds text: no line of it moves or goes away.
      if (!callout) expect(norm(now).startsWith(norm(before)), `delta ${n}: ${JSON.stringify(before)} → ${JSON.stringify(now)}`).toBe(true)
      before = now
    }
    // Drawn once its closing line is there, and from then on.
    expect(drawn).toBe(reply.indexOf('\n:::\n') + 4)
    expect(view.root.querySelector('.callout .callout-title')!.textContent).toBe('Heads up')
    expect(view.root.querySelector('.directive-text')).toBeNull()
  })
})

test('a long code block still streaming updates now and then, and ends whole', async () => {
  vi.useFakeTimers()
  try {
    const code = (n: number) => 'Short.\n\n```\n' + 'a line of the output\n'.repeat(n)
    const { root, set } = show(code(10))
    const lines = () => root.querySelector('code')!.textContent!.trimEnd().split('\n').length
    set(code(11))
    expect(lines()).toBe(11) // short: at once
    set(code(1000))
    expect(lines()).toBe(1000)
    // Text that keeps coming does not put the next update off.
    set(code(1001))
    vi.advanceTimersByTime(20)
    set(code(1002))
    expect(lines()).toBe(1000)
    vi.advanceTimersByTime(200)
    flushSync()
    expect(lines()).toBe(1002)
    // Another text is not the same one grown.
    set('Other.')
    expect(root.textContent!.trim()).toBe('Other.')
  } finally {
    vi.useRealTimers()
  }
})

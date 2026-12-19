// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

// The system asks for reduced motion from the start; a test flips it later.
const media = vi.hoisted(() => {
  const listeners: ((e: { matches: boolean }) => void)[] = []
  const query = { matches: true, addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.push(fn) }
  globalThis.matchMedia = ((q: string) => (q === '(prefers-reduced-motion: reduce)' ? query : { matches: false, addEventListener() {} })) as unknown as typeof matchMedia
  return { set: (matches: boolean) => listeners.forEach((fn) => fn({ matches })) }
})
vi.mock('../lib/i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, i18n: { locale: 'en' } }))

import Kite from './Kite.svelte'
import Tail from './Tail.svelte'
import StatusDot from './StatusDot.svelte'
import TodoPanel from './TodoPanel.svelte'
import type { TabState } from '../lib/tab.svelte'

const mounted: Record<string, unknown>[] = []
afterEach(() => {
  mounted.splice(0).forEach((m) => unmount(m))
  document.body.innerHTML = ''
})

/** Everything that runs: the flying kite, the tail, a running mark, the plan's task in progress. */
function running() {
  const target = document.body
  const tab = {
    phase: 'running',
    ui: [],
    todos: [{ name: '', tasks: [{ content: 'Write the parser', status: 'in_progress' }] }],
    todoCollapsed: false,
    todoHidden: false,
    blocked: false,
    working: true,
  } as unknown as TabState
  mounted.push(mount(Kite, { target, props: { flying: true } }), mount(Tail, { target }), mount(StatusDot, { target, props: { state: 'running' } }), mount(TodoPanel, { target, props: { tab } }))
  flushSync()
}

test('with reduced motion nothing loops, and what runs still shows by its shape and its name', () => {
  running()
  expect(document.querySelectorAll('.loop')).toHaveLength(0)
  // Still told apart: the running mark's shape and name, the task's mark; the kite stays, still.
  expect(document.querySelector('svg.kite')).not.toBeNull()
  const dot = document.querySelector('.sd.running')!
  expect(dot.getAttribute('aria-label')).toBe('phase.running')
  expect(document.querySelector('.mark.in_progress')?.getAttribute('aria-label')).toBe('todo.status.in_progress')

  // The system lets motion back: the same things move.
  media.set(false)
  flushSync()
  expect(document.querySelectorAll('.loop').length).toBeGreaterThanOrEqual(4)
  media.set(true)
  flushSync()
  expect(document.querySelectorAll('.loop')).toHaveLength(0)
})

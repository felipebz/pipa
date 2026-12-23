// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => false, i18n: { locale: 'en' } }))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => null), svc: {}, errorText: String }))

import GoalBar from './GoalBar.svelte'
import { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function show(objective: string) {
  const tab = new TabState('tab-1', '/work', { goal: { enabled: true, mode: 'active', goal: { id: 'g1', objective, status: 'active', tokensUsed: 0, timeUsedSeconds: 0 } } })
  app = mount(GoalBar, { target: document.body, props: { tab } })
  flushSync()
  return tab
}
const line = () => document.querySelector<HTMLElement>('.objective')!
const whole = () => document.querySelector('.text')

test('an objective of one line shows as it is, with nothing to open', () => {
  show('Ship **it** #1')
  expect([line().tagName, line().textContent, line().title]).toEqual(['SPAN', 'Ship **it** #1', 'Ship **it** #1'])
  expect(document.querySelector('[aria-expanded]')).toBeNull()
})

test('one in Markdown shows the text of its Objective section, and opens whole, rendered', () => {
  const tab = show('## Objective\nAccept **trailing** commas in `lists`.\n\n## Success criteria\n- `go test` exits 0')
  expect(line().textContent).toBe('›Accept trailing commas in lists.')
  expect(line().getAttribute('aria-expanded')).toBe('false')
  expect(whole()).toBeNull()
  line().click()
  flushSync()
  expect(line().getAttribute('aria-expanded')).toBe('true')
  expect(whole()!.querySelector('h2')).not.toBeNull()
  expect(whole()!.textContent).toContain('Success criteria')
  expect(whole()!.textContent).not.toContain('##')
  expect(whole()!.querySelector('strong')?.textContent).toBe('trailing')
  expect(whole()!.querySelector('li code')?.textContent).toBe('go test')
  // A request waiting needs the room.
  tab.ui = [{ id: 'r1', method: 'confirm' }] as never
  flushSync()
  expect(whole()).toBeNull()
})

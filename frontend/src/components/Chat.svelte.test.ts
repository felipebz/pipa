// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({
  call: async () => null,
  svc: new Proxy({}, { get: () => async () => null }),
  errorText: String,
}))

import Chat from './Chat.svelte'
import { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

test('no "Working…" while the conversation waits for you; back once answered', () => {
  const tab = new TabState('tab-1', '/work', {}, '')
  tab.handle({ type: 'agent_start' })
  app = mount(Chat, { target: document.body, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } })
  flushSync()
  expect(document.querySelector('.working')?.textContent).toContain('chat.working')

  tab.handle({ type: 'extension_ui_request', id: 'ui-1', method: 'form', html: '<input name="a">' })
  flushSync()
  expect(document.querySelector('.working')).toBeNull()
  expect(document.body.textContent).not.toContain('chat.working')

  tab.ui = []
  flushSync()
  expect(document.querySelector('.working')).not.toBeNull()
})

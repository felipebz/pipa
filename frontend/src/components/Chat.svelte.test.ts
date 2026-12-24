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

test('a tab left scrolled up comes back so; a message sent while it was away brings it to the end', async () => {
  const tab = new TabState('tab-1', '/work', {}, '')
  tab.handle({ type: 'message_end', messageId: 'm1', message: { role: 'user', content: 'hi', timestamp: 1 } })
  const show = async () => {
    app = mount(Chat, { target: document.body, props: { tab, onOpenSubagent: () => {}, onFork: () => {} } })
    await new Promise((r) => requestAnimationFrame(r))
    flushSync()
  }
  const hide = () => {
    unmount(app!)
    app = null
    document.body.innerHTML = ''
  }
  const leaveScrolledUp = () => {
    tab.view.following = false
    tab.view.top = { key: 'm1', offset: 0 }
  }
  // Something was sent from this tab before it was left scrolled up.
  await tab.send('first')
  // Its turn ended: the next message starts another.
  tab.busy = false
  leaveScrolledUp()
  await show()
  expect(document.querySelector('.jump')).not.toBeNull()
  hide()

  await tab.send('second')
  await show()
  expect(document.querySelector('.jump')).toBeNull()
})

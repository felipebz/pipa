// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import BtwPanel from './BtwPanel.svelte'
import type { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

const topic = (id: string, question: string) => ({ id, question, answer: 'An answer.', status: 'complete', createdAt: 1, updatedAt: 1 })

test('the topic open comes back with the tab', () => {
  const tab = {
    btw: [topic('t1', 'what is the plan?'), topic('t2', 'which tests run?')],
    btwRunning: undefined,
    blocked: false,
    working: false,
    loadBtw: vi.fn(),
    view: { btwTopic: null },
  } as unknown as TabState
  const show = () => {
    app = mount(BtwPanel, { target: document.body, props: { tab, onClose: () => {} } })
    flushSync()
  }
  show()
  ;[...document.querySelectorAll<HTMLElement>('.list .item')].find((b) => b.textContent?.includes('which tests run?'))!.click()
  flushSync()
  expect(document.querySelector('.ttl')?.textContent).toBe('which tests run?')
  // Another tab shows, then this one again: a new panel on the same tab.
  unmount(app!)
  show()
  expect(document.querySelector('.ttl')?.textContent).toBe('which tests run?')
  expect(document.querySelector('.turns .q')?.textContent).toBe('which tests run?')
})

const panel = (answer: string, status = 'complete') => {
  const tab = {
    btw: [{ ...topic('t1', 'what is the plan?'), followUps: [{ question: 'and on Windows?', answer, status, createdAt: 2, updatedAt: 2 }] }],
    btwRunning: undefined,
    blocked: false,
    working: false,
    loadBtw: vi.fn(),
    send: vi.fn(),
    draft: { restored: null },
    view: { btwTopic: 't1' },
  }
  app = mount(BtwPanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
  flushSync()
  return tab
}

test.each(['Yes. <inject/>', 'Yes. <inject></inject>'])('%j suggests the question of its own turn, to send or to edit', (answer) => {
  const tab = panel(answer)
  expect(document.querySelector('.inject .itext')?.textContent).toBe('and on Windows?')
  expect(document.querySelector('.turns')?.textContent).not.toContain('inject>')
  const [send, edit] = document.querySelectorAll<HTMLElement>('.iacts button')
  send.click()
  expect(tab.send).toHaveBeenCalledWith('and on Windows?', 'prompt')
  edit.click()
  expect(tab.draft.restored).toBe('and on Windows?')
})

test('an instruction being written shows no empty frame, and no buttons', () => {
  panel('Yes. <inject>', 'running')
  expect(document.querySelector('.inject')).toBeNull()
  unmount(app!)
  panel('Yes. <inject></inject>', 'running')
  expect(document.querySelector('.inject .itext')?.textContent).toBe('and on Windows?')
  expect(document.querySelector('.iacts')).toBeNull()
})

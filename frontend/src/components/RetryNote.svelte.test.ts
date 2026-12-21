// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import { call } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'
import RetryNote from './RetryNote.svelte'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  vi.clearAllMocks()
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const text = () => document.querySelector('.line .dim')?.textContent

test('the note names the attempt, counts the seconds down and shows why, whole in the title; its button stops the retry only', async () => {
  const tab = new TabState('tab-1', '/w', {})
  const long = 'Overloaded: ' + 'the provider is busy '.repeat(10)
  tab.handle({ type: 'auto_retry_start', attempt: 2, maxAttempts: 4, delayMs: 12000, errorMessage: long })
  app = mount(RetryNote, { target: document.body, props: { tab } })
  flushSync()
  expect(text()).toBe('tab.retrying {"attempt":2,"max":4} tab.retryIn {"seconds":12}')
  const why = document.querySelector<HTMLElement>('.why')!
  expect(why.textContent).toBe(long)
  expect(why.getAttribute('title')).toBe(long)

  await vi.advanceTimersByTimeAsync(5000)
  flushSync()
  expect(text()).toContain('{"seconds":7}')
  // Past the delay the count is gone, not negative.
  await vi.advanceTimersByTimeAsync(20000)
  flushSync()
  expect(text()).toBe('tab.retrying {"attempt":2,"max":4}')

  document.querySelector<HTMLButtonElement>('.line .btn')!.click()
  await tick()
  expect(document.querySelector('.line .btn')?.textContent).toBe('tab.stopRetry')
  expect(vi.mocked(call).mock.calls.map((c) => c[1])).toEqual(['abort_retry'])

  tab.handle({ type: 'auto_retry_end', success: true, attempt: 2 })
  flushSync()
  expect(document.querySelector('.retry')).toBeNull()
})

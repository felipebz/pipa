// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ svc: { ExistingFiles: async () => [] }, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en-GB' },
}))

import UsagePanel from './UsagePanel.svelte'
import { parseResetList, parseUsageReport } from '../lib/usage'
import type { TabState } from '../lib/tab.svelte'
import type { UsageState } from '../lib/usage.svelte'
import { usageText as fixture } from '../lib/__fixtures__/usage'

const AT = new Date(2026, 11, 18, 12, 0).getTime()

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 3; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

/** The tab as the usage panel reads it: a field it starts reading fails the check here. */
type PanelTab = Pick<TabState, 'stats' | 'blocked'> & {
  usage: Pick<UsageState, 'data' | 'loading' | 'notice' | 'focus' | 'limit' | 'available' | 'load' | 'spendReset'>
}

function fakeTab(report: string, focus: UsageState['focus'] = null) {
  const tab = $state<PanelTab>({
    stats: { tokens: { input: 1200, output: 340, cacheRead: 0, cacheWrite: 0, total: 1540 }, cost: 0.0041, premiumRequests: 0 },
    blocked: false,
    usage: {
      data: { report: parseUsageReport(fixture(report)), resets: parseResetList(fixture('usage-resets.txt')), at: AT },
      loading: false,
      notice: '',
      focus,
      limit: null,
      available: () => true,
      load: vi.fn(async () => {}),
      spendReset: vi.fn(async () => {}),
    },
  })
  return tab
}

const mountPanel = (tab: PanelTab) => mount(UsagePanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })

const text = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.textContent?.replace(/\s+/g, ' ').trim())

test('each limit shows a real bar, its share, its window, when it resets in local time, and the account in use', async () => {
  const tab = fakeTab('usage-multi.txt')
  app = mountPanel(tab)
  await settle()
  expect(tab.usage.load).toHaveBeenCalledOnce()
  expect(text('h3')).toEqual(['Anthropic', 'GitHub Copilot', 'Google AI Ultra', 'usage.savedResets', 'usage.session'])
  const bars = [...document.querySelectorAll<HTMLElement>('.bar')]
  expect(bars.map((b) => b.getAttribute('aria-valuenow'))).toEqual(['83', '41', '5', '38'])
  expect(bars.map((b) => b.querySelector<HTMLElement>('.fill')!.style.width)).toEqual(['83%', '41%', '5%', '37.5%'])
  // Each account is named once, above its limits; the one in use is marked.
  expect(text('.provider:first-of-type .account-head')).toEqual(['first@example.test usage.inUse', 'second@example.test (Team)'])
  expect(document.querySelector('.account')!.classList.contains('in-use')).toBe(true)
  const first = document.querySelector('.limit')!
  expect(first.textContent).toContain('5 hours')
  // The percent is on the bar: the amount that only repeats it is left out.
  expect(first.querySelector('.faint.small:last-child')!.textContent).toBe('usage.resetsIn(2h) · ~14:00')
  // A provider's own word, and a wait in days: the day only.
  expect(document.body.textContent).toContain('renews usage.in(9d) · Sun 27 Dec')
  // Amounts without a share show as text, without a bar.
  expect(document.body.textContent).toContain('$12.50 left')
  expect(document.querySelector('header')!.textContent).toContain('usage.fetched(3m)')
  // The models with usage data stay closed, named without their provider.
  const models = document.querySelector('details')!
  expect(models.open).toBe(false)
  expect(text('details li')).toEqual(['claude-opus-5', 'claude-sonnet-5'])
})

test("each saved reset is spent only after it is confirmed, with its listed target; one that cannot be used now can't be", async () => {
  const tab = fakeTab('usage-multi.txt')
  app = mountPanel(tab)
  await settle()
  const rows = [...document.querySelectorAll('.reset-row')]
  expect(rows.map((r) => r.textContent?.includes('first@example.test'))).toEqual([true, false, false])
  const spend = (row: Element) => [...row.querySelectorAll('button')].find((b) => b.textContent === 'usage.spend')!
  // The Codex account is listed apart: the report has no Codex section.
  expect(spend(rows[1]).disabled).toBe(true)
  spend(rows[0]).click()
  flushSync()
  expect(tab.usage.spendReset).not.toHaveBeenCalled()
  expect(rows[0].textContent).toContain('usage.spendConfirm(first@example.test)')
  ;[...rows[0].querySelectorAll('button')].find((b) => b.textContent === 'usage.spendYes')!.click()
  await settle()
  expect(tab.usage.spendReset).toHaveBeenCalledWith('anthropic/3')
})

test("a report in a format it does not know shows as omp wrote it; the session's tokens and cost come from get_session_stats", async () => {
  const tab = fakeTab('usage-unknown.txt')
  app = mountPanel(tab)
  await settle()
  expect(document.querySelector('pre.raw.mono')!.textContent).toBe(fixture('usage-unknown.txt'))
  expect(text('.session dd')).toEqual(['1.2k', '340', '0', '0', '1.5k', '<$0.01'])
})

test('opened for a provider from Settings, it scrolls to it', async () => {
  const scrolled: string[] = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolled.push(this.querySelector('h3')?.textContent ?? '')
  }
  // The login list names it "Sign in with Google (AI Ultra)"; the report, "Google AI Ultra".
  const tab = fakeTab('usage-multi.txt', { id: 'google-ai-ultra', name: 'Sign in with Google (AI Ultra)' })
  app = mountPanel(tab)
  await settle()
  expect(scrolled).toEqual(['Google AI Ultra'])
  expect(tab.usage.focus).toBeNull()
  expect(document.querySelector('.provider.focused h3')!.textContent).toBe('Google AI Ultra')
})

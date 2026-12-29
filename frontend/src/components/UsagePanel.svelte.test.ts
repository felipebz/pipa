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
import { motion } from '../lib/motion.svelte'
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

function fakeTab(report: string, focus: UsageState['focus'] = null, resets = 'usage-resets.txt') {
  const tab = $state<PanelTab>({
    stats: { tokens: { input: 1200, output: 340, cacheRead: 0, cacheWrite: 0, total: 1540 }, cost: 0.0041, premiumRequests: 0 },
    blocked: false,
    usage: {
      data: { report: parseUsageReport(fixture(report)), resets: parseResetList(fixture(resets)), at: AT },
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

test("what omp says of an account shows once, above its limits, in omp's words and without a warning's color", async () => {
  app = mountPanel(fakeTab('usage-credits-multi.txt'))
  await settle()
  expect(document.querySelector('pre.raw')).toBeNull()
  const codex = [...document.querySelectorAll('.provider')][1]
  expect([...codex.querySelectorAll('.account')].map((a) => [...a.children].map((e) => [e.classList[0], e.classList.contains('about') ? e.textContent : '']))).toEqual([
    [['account-head', ''], ['faint', '12.5 credits · paying for requests'], ['limit', ''], ['limit', '']],
    [['account-head', ''], ['faint', '40 credits'], ['limit', ''], ['limit', '']],
  ])
})

test('an account without limits is named once, with its credits', async () => {
  app = mountPanel(fakeTab('usage-credits-nolimits.txt'))
  await settle()
  expect(text('.provider:first-of-type .account')).toEqual(['first@example.test · plan: plus 12.5 credits usage.noLimits'])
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

test('each reset omp lists has its own row, with its own button and confirmation, and is spent by its id', async () => {
  const tab = fakeTab('usage-multi.txt', null, 'usage-resets-credits.txt')
  app = mountPanel(tab)
  await settle()
  const rows = [...document.querySelectorAll('.credit')]
  const buttons = (row: Element) => [...row.querySelectorAll('button')]
  const clean = (e: Element) => e.textContent!.replace(/\s+/g, ' ').trim()
  // By provider: Claude's two accounts in its section, then the Codex one the report has no section for,
  // without its spent reset.
  expect(rows.map((r) => [clean(r.querySelector('.ellipsis')!), buttons(r)[0].disabled])).toEqual([
    ['Fable reset', false],
    ['Full reset', true],
    ['Full reset', true],
    ['One free rate limit reset', false],
  ])
  expect(clean(rows[0])).toContain('usage.clears(Claude Fable weekly) · usage.expires(')
  // Why a reset cannot be spent, as omp says it.
  expect(clean(rows[1])).toContain('usage.clears(Claude 5h + Claude weekly) · usage.left(2) unavailable, Launch-2610-Fable is offered first')
  expect(clean(rows[2])).toContain('blocked by Claude weekly')
  // The account's own button is left only where omp lists no resets, with the account's summary; the others' resets say it all.
  expect([...document.querySelectorAll('button')].filter((b) => b.textContent === 'usage.spend')).toHaveLength(1)
  expect(document.body.textContent).toContain('usage.resetsFailed(network error)')
  expect(document.body.textContent).not.toMatch(/usage\.(saved|usable)\b/)

  buttons(rows[0])[0].click()
  flushSync()
  expect(tab.usage.spendReset).not.toHaveBeenCalled()
  expect(text('.confirm')).toEqual(['usage.spendOneConfirm(“Fable reset” (Launch-2610-Fable),first@example.test) usage.spendClears(Claude Fable weekly) usage.cancel usage.spendYes'])
  // One confirmation at a time; Codex does not say what the reset clears.
  buttons(rows[3])[0].click()
  flushSync()
  expect(text('.confirm')).toEqual(['usage.spendOneConfirm(“One free rate limit reset” (RateLimitResetCredit_a1B2),third@example.test) usage.spendClearsUnknown usage.cancel usage.spendYes'])
  buttons(rows[3]).find((b) => b.classList.contains('danger'))!.click()
  await settle()
  expect(vi.mocked(tab.usage.spendReset).mock.calls).toEqual([['openai-codex/12:RateLimitResetCredit_a1B2']])
  expect(document.querySelector('.confirm')).toBeNull()
})

test('a reset no longer offered once usage is read again loses its open confirmation', async () => {
  const tab = fakeTab('usage-multi.txt', null, 'usage-resets-credits.txt')
  app = mountPanel(tab)
  await settle()
  document.querySelector<HTMLElement>('.credit button')!.click()
  flushSync()
  expect(document.querySelector('.confirm')).not.toBeNull()
  const listing = fixture('usage-resets-credits.txt').replace('1 usable now', '0 usable now').replace('usable now, offered next', 'not usable now (paused), offered next')
  tab.usage.data = { ...tab.usage.data!, resets: parseResetList(listing) }
  await settle()
  expect(document.querySelector('.confirm')).toBeNull()
  expect(document.querySelector('.credit')!.textContent).toContain('paused')
})

/** What omp prints for one account with these resets. */
const listed = (detail: string, ...credits: string[]) =>
  parseResetList(['Saved rate-limit resets:', `- first@example.test [Anthropic · anthropic/5]: ${detail} (active)`, ...credits.map((c) => `    ${c}`)].join('\n'))

test('an account with only spent and expired resets keeps its summary, without a button', async () => {
  const tab = fakeTab('usage-multi.txt')
  tab.usage.data = { ...tab.usage.data!, resets: listed('0 saved, 0 usable now', 'a-1 “Full reset” · clears Claude 5h · not usable now (redeemed) · 0 left', 'b-2 “Old reset” · not usable now (expired) · expires 2026-12-01T00:00:00Z') }
  expect(tab.usage.data.resets![0].credits).toHaveLength(2)
  app = mountPanel(tab)
  await settle()
  expect(text('.reset-row')).toEqual(['first@example.test usage.inUse usage.noneSaved'])
  expect(document.querySelector('.reset-row button')).toBeNull()

  // Next to one still saved they are left out, and the summary with them; a reason that only names them is another reason.
  tab.usage.data = { ...tab.usage.data!, resets: listed('1 saved, 0 usable now (cooldown)', 'a-1 “Full reset” · not usable now (redeemed) · 0 left', 'c-3 “Next reset” · not usable now (expired, a-1 is offered first)') }
  await settle()
  expect(text('.credit')).toEqual(['Next reset usage.spendYes expired, a-1 is offered first'])
  expect(text('.reset-row')[0]).not.toContain('usage.noneUsable')
})

test('limits omp has no name for are only in the tooltip and the confirmation, unless a reset clears nothing else', async () => {
  const tab = fakeTab('usage-multi.txt')
  const all = 'Claude 5h + anthropic:reset:seven_day_oauth_apps + Claude weekly'
  const raw = 'anthropic:reset:seven_day_oauth_apps + anthropic:reset:iguana'
  tab.usage.data = { ...tab.usage.data!, resets: listed('2 saved, 1 usable now', `a-1 “Full reset” · clears ${all} · usable now, offered next`, `b-2 “Apps reset” · clears ${raw} · not usable now (paused)`) }
  app = mountPanel(tab)
  await settle()
  const about = () => [...document.querySelectorAll<HTMLElement>('.credit > [title]')].map((e) => [e.textContent, e.title])
  expect(about()).toEqual([
    ['usage.clears(Claude 5h + Claude weekly)', `usage.clears(${all})`],
    [`usage.clears(${raw})`, `usage.clears(${raw})`],
  ])
  document.querySelector<HTMLElement>('.credit button')!.click()
  flushSync()
  expect(text('.confirm')[0]).toContain(`usage.spendClears(${all})`)
})

test('with reduced motion the panel goes to the answer at once; reading usage again scrolls nothing', async () => {
  const scrolls: unknown[] = []
  const spy = vi.spyOn(Element.prototype, 'scrollTo').mockImplementation(((o: unknown) => scrolls.push(o)) as never)
  const tab = fakeTab('usage-multi.txt')
  tab.usage.spendReset = vi.fn(async () => {
    tab.usage.notice = 'Reset applied.'
    await settle()
  })
  app = mountPanel(tab)
  await settle()
  for (const reduced of [true, false]) {
    motion.reduced = reduced
    tab.usage.notice = ''
    await settle()
    const row = document.querySelector('.reset-row')!
    row.querySelector('button')!.click()
    flushSync()
    row.querySelector<HTMLElement>('.danger')!.click()
    await settle()
    await settle()
  }
  document.querySelector<HTMLElement>('header button')!.click()
  tab.usage.data = { ...tab.usage.data! }
  await settle()
  expect(tab.usage.load).toHaveBeenCalledTimes(2)
  expect(scrolls).toEqual([
    { top: 0, behavior: 'auto' },
    { top: 0, behavior: 'smooth' },
  ])
  spy.mockRestore()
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

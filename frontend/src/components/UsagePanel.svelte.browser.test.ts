// The usage panel in a real browser: omp's answer keeps its lines and comes
// into view when a reset is spent, and the rows of the saved resets stay
// inside the panel at its narrowest.
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({ svc: { ExistingFiles: async () => [] }, errorText: String }))

import UsagePanel from './UsagePanel.svelte'
import { setLocale, type Locale } from '../lib/i18n.svelte'
import { parseResetList, parseUsageReport } from '../lib/usage'
import { UsageState } from '../lib/usage.svelte'
import { usageText as fixture } from '../lib/__fixtures__/usage'
import type { CommandOutputs } from '../lib/commandOutput'
import type { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

const REFUSAL = 'first@example.test [Anthropic]: name the one to spend. Nothing was spent.\n  - full-2612 “Full reset”\n    /usage reset anthropic/5:full-2612'

test.each(['en', 'pt-BR'] as Locale[])('%s: the answer is read line by line, and no reset nor its confirmation is cut', async (locale) => {
  setLocale(locale)
  await document.fonts.ready
  const box = document.createElement('div')
  box.style.cssText = 'display: flex; height: 900px'
  document.body.append(box)
  const tab = {
    stats: null,
    blocked: false,
    usage: {
      data: { report: parseUsageReport(fixture('usage-multi.txt')), resets: parseResetList(fixture('usage-resets-credits.txt')), at: 0 },
      loading: false,
      notice: REFUSAL,
      focus: null,
      limit: null,
      available: () => true,
      load: async () => {},
      spendReset: async () => {},
    },
  }
  app = mount(UsagePanel, { target: box, props: { tab: tab as unknown as TabState, onClose: () => {} } })
  await tick()
  box.querySelector<HTMLElement>('.panel')!.style.width = '300px'
  expect(box.querySelector<HTMLElement>('.notice span')!.innerText).toBe(REFUSAL)
  const body = box.querySelector<HTMLElement>('.body')!
  const enabled = [...box.querySelectorAll<HTMLButtonElement>('.credit .btn')].filter((b) => !b.disabled)
  expect(enabled).toHaveLength(2)
  for (const b of enabled) {
    b.click()
    flushSync()
    expect(box.querySelector('.confirm')).not.toBeNull()
    expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  }
})

test('spending the last reset of a long panel brings the answer into view; reading usage again leaves the panel where it is', async () => {
  const sent: string[] = []
  const outputs = {
    text: async (message: string) => {
      sent.push(message)
      if (message === '/usage') return fixture('usage-multi.txt')
      return message === '/usage reset' ? fixture('usage-resets-credits.txt') : REFUSAL
    },
  } as unknown as CommandOutputs
  const usage = new UsageState({ outputs, closed: () => false, commands: () => [{ name: 'usage', subcommands: [{ name: 'reset' }] }] as never, limit: () => null })
  const box = document.createElement('div')
  box.style.cssText = 'display: flex; height: 420px'
  document.body.append(box)
  app = mount(UsagePanel, { target: box, props: { tab: { stats: null, blocked: false, usage } as unknown as TabState, onClose: () => {} } })
  await vi.waitFor(() => expect(box.querySelectorAll('.credit')).toHaveLength(4))
  const body = box.querySelector<HTMLElement>('.body')!
  const last = () => [...box.querySelectorAll<HTMLButtonElement>('.credit .btn')].filter((b) => !b.disabled).at(-1)!

  // Twice: the same answer again is still a new one.
  for (let i = 0; i < 2; i++) {
    last().click()
    flushSync()
    const yes = box.querySelector<HTMLElement>('.confirm .danger')!
    yes.scrollIntoView({ block: 'end' })
    expect(body.scrollTop).toBeGreaterThan(200)
    // At rest: Chromium drops a smooth scroll asked for before the last one ended.
    const rest = new Promise<void>((r) => body.addEventListener('scrollend', () => body.scrollTop === 0 && r()))
    yes.click()
    await rest
    const answer = box.querySelector('.notice')!.getBoundingClientRect()
    const view = body.getBoundingClientRect()
    expect(answer.top).toBeGreaterThanOrEqual(view.top)
    expect(answer.bottom).toBeLessThanOrEqual(view.bottom)
  }
  expect(sent.filter((m) => m.startsWith('/usage reset '))).toEqual(Array(2).fill('/usage reset openai-codex/12:RateLimitResetCredit_a1B2'))

  last().scrollIntoView({ block: 'end' })
  const at = body.scrollTop
  const reads = sent.length
  box.querySelector<HTMLElement>('header button')!.click()
  await vi.waitFor(() => expect(sent).toHaveLength(reads + 2))
  await new Promise((r) => setTimeout(r, 400))
  expect(at).toBeGreaterThan(200)
  expect(body.scrollTop).toBe(at)
})

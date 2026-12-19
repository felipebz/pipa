// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => null), svc: {}, errorText: String }))

import ComposerBar from './ComposerBar.svelte'
import { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function show(state: Record<string, unknown>) {
  const tab = new TabState('tab-1', '/work', state)
  const setPlanMode = vi.spyOn(tab, 'setPlanMode').mockResolvedValue()
  app = mount(ComposerBar, { target: document.body, props: { tab, onPick: () => {}, onSubmit: () => {}, canSend: false } })
  flushSync()
  return { tab, setPlanMode }
}
const chip = () => document.querySelector<HTMLButtonElement>('.chip.plan')!

describe('the plan chip', () => {
  test("is on as get_state says, and a click asks for the other mode", () => {
    const { tab, setPlanMode } = show({ planModeEnabled: false })
    expect(chip().textContent).toBe('plan.chip')
    expect(chip().getAttribute('aria-pressed')).toBe('false')
    expect(chip().title).toBe('plan.onHint')
    chip().click()
    expect(setPlanMode).toHaveBeenLastCalledWith(true)
    tab.state = { planModeEnabled: true }
    flushSync()
    expect(chip().getAttribute('aria-pressed')).toBe('true')
    expect(chip().classList.contains('on')).toBe(true)
    expect(chip().title).toBe('plan.offHint')
    chip().click()
    expect(setPlanMode).toHaveBeenLastCalledWith(false)
  })

  test('is disabled under a goal and during a reply, saying why', () => {
    const goal = { id: 'g1', objective: 'Ship it', status: 'active', tokensUsed: 0, timeUsedSeconds: 0 }
    const { tab } = show({ goal: { enabled: true, mode: 'active', goal } })
    expect(chip().disabled).toBe(true)
    expect(chip().title).toBe('plan.goal')
    tab.goal = null
    tab.busy = true
    flushSync()
    expect(chip().disabled).toBe(true)
    expect(chip().title).toBe('plan.busy')
  })

  test('goes to the "⋯" menu with reasoning and the objective when the bar is short', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('bar') ? 999 : 0
    })
    const { setPlanMode } = show({ planModeEnabled: true })
    await tick()
    flushSync()
    expect(chip()).toBeNull()
    document.querySelector<HTMLButtonElement>('.chip[aria-haspopup="menu"]')!.click()
    flushSync()
    const item = [...document.querySelectorAll<HTMLButtonElement>('.menu .item')].find((b) => b.textContent?.includes('plan.chip'))!
    expect(item.getAttribute('aria-checked')).toBe('true')
    item.click()
    expect(setPlanMode).toHaveBeenLastCalledWith(false)
  })
})

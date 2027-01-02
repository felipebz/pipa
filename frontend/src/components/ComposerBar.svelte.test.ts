// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: vi.fn((key: string, p?: Record<string, unknown>) => (key === 'composer.thinkingAuto' ? `${key}:${p?.level}` : key === 'loop.left' ? `${p?.left}/${p?.total}` : key)),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => null), svc: {}, errorText: String }))

import ComposerBar from './ComposerBar.svelte'
import { TabState } from '../lib/tab.svelte'
import { motion } from '../lib/motion.svelte'
import { t } from '../lib/i18n.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function show(state: Record<string, unknown>) {
  const tab = new TabState('tab-1', '/work', state)
  const setPlanMode = vi.spyOn(tab, 'setPlanMode').mockResolvedValue(true)
  const goalCommand = vi.spyOn(tab, 'goalCommand').mockResolvedValue(true)
  app = mount(ComposerBar, { target: document.body, props: { tab, onPick: () => {}, onSubmit: () => {}, canSend: false } })
  flushSync()
  return { tab, setPlanMode, goalCommand }
}
const chip = () => document.querySelector<HTMLButtonElement>('.chip.mode')!
const openMenu = () => (chip().click(), flushSync())
const row = (id: string) => document.querySelector<HTMLElement>(`.mode-row[data-mode="${id}"]`)!
const action = (id: string, label: string) => [...row(id).querySelectorAll<HTMLButtonElement>('.actions button')].find((b) => b.textContent === label)!
const actions = (id: string) => [...row(id).querySelectorAll<HTMLButtonElement>('.actions button')].map((b) => [b.textContent, b.disabled])
const GOAL = { id: 'g1', objective: 'Ship it', status: 'active', tokensUsed: 0, timeUsedSeconds: 0 }

describe('the Mode chip', () => {
  test('without a mode on: a quiet "Mode ▾"; the menu lists Plan and the objective, each with what it does', () => {
    show({})
    expect(chip().textContent).toBe('modes.chip')
    expect(chip().classList.contains('on')).toBe(false)
    expect(document.querySelector('.chip.plan')).toBeNull()
    openMenu()
    expect([...document.querySelectorAll<HTMLElement>('.mode-row')].map((r) => [r.dataset.mode, r.querySelector('.desc')?.textContent])).toEqual([
      ['plan', 'modes.planDescription'],
      ['goal', 'modes.goalDescription'],
    ])
    expect(actions('plan')).toEqual([['modes.turnOn', false]])
    expect(actions('goal')).toEqual([['modes.goalSet', false]])
  })

  test('Plan: turned on as the chip did (/plan on), then names the chip, highlighted, and offers turning off; the objective waits, saying why', () => {
    const { tab, setPlanMode, goalCommand } = show({ planModeEnabled: false })
    openMenu()
    action('plan', 'modes.turnOn').click()
    expect(setPlanMode).toHaveBeenLastCalledWith(true)
    tab.state = { planModeEnabled: true }
    flushSync()
    expect(chip().textContent).toBe('plan.chip')
    expect(chip().classList.contains('on')).toBe(true)
    openMenu()
    expect(row('plan').querySelector('.state')?.textContent).toBe('modes.on')
    action('plan', 'modes.turnOff').click()
    expect(setPlanMode).toHaveBeenLastCalledWith(false)
    openMenu()
    expect(row('goal').querySelector('.desc')?.textContent).toBe('goal.plan')
    expect(actions('goal')).toEqual([['modes.goalSet', true]])
    action('goal', 'modes.goalSet').click()
    expect(goalCommand).not.toHaveBeenCalled()
    expect(document.querySelector('.setter')).toBeNull()
  })

  test('the objective: "Set…" opens its setter as the chip did; with one, the chip is ◎ Objective and its row pauses, resumes and drops (asking first); Plan waits, saying why', () => {
    const { tab, setPlanMode, goalCommand } = show({})
    openMenu()
    action('goal', 'modes.goalSet').click()
    flushSync()
    expect(document.querySelector('.setter[role="dialog"]')).not.toBeNull()
    tab.goal = { enabled: true, mode: 'active', goal: GOAL } as any
    flushSync()
    expect(chip().textContent).toBe('◎goal.chip')
    expect(chip().classList.contains('on')).toBe(true)
    openMenu()
    expect(actions('goal')).toEqual([['goal.pause', false], ['goal.drop', false]])
    action('goal', 'goal.pause').click()
    expect(goalCommand).toHaveBeenLastCalledWith({ op: 'pause' })
    openMenu()
    action('goal', 'goal.drop').click()
    flushSync()
    // Asked first, as the goal bar does.
    expect(goalCommand).toHaveBeenCalledTimes(1)
    action('goal', 'goal.dropConfirm').click()
    expect(goalCommand).toHaveBeenLastCalledWith({ op: 'drop' })
    tab.goal = { enabled: true, mode: 'active', goal: { ...GOAL, status: 'paused' } } as any
    flushSync()
    openMenu()
    action('goal', 'goal.resume').click()
    expect(goalCommand).toHaveBeenLastCalledWith({ op: 'resume' })
    openMenu()
    expect(row('plan').querySelector('.desc')?.textContent).toBe('plan.goal')
    expect(actions('plan')).toEqual([['modes.turnOn', true]])
    action('plan', 'modes.turnOn').click()
    expect(setPlanMode).not.toHaveBeenCalled()
  })

  test('the objective by questions: beside "Set…" only where omp offers it, with the same blocks; its form takes an idea or nothing, and stays when omp refuses', async () => {
    const { tab } = show({})
    const guideGoal = vi.spyOn(tab, 'guideGoal').mockResolvedValue(false)
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'goal' }, { name: 'guided-goal' }] })
    flushSync()
    openMenu()
    expect(actions('goal')).toEqual([['modes.goalSet', false], ['modes.goalGuided', false]])
    action('goal', 'modes.goalGuided').click()
    flushSync()
    const setter = () => document.querySelector<HTMLElement>('.setter')
    expect(setter()?.getAttribute('aria-label')).toBe('goal.guided')
    expect(setter()?.querySelector('input')).toBeNull()
    const start = () => setter()!.querySelector<HTMLButtonElement>('.primary')!
    const settle = async () => {
      for (let i = 0; i < 3; i++) await tick()
      flushSync()
    }
    expect(start().disabled).toBe(false)
    const area = setter()!.querySelector('textarea')!
    area.value = 'Fix it:\n- a'
    area.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
    start().click()
    await settle()
    expect(guideGoal).toHaveBeenLastCalledWith('Fix it:\n- a')
    expect(setter()?.querySelector('textarea')?.value).toBe('Fix it:\n- a')
    guideGoal.mockResolvedValue(true)
    start().click()
    await settle()
    expect(setter()).toBeNull()

    // In plan mode both wait, and with a goal neither is there.
    tab.state = { planModeEnabled: true }
    flushSync()
    openMenu()
    expect(actions('goal')).toEqual([['modes.goalSet', true], ['modes.goalGuided', true]])
    tab.state = {}
    tab.goal = { enabled: true, mode: 'active', goal: GOAL } as any
    flushSync()
    expect(actions('goal')).toEqual([['goal.pause', false], ['goal.drop', false]])
  })

  test('Plan waits during a reply, saying why', () => {
    const { tab } = show({})
    tab.busy = true
    flushSync()
    openMenu()
    expect(row('plan').querySelector('.desc')?.textContent).toBe('plan.busy')
    expect(actions('plan')).toEqual([['modes.turnOn', true]])
  })

  test('keeps its chip when the bar is short; only reasoning goes to "⋯"', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('bar') ? 999 : 0
    })
    show({ planModeEnabled: true })
    await tick()
    flushSync()
    expect(chip().textContent).toBe('plan.chip')
    document.querySelector<HTMLButtonElement>('.chip[aria-label="app.more"]')!.click()
    flushSync()
    expect([...document.querySelectorAll('.menu .item')].map((b) => b.textContent)).toEqual(['composer.thinking'])
  })

  const loop = (state: string, limit?: object) => ({ type: 'loop_updated', loop: { state, ...(limit ? { limit } : {}) } })
  const type = (sel: string, value: string) => {
    const el = document.querySelector<HTMLInputElement>(`.loop-form ${sel}`)!
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    flushSync()
  }

  test('the loop names the chip with what is left of it: repeats, time, and that it is paused; and goes when it is off', () => {
    vi.useFakeTimers()
    try {
      const { tab } = show({})
      const label = (frame: object) => (tab.handle(frame), flushSync(), chip().textContent)
      expect(label(loop('waiting'))).toBe('loop.chip')
      expect(label(loop('running', { kind: 'iterations', initial: 5, remaining: 3 }))).toBe('loop.chip 3/5')
      expect(label(loop('paused', { kind: 'iterations', initial: 5, remaining: 3 }))).toBe('loop.chip 3/5')
      expect(chip().querySelector('.held')?.getAttribute('aria-label')).toBe('loop.pausedMark')
      expect(label(loop('running', { kind: 'duration', durationMs: 120_000, deadlineMs: Date.now() + 120_000 }))).toBe('loop.chip 2m')
      vi.advanceTimersByTime(90_000)
      flushSync()
      expect(chip().textContent).toBe('loop.chip 30s')
      expect(label({ type: 'loop_updated', loop: null })).toBe('modes.chip')
    } finally {
      vi.useRealTimers()
    }
  })

  test('beside plan mode both name the chip: the agent only reads, over and over', () => {
    const { tab } = show({ planModeEnabled: true })
    tab.handle(loop('waiting'))
    flushSync()
    expect(chip().textContent?.replace(/\s/g, '')).toBe('plan.chip+loop.chip')
  })

  test('Loop: offered where omp has it; "Turn on…" opens the form in the menu, and starts with what it holds', async () => {
    const { tab } = show({})
    const start = vi.spyOn(tab, 'startLoop').mockResolvedValueOnce(false).mockResolvedValue(true)
    openMenu()
    expect(row('loop')).toBeNull()
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'loop' }] })
    flushSync()
    expect(row('loop').querySelector('.desc')?.textContent).toBe('modes.loopDescription')
    action('loop', 'modes.loopSet').click()
    flushSync()
    expect(document.activeElement).toBe(document.querySelector('.loop-form .limit'))
    // A word would be sent as the prompt: it is not taken for a limit.
    type('.limit', 'ten')
    expect(action('loop', 'modes.turnOn').disabled).toBe(true)
    expect(row('loop').textContent).toContain('loop.limitBad')
    type('.limit', '3')
    type('.command', 'bun test')
    ;[...document.querySelectorAll<HTMLButtonElement>('.when button')][1].click()
    flushSync()
    // Refused: the form stays, as it was filled.
    action('loop', 'modes.turnOn').click()
    await tick()
    await tick()
    flushSync()
    expect(start).toHaveBeenLastCalledWith({ limit: '3', command: 'bun test', until: false })
    expect(document.querySelector<HTMLInputElement>('.loop-form .limit')?.value).toBe('3')
    document.querySelector('.loop-form .command')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await tick()
    await tick()
    flushSync()
    expect(start).toHaveBeenCalledTimes(2)
    expect(document.querySelector('.mode-row')).toBeNull()
  })

  test('Loop: on, its line says where it stands and turns it off', () => {
    const { tab } = show({ loop: { state: 'paused' } })
    const stop = vi.spyOn(tab, 'stopLoop').mockResolvedValue()
    openMenu()
    expect(row('loop').querySelector('.state')?.textContent).toBe('loop.pausedMark')
    expect(row('loop').querySelector('.desc')?.textContent).toBe('loop.state.paused')
    action('loop', 'modes.turnOff').click()
    expect(stop).toHaveBeenCalledTimes(1)
  })
})

describe('the keys of a menu', () => {
  const press = (key: string) => (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]

  test('the arrows move the focus between the items and round the ends, Home and End go to the first and the last; the items are not in the Tab order', () => {
    show({})
    openMenu()
    const [plan, goal] = items()
    expect(items().map((i) => i.tabIndex)).toEqual([-1, -1])
    // The menu has the focus as it opens: the first arrow starts from it.
    expect(document.activeElement).toBe(document.querySelector('[role="menu"]'))
    press('ArrowDown')
    expect(document.activeElement).toBe(plan)
    press('ArrowDown')
    expect(document.activeElement).toBe(goal)
    press('ArrowDown')
    expect(document.activeElement).toBe(plan)
    press('ArrowUp')
    expect(document.activeElement).toBe(goal)
    press('Home')
    expect(document.activeElement).toBe(plan)
    press('End')
    expect(document.activeElement).toBe(goal)
    // A key that is not one of these is left alone.
    const other = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    goal.dispatchEvent(other)
    expect(other.defaultPrevented).toBe(false)
  })

  test('from the menu itself, ArrowUp goes to the last item', () => {
    show({})
    openMenu()
    press('ArrowUp')
    expect(document.activeElement).toBe(items().at(-1))
  })

  test('an item that cannot be used is skipped', () => {
    show({ goal: { enabled: false, mode: 'active', goal: { ...GOAL, status: 'paused' } } })
    openMenu()
    const usable = items().filter((i) => !i.hasAttribute('disabled'))
    press('ArrowDown')
    expect(document.activeElement).toBe(usable[0])
    press('End')
    expect(document.activeElement).toBe(usable.at(-1))
  })
})

describe('the model chip', () => {
  const model = { id: 'opus', name: 'Claude Opus', provider: 'anthropic' }
  const mark = () => document.querySelector('.pop.model .chip .fast')
  test('shows ⚡ only while Fast is in effect, with what it means', () => {
    show({ model, fastModeEnabled: true, fastModeActive: true, fastModeSupported: true })
    expect(mark()?.textContent).toBe('⚡')
    expect(mark()?.getAttribute('title')).toBe('composer.fastActive')
  })
  test('nothing changes with Fast off, nor when it is on but not in effect, nor on an omp that does not say', () => {
    for (const state of [{ fastModeEnabled: false, fastModeActive: false, fastModeSupported: true }, { fastModeEnabled: true, fastModeActive: false }, {}]) {
      show({ model, ...state })
      expect(mark()).toBeNull()
      expect(document.querySelector('.pop.model .chip')?.textContent).toBe('Claude Opus')
      unmount(app!)
      app = null
    }
  })
})

describe('the Slow mark on the model chip', () => {
  const model = { id: 'opus', name: 'Claude Opus', provider: 'anthropic' }
  const mark = () => document.querySelector('.pop.model .chip .slow')
  test('shows a quiet mark while Slow is on, with what it means, beside the Fast one', () => {
    show({ model, slowModeSupported: true, slowModeEnabled: true, fastModeActive: true })
    expect(mark()?.getAttribute('title')).toBe('composer.slowActive')
    expect(mark()?.getAttribute('aria-label')).toBe('composer.slowActive')
    expect(document.querySelector('.pop.model .chip .fast')).not.toBeNull()
  })
  test('nothing while it is off, or on an omp that does not say', () => {
    for (const state of [{ slowModeSupported: true, slowModeEnabled: false }, {}]) {
      show({ model, ...state })
      expect(mark()).toBeNull()
      unmount(app!)
      app = null
    }
  })
})

describe('the advisor mark on the model chip', () => {
  const mark = () => document.querySelector<HTMLElement>('.chip .advisor')
  const RUNNING = { name: 'default', status: 'running', model: { provider: 'fake', id: 'fake-model' } }

  test('none while it is off or on an omp without one', () => {
    show({ advisorEnabled: false, advisors: [] })
    expect(mark()).toBeNull()
    unmount(app!)
    show({})
    expect(mark()).toBeNull()
  })

  test('on and reviewing: a quiet mark; when an advisor fails, runs out of quota or has no model, the warning colour and what is wrong', () => {
    const { tab } = show({ advisorEnabled: true, advisors: [RUNNING] })
    expect(mark()?.getAttribute('title')).toBe('advisor.active')
    expect(mark()?.classList.contains('trouble')).toBe(false)
    for (const status of ['error', 'quota_exhausted', 'no_model']) {
      tab.state = { advisorEnabled: true, advisors: [RUNNING, { name: 'security', status }] }
      flushSync()
      expect(mark()?.classList.contains('trouble'), status).toBe(true)
      // The test's translations have no text for a status: it reads as omp says it.
      expect(mark()?.getAttribute('title')).toBe('advisor.trouble')
    }
    // On with nothing to review with: the same.
    tab.state = { advisorEnabled: true, advisors: [] }
    flushSync()
    expect(mark()?.classList.contains('trouble')).toBe(true)
    tab.state = { advisorEnabled: false, advisors: [] }
    flushSync()
    expect(mark()).toBeNull()
  })

  /** how the mark looks, and its hint */
  const look = () => [[...mark()!.classList].filter((c) => ['trouble', 'reviewing', 'loop'].includes(c)).join(' '), mark()!.title, mark()!.getAttribute('aria-label') === mark()!.title]
  const review = (tab: TabState, name: string, reviewing: boolean) => (tab.handle({ type: 'advisor_reviewing_changed', name, reviewing }), flushSync())

  test('while an advisor reviews it pulses, and the hint says so; its name only where there are others', () => {
    const { tab } = show({ advisorEnabled: true, advisors: [RUNNING] })
    review(tab, 'default', true)
    expect(look()).toEqual(['reviewing loop', 'advisor.reviewing', true])
    review(tab, 'default', false)
    expect(look()).toEqual(['', 'advisor.active', true])
    tab.state = { advisorEnabled: true, advisors: [RUNNING, { ...RUNNING, name: 'security' }] }
    review(tab, 'security', true)
    expect(look()[1]).toBe('advisor.reviewingNamed')
    expect(t).toHaveBeenCalledWith('advisor.reviewingNamed', { names: 'security' })
    review(tab, 'default', true)
    expect(t).toHaveBeenCalledWith('advisor.reviewingNamed', { names: 'security, default' })
  })

  test('with reduced motion its colour changes instead', () => {
    const { tab } = show({ advisorEnabled: true, advisors: [{ ...RUNNING, reviewing: true }] })
    motion.reduced = true
    flushSync()
    expect(look()).toEqual(['reviewing', 'advisor.reviewing', true])
    motion.reduced = false
    flushSync()
    expect(look()[0]).toBe('reviewing loop')
    review(tab, 'default', false)
    expect(look()[0]).toBe('')
  })

  test('an advisor in trouble shows over a review, its own or of another', () => {
    const { tab } = show({ advisorEnabled: true, advisors: [RUNNING, { ...RUNNING, name: 'security' }] })
    review(tab, 'default', true)
    tab.state = { advisorEnabled: true, advisors: [RUNNING, { ...RUNNING, name: 'security', status: 'error' }] }
    flushSync()
    expect(look()).toEqual(['trouble', 'advisor.trouble', true])
    tab.state = { advisorEnabled: true, advisors: [RUNNING, { ...RUNNING, name: 'security' }] }
    flushSync()
    expect(look()[0]).toBe('reviewing loop')
  })
})

describe('the thinking chip in auto mode', () => {
  const chip = () => [...document.querySelectorAll('.pop .chip, .chip')].map((c) => c.textContent).join('|')
  test('says the level omp chose for the turn beside auto', () => {
    show({ configuredThinkingLevel: 'auto', thinkingLevel: 'high' })
    expect(chip()).toContain('composer.thinking')
    expect(chip()).toContain('composer.thinking')
    expect(t).toHaveBeenCalledWith('composer.thinking', { level: 'composer.thinkingAuto:high' })
  })
  test('a fixed level shows as it is', () => {
    show({ configuredThinkingLevel: 'high', thinkingLevel: 'high' })
    expect(chip()).not.toContain('composer.thinkingAuto')
  })
})

describe('where omp compacts on its own, on the context meter', () => {
  const at = (percent: number, compactionBoundaries?: unknown) => ({ contextUsage: { tokens: 1000, contextWindow: 200_000, percent }, ...(compactionBoundaries === undefined ? {} : { compactionBoundaries }) })
  const mark = () => document.querySelector<HTMLElement>('.meter .mark')
  const warns = () => document.querySelector('.meter .fill')!.classList.contains('hi')
  const hint = () => document.querySelector<HTMLElement>('.meter')!.title.split('\n')
  /** Whether the bar warns at each of these uses, with the tab's state changing as omp sends it. */
  const warnsAt = (percents: number[], boundaries?: unknown) => {
    const { tab } = show(at(0, boundaries))
    return percents.map((p) => ((tab.state = at(p, boundaries)), flushSync(), warns()))
  }

  test("the default limit: a mark on it, and the warning from where omp prepares the summary", () => {
    expect(warnsAt([67.9, 68, 90], { thresholdPercent: 85.04, speculationPercent: 68 })).toEqual([false, true, true])
    expect(mark()?.style.left).toBe('85.04%')
    expect(hint()).toEqual(['composer.context', 'composer.autoCompact'])
    expect(vi.mocked(t)).toHaveBeenCalledWith('composer.autoCompact', { pct: 85 })
  })

  test('a limit below 75, with no summary prepared: the warning starts on it', () => {
    expect(warnsAt([39, 40], { thresholdPercent: 40, speculationPercent: null })).toEqual([false, true])
    expect(mark()?.style.left).toBe('40%')
  })

  test('a limit above 75, with no summary prepared: the warning starts at 75', () => {
    expect(warnsAt([74, 75], { thresholdPercent: 90, speculationPercent: null })).toEqual([false, true])
    expect(mark()?.style.left).toBe('90%')
  })

  test('none will run: no mark, the warning at 75, and the hint says so', () => {
    expect(warnsAt([74, 76], null)).toEqual([false, true])
    expect(mark()).toBeNull()
    expect(hint()).toEqual(['composer.context', 'composer.noAutoCompact'])
  })

  test('an omp that does not say: as before', () => {
    expect(warnsAt([74, 76])).toEqual([false, true])
    expect(mark()).toBeNull()
    expect(hint()).toEqual(['composer.context'])
  })

  test('the mark goes where omp says it is now', () => {
    const { tab } = show(at(10, { thresholdPercent: 85, speculationPercent: 68 }))
    tab.state = at(10, { thresholdPercent: 50, speculationPercent: null })
    flushSync()
    expect(mark()?.style.left).toBe('50%')
    tab.state = at(10, null)
    flushSync()
    expect(mark()).toBeNull()
  })
})

// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))
type Row = Record<string, unknown>
const ROWS: Row[] = [
  {
    provider: 'anthropic',
    id: 'claude-opus-4-1-20250805-with-a-long-id',
    name: 'Claude Opus',
    current: true,
    roles: ['slow', 'plan', 'default', 'review', 'commit'].map((role) => ({ role, label: role })),
  },
]
const go = vi.hoisted(() => ({
  rows: null as Record<string, unknown>[] | null,
  svc: {
    ModelRoles: vi.fn(async (_tab: string, _profile: string): Promise<{ profile: Record<string, unknown>; project: Record<string, unknown>; preset?: string; storage?: string }> => ({ profile: {}, project: {} })),
    SetModelRoles: vi.fn(async (_tab: string, _profile: string, _roles: Record<string, string>) => {}),
    Models: vi.fn(async (_profile: string): Promise<unknown[]> => []),
  },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({ rows: go.rows ?? ROWS, recent: 0 })), svc: go.svc, errorText: String }))

import ModelPicker from './ModelPicker.svelte'
import { TabState } from '../lib/tab.svelte'
import { call } from '../lib/bridge'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  go.rows = null
  vi.clearAllMocks()
})

test('with many roles the model keeps its own line; two roles show and "+N roles" opens the rest', async () => {
  const advisor = { overview: { supported: false, enabled: false, advisors: [] }, loadCost: vi.fn() }
  const tab = { id: 'tab-1', command: vi.fn(), fast: { enabled: false, active: false, supported: false }, slow: { enabled: false, supported: false, scope: '' }, presets: { names: [], active: null }, advisor } as unknown as TabState
  app = mount(ModelPicker, { target: document.body, props: { tab, onClose: () => {} } })
  await tick()
  await new Promise((r) => setTimeout(r, 0))
  flushSync()
  const row = document.querySelector('.row')!
  // The model and its provider are a line of their own, whole.
  expect(row.querySelector('.line .prov')?.textContent).toBe('anthropic/claude-opus-4-1-20250805-with-a-long-id')
  expect(row.querySelector('.line .prov')?.closest('.line')?.querySelector('.role')).toBeNull()
  // Every role shows, the default first.
  expect(row.querySelectorAll('.role')).toHaveLength(5)
  expect(row.querySelector('.role')?.textContent).toBe('default')
  expect(row.querySelector('.more')).toBeNull()
})

async function picker(state: Record<string, unknown>) {
  const tab = new TabState('tab-1', '/work', state)
  const setFast = vi.spyOn(tab, 'setFastMode').mockResolvedValue()
  const setSlow = vi.spyOn(tab, 'setSlowMode').mockResolvedValue()
  app = mount(ModelPicker, { target: document.body, props: { tab, onClose: () => {} } })
  await tick()
  flushSync()
  return { tab, setFast, setSlow }
}
const fastRow = () => document.querySelector<HTMLLabelElement>('.picker .fast')
const fastSwitch = () => fastRow()?.querySelector<HTMLInputElement>('input[role="switch"]')

test('Fast shows where the model takes it, and while it is on so it can be turned off; not on an omp that does not say', async () => {
  await picker({ fastModeSupported: true, fastModeEnabled: false })
  expect(fastRow()?.textContent).toContain('models.fast')
  expect(fastRow()?.textContent).toContain('models.fastHint')
  expect(fastSwitch()?.checked).toBe(false)
  unmount(app!)
  await picker({ fastModeSupported: false, fastModeEnabled: true })
  expect(fastSwitch()?.checked).toBe(true)
  unmount(app!)
  await picker({ fastModeSupported: false, fastModeEnabled: false })
  expect(fastRow()).toBeNull()
  unmount(app!)
  // An omp from before the fields: support unknown, no line.
  await picker({})
  expect(fastRow()).toBeNull()
})

test('the switch turns Fast on and off through omp', async () => {
  const { setFast } = await picker({ fastModeSupported: true, fastModeEnabled: false })
  fastSwitch()!.click()
  expect(setFast).toHaveBeenLastCalledWith(true)
  unmount(app!)
  const off = await picker({ fastModeSupported: true, fastModeEnabled: true })
  fastSwitch()!.click()
  expect(off.setFast).toHaveBeenLastCalledWith(false)
})

// The advisor: a line under Fast, on or off by /advisor, with each advisor, its model and how it stands.
const ADVISOR_COMMANDS = [{ name: 'advisor', subcommands: [{ name: 'on' }, { name: 'off' }, { name: 'status' }] }]
async function withAdvisor(state: Record<string, unknown>, commands: unknown[] = ADVISOR_COMMANDS, cost: number | null = null) {
  const tab = new TabState('tab-1', '/work', state)
  tab.handle({ type: 'available_commands_update', commands })
  const setEnabled = vi.spyOn(tab.advisor, 'setEnabled').mockResolvedValue(true)
  const chooseModel = vi.spyOn(tab.advisor, 'chooseModel').mockResolvedValue(true)
  vi.spyOn(tab.advisor, 'loadCost').mockImplementation(async () => {
    tab.advisor.cost = cost
  })
  const onClose = vi.fn()
  app = mount(ModelPicker, { target: document.body, props: { tab, onClose } })
  await tick()
  flushSync()
  await tick()
  return { tab, setEnabled, chooseModel, onClose }
}
const advisorRow = () => document.querySelector<HTMLElement>('.picker .advisor')
const advisorSwitch = () => advisorRow()?.querySelector<HTMLInputElement>('input[role="switch"]')
const lines = () => [...document.querySelectorAll('.picker .advisor .adv-line:not(.nomodel)')].map((l) => l.textContent?.replace(/\s+/g, ' ').trim())

test('the advisor line shows on an omp that has one, off or on; not on one without', async () => {
  await withAdvisor({ advisorEnabled: false, advisors: [] })
  expect(advisorRow()?.textContent).toContain('advisor.title')
  expect(advisorRow()?.textContent).toContain('advisor.hint')
  expect(advisorSwitch()?.checked).toBe(false)
  expect(lines()).toEqual([])
  unmount(app!)
  await withAdvisor({})
  expect(advisorRow()).toBeNull()
})

test('on: each advisor with its model and status; the cost when /advisor status says it', async () => {
  const state = {
    advisorEnabled: true,
    advisors: [
      { name: 'default', status: 'running', model: { provider: 'fake', id: 'fake-model' } },
      { name: 'security', status: 'quota_exhausted', model: { provider: 'a', id: 'b' } },
      { name: 'perf', status: 'error', model: { provider: 'c', id: 'd' } },
    ],
  }
  await withAdvisor(state, ADVISOR_COMMANDS, 0.0123)
  expect(advisorSwitch()?.checked).toBe(true)
  // The text is the status as omp says it here: the test's translations have none.
  expect(lines()).toEqual(['● default fake/fake-model running', '● security a/b quota_exhausted', '● perf c/d error'])
  expect(document.querySelector('.picker .advisor .dot.running')).not.toBeNull()
  expect(document.querySelector('.picker .advisor .st.error')).not.toBeNull()
  expect(advisorRow()?.textContent).toContain('advisor.cost')
  expect(advisorRow()?.querySelector('.nomodel')).toBeNull()
})

test('the switch turns the advisor on and off, and waits while omp does it', async () => {
  const on = await withAdvisor({ advisorEnabled: false, advisors: [] })
  advisorSwitch()!.click()
  expect(on.setEnabled).toHaveBeenLastCalledWith(true)
  unmount(app!)
  const off = await withAdvisor({ advisorEnabled: true, advisors: [{ name: 'default', status: 'running', model: { provider: 'a', id: 'b' } }] })
  advisorSwitch()!.click()
  expect(off.setEnabled).toHaveBeenLastCalledWith(false)
  unmount(app!)
  // omp offers no /advisor: the switch is there but cannot be used.
  await withAdvisor({ advisorEnabled: false, advisors: [] }, [])
  expect(advisorSwitch()?.disabled).toBe(true)
})

test('without a model it says so and offers to choose one from the same list; the pick sets the advisor role, not the conversation\'s', async () => {
  const { tab, chooseModel, onClose } = await withAdvisor({ advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] })
  const command = vi.spyOn(tab, 'command').mockResolvedValue(undefined)
  expect(lines()).toEqual(['● default no_model'])
  expect(advisorRow()?.querySelector('.nomodel')?.textContent).toContain('advisor.noModel')
  advisorRow()!.querySelector<HTMLButtonElement>('.nomodel button')!.click()
  flushSync()
  await tick()
  // The list is the same, now for the advisor: its own heading, no Fast or advisor line, and no "current" mark.
  expect(document.querySelector('.pick-head')?.textContent).toContain('advisor.pickTitle')
  expect(document.querySelector('input')?.getAttribute('placeholder')).toBe('advisor.pickSearch')
  expect(advisorRow()).toBeNull()
  expect(document.querySelector('.row .check')?.textContent).toBe('')
  document.querySelector<HTMLElement>('.row')!.click()
  await tick()
  expect(chooseModel).toHaveBeenCalledWith('anthropic/claude-opus-4-1-20250805-with-a-long-id')
  expect(command).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalled()
})

test('a roster that is empty while on is the same: no model, and the way to choose one', async () => {
  await withAdvisor({ advisorEnabled: true, advisors: [] })
  expect(advisorRow()?.querySelector('.nomodel')).not.toBeNull()
})

test('the pick for the advisor stays open when omp refuses, and "back" returns to the conversation\'s', async () => {
  const { chooseModel, onClose } = await withAdvisor({ advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] })
  chooseModel.mockResolvedValue(false)
  advisorRow()!.querySelector<HTMLButtonElement>('.nomodel button')!.click()
  flushSync()
  await tick()
  document.querySelector<HTMLElement>('.row')!.click()
  await tick()
  expect(onClose).not.toHaveBeenCalled()
  document.querySelector<HTMLButtonElement>('.pick-head .link')!.click()
  flushSync()
  expect(document.querySelector('.pick-head')).toBeNull()
  expect(advisorRow()).not.toBeNull()
})

test('before a pick for the advisor, a line says how far it goes: the whole profile, or not here when the project sets the role', async () => {
  const scope = async (project: Record<string, unknown>) => {
    go.svc.ModelRoles.mockResolvedValueOnce({ profile: { advisor: 'a/b' }, project })
    await withAdvisor({ advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] })
    expect(document.querySelector('.pick-scope')).toBeNull()
    advisorRow()!.querySelector<HTMLButtonElement>('.nomodel button')!.click()
    flushSync()
    const said = document.querySelector('.pick-scope')?.textContent
    unmount(app!)
    app = null
    return said
  }
  expect(await scope({})).toBe('advisor.pickScope')
  // A null there leaves the role to the profile.
  expect(await scope({ advisor: null, default: 'c/d' })).toBe('advisor.pickScope')
  expect(await scope({ advisor: 'c/d:high' })).toBe('advisor.pickProject')
})

const slowRow = () => document.querySelector<HTMLLabelElement>('.picker .band.slow')
const slowSwitch = () => slowRow()?.querySelector<HTMLInputElement>('input[role="switch"]')

test('Slow shows just under Fast where the model takes it, and while it is on; not otherwise', async () => {
  await picker({ fastModeSupported: true, slowModeSupported: true, slowModeEnabled: false })
  expect(fastRow()!.nextElementSibling).toBe(slowRow())
  expect(slowRow()?.textContent).toContain('models.slow')
  expect(slowSwitch()?.checked).toBe(false)
  unmount(app!)
  await picker({ slowModeSupported: false, slowModeEnabled: true })
  expect(slowSwitch()?.checked).toBe(true)
  unmount(app!)
  await picker({ slowModeSupported: false, slowModeEnabled: false })
  expect(slowRow()).toBeNull()
  unmount(app!)
  // An omp from before the fields says nothing: no line.
  await picker({})
  expect(slowRow()).toBeNull()
})

test('the hint says what Slow is for the model, and a global one that it applies to every conversation', async () => {
  await picker({ slowModeSupported: true, slowModeScope: 'session' })
  expect(slowRow()?.textContent).toContain('models.slowHintFlex')
  expect(slowRow()?.textContent).not.toContain('models.slowGlobal')
  unmount(app!)
  await picker({ slowModeSupported: true, slowModeScope: 'global' })
  expect(slowRow()?.textContent).toContain('models.slowHintLowPriority')
  expect(slowRow()?.textContent).toContain('models.slowGlobal')
})

test('the Slow switch asks omp to turn it on or off', async () => {
  const { setSlow } = await picker({ slowModeSupported: true, slowModeEnabled: false })
  slowSwitch()!.click()
  expect(setSlow).toHaveBeenLastCalledWith(true)
  unmount(app!)
  const off = await picker({ slowModeSupported: true, slowModeEnabled: true })
  slowSwitch()!.click()
  expect(off.setSlow).toHaveBeenLastCalledWith(false)
})

// The line under it all: which model new conversations start with, when it is not this one's.
describe('the default of new conversations', () => {
  const five = { provider: 'a', id: 'opus-5', name: 'Opus 5', thinking: ['auto', 'low', 'high', 'max'] }
  const six = { provider: 'a', id: 'opus-6', name: 'Opus 6', thinking: ['auto', 'low', 'high'] }
  const line = () => document.querySelector<HTMLElement>('.picker .start')
  async function on(model: Row, profile: Row, project: Row = {}, rows: Row[] = [{ ...five, roles: [{ role: 'default' }] }, six]) {
    go.rows = rows
    go.svc.ModelRoles.mockResolvedValueOnce({ profile, project })
    const tab = new TabState('tab-1', '/work', { model }, 'work')
    app = mount(ModelPicker, { target: document.body, props: { tab, onClose: () => {} } })
    await settled()
    return tab
  }
  async function settled() {
    for (let i = 0; i < 4; i++) {
      await tick()
      await new Promise((r) => setTimeout(r, 0))
    }
    flushSync()
  }

  test('shows only while the conversation is on another model, whatever the level', async () => {
    await on(six, { default: 'a/opus-5' })
    expect(go.svc.ModelRoles).toHaveBeenCalledWith('tab-1', 'work')
    expect(line()?.textContent).toContain('models.start')
    expect(line()?.querySelector('button')?.textContent).toBe('models.useAsDefault')
    unmount(app!)
    await on(five, { default: 'a/opus-5:high' })
    expect(line()).toBeNull()
    unmount(app!)
    // Not set: omp shows the one it chooses, or none; either way the conversation's can be made the default.
    await on(five, {})
    expect(line()).toBeNull()
    unmount(app!)
    await on(five, {}, {}, [five, six])
    expect(line()?.textContent).toContain('models.startAuto')
    line()!.querySelector('button')!.click()
    await settled()
    expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('tab-1', 'work', { default: 'a/opus-5' })
    expect(line()).toBeNull()
  })

  test('a click makes the conversation\'s model the default of the profile, with the level the default had; the line goes', async () => {
    const tab = await on(six, { default: 'a/opus-5:high', plan: 'a/opus-5' })
    const command = vi.spyOn(tab, 'command')
    line()!.querySelector('button')!.click()
    await settled()
    expect(go.svc.SetModelRoles.mock.calls).toEqual([['tab-1', 'work', { default: 'a/opus-6:high' }]])
    expect(line()).toBeNull()
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([['info', 'models.defaultSet']])
    // The conversation has its model already: nothing is asked of it.
    expect(command).not.toHaveBeenCalled()
  })

  test('a level the model lacks is dropped, and told; what omp refuses is told, and the line stays', async () => {
    const tab = await on(six, { default: 'a/opus-5:max' })
    go.svc.SetModelRoles.mockRejectedValueOnce(new Error('read-only'))
    line()!.querySelector('button')!.click()
    await settled()
    expect(line()).not.toBeNull()
    line()!.querySelector('button')!.click()
    await settled()
    expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('tab-1', 'work', { default: 'a/opus-6' })
    expect(tab.toasts.map((x) => [x.level, x.text])).toEqual([
      ['error', 'Error: read-only'],
      ['info', 'models.defaultSetLost'],
    ])
  })

  test('the levels of a model past the rows of the list are searched for, "off" among them', async () => {
    await on(six, { default: 'a/opus-5:off' }, {}, [{ ...five, thinking: ['auto', 'off', 'high'], roles: [{ role: 'default' }] }])
    vi.mocked(call).mockImplementationOnce((async () => ({ rows: [{ ...six, thinking: ['auto', 'off', 'high'] }] })) as typeof call)
    line()!.querySelector('button')!.click()
    await settled()
    expect(call).toHaveBeenCalledWith('tab-1', 'get_model_picker', { query: 'a/opus-6', limit: 80 })
    expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('tab-1', 'work', { default: 'a/opus-6:off' })
  })

  test('a preset in effect is what they start on, without the button, whatever the model here; the line follows a change of it', async () => {
    const roles = { profile: { default: 'a/opus-5' }, project: { default: 'a/opus-5' } }
    go.rows = [five, six]
    go.svc.ModelRoles.mockResolvedValueOnce({ ...roles, preset: 'deep' })
    const tab = new TabState('tab-1', '/work', { model: six })
    app = mount(ModelPicker, { target: document.body, props: { tab, onClose: () => {} } })
    await settled()
    expect(line()?.textContent).toBe('models.startPreset')
    expect(line()?.querySelector('button')).toBeNull()
    go.svc.ModelRoles.mockResolvedValueOnce({ ...roles, preset: '' })
    tab.handle({ type: 'config_update' })
    // omp tells of it before it has written the file.
    await settled()
    expect(go.svc.ModelRoles).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(line()?.textContent).toContain('models.startProject'))
  })

  test('the project\'s default is told, without the button: writing the profile\'s would not change it', async () => {
    await on(six, { default: 'a/opus-6' }, { default: 'a/opus-5' })
    expect(line()?.textContent).toContain('models.startProject')
    expect(line()?.querySelector('button')).toBeNull()
  })
})

describe('the presets', () => {
  const NAMES = ['deep', 'text']
  const row = () => document.querySelector<HTMLElement>('.picker .presets')
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.presets button')]
  const button = (name: string) => buttons().find((b) => b.textContent === name)!
  async function on(modelPresets: unknown, storage = 'global') {
    go.svc.ModelRoles.mockResolvedValueOnce({ profile: {}, project: {}, storage })
    const tab = new TabState('tab-1', '/work', { modelPresets, advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] })
    const switchPreset = vi.spyOn(tab, 'switchPreset')
    const onClose = vi.fn()
    app = mount(ModelPicker, { target: document.body, props: { tab, onClose } })
    await tick()
    await new Promise((r) => setTimeout(r, 0))
    flushSync()
    return { tab, switchPreset, onClose }
  }

  test('show by name, the active one marked and with "None" to leave it; nothing without any', async () => {
    await on({ names: NAMES, active: null })
    expect(buttons().map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['deep', 'false'], ['text', 'false']])
    unmount(app!)
    await on({ names: NAMES, active: 'text' })
    expect(buttons().map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['deep', 'false'], ['text', 'true'], ['presets.none', null]])
    // Not the advisor's: its model is not a preset's to choose.
    document.querySelector<HTMLButtonElement>('.nomodel button')!.click()
    flushSync()
    expect(row()).toBeNull()
    unmount(app!)
    await on({ names: [], active: null })
    expect(row()).toBeNull()
    unmount(app!)
    await on(undefined)
    expect(row()).toBeNull()
  })

  test('the hint says how far a switch goes', async () => {
    await on({ names: NAMES, active: 'text' })
    expect(new Set(buttons().map((b) => b.title))).toEqual(new Set(['presets.hint']))
    unmount(app!)
    await on({ names: NAMES, active: 'text' }, 'session')
    expect(new Set(buttons().map((b) => b.title))).toEqual(new Set(['presets.hintSession']))
  })

  test('the picker closes once the switch is done, and stays on a refusal', async () => {
    const { switchPreset, onClose } = await on({ names: NAMES, active: 'text' })
    switchPreset.mockResolvedValueOnce(false)
    button('deep').click()
    await tick()
    expect(switchPreset).toHaveBeenLastCalledWith('deep')
    expect(onClose).not.toHaveBeenCalled()
    switchPreset.mockResolvedValueOnce(true)
    button('presets.none').click()
    await tick()
    await tick()
    expect(switchPreset).toHaveBeenLastCalledWith(null)
    expect(onClose).toHaveBeenCalledOnce()
  })
})

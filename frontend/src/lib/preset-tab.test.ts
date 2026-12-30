import { beforeEach, expect, test, vi } from 'vitest'
import { call } from './bridge'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({ call: vi.fn(), svc: {}, errorText: String }))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => true, i18n: { locale: 'en' } }))

const on = (active: string | null) => ({ modelPresets: { names: ['deep', 'text'], active } })
/** what get_state says next, and what the prompt answers */
let state: Record<string, unknown>
let prompt: () => Promise<unknown>
beforeEach(() => {
  vi.clearAllMocks()
  state = on(null)
  prompt = async () => ({ agentInvoked: false })
  vi.mocked(call).mockImplementation((async (_id: string, command: string) => (command === 'get_state' ? state : command === 'prompt' ? prompt() : {})) as typeof call)
})
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const flush = () => new Promise((r) => setTimeout(r, 0))
const toasts = (tab: TabState) => tab.toasts.map((x) => [x.level, x.text])
const answer = async (tab: TabState, text: string, next = state) => {
  await flush()
  state = next
  tab.handle({ type: 'command_output', text })
}

test('a switch is told with what omp said, out of the chat, and takes no second one until then', async () => {
  const tab = new TabState('tab-1', '/w', { ...state })
  const done = tab.switchPreset('deep')
  expect(tab.switchingPreset).toBe(true)
  expect(await tab.switchPreset('text')).toBe(false)
  await answer(tab, 'Switched to preset "deep"', on('deep'))
  expect(await done).toBe(true)
  expect(sent()).toEqual(['/modelpreset switch deep'])
  expect(toasts(tab)).toEqual([['info', 'Switched to preset "deep"']])
  expect(tab.transcript.messages).toEqual([])
  expect(tab.switchingPreset).toBe(false)

  const cleared = tab.switchPreset(null)
  await answer(tab, 'Left model preset', on(null))
  expect(await cleared).toBe(true)
  expect(sent()[1]).toBe('/modelpreset clear')
})

test('it was refused when the preset omp has active is not the one asked for, whatever omp said', async () => {
  state = on('text')
  const tab = new TabState('tab-1', '/w', { ...state })
  for (const name of ['deep', null]) {
    const done = tab.switchPreset(name)
    await answer(tab, 'Switched, or so it says')
    expect(await done).toBe(false)
  }
  expect(toasts(tab)).toEqual([
    ['error', 'Switched, or so it says'],
    ['error', 'Switched, or so it says'],
  ])
})

test('a command that cannot be sent is a failure, and the next can be tried', async () => {
  const tab = new TabState('tab-1', '/w', { ...state })
  prompt = async () => Promise.reject(new Error('gone'))
  // None is active, which is what was asked for: it was not omp that did it.
  expect(await tab.switchPreset(null)).toBe(false)
  expect(toasts(tab)).toEqual([['error', 'presets.failed']])
  expect(tab.switchingPreset).toBe(false)
})

test('an omp that ends during a switch leaves none under way', async () => {
  const tab = new TabState('tab-1', '/w', { ...state })
  void tab.switchPreset('deep')
  tab.onRestarting(1, 3, 'crash')
  expect(tab.switchingPreset).toBe(false)
  expect(await tab.switchPreset('deep')).toBe(false)
})

test('an omp from before the presets has none', () => {
  expect(new TabState('tab-1', '/w', {}).presets).toEqual({ names: [], active: null })
})

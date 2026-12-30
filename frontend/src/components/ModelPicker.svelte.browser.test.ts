// The model picker by the keyboard alone, in a real browser: where the focus is as the list
// changes hands with the advisor and as its switch waits for omp, and what stays in place
// when only the labels of the rows change.
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '../style.css'

const go = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  /** the model omp shows with the default role */
  held: 'p/m2',
  sent: [] as string[],
  models: [] as unknown[],
}))
vi.mock('../lib/bridge', () => ({
  call: async (_tab: string, command: string, params?: { query?: string; message?: string }) => {
    if (command === 'get_state') return go.state
    if (command === 'prompt') return void go.sent.push(params!.message!)
    if (command === 'set_model') return void go.models.push(params)
    if (command !== 'get_model_picker') return null
    const all = Array.from({ length: 60 }, (_, i) => ({ provider: 'p', id: `m${i}`, name: `Model ${i}`, ...(go.held === `p/m${i}` ? { roles: [{ role: 'default', label: 'default' }] } : {}) }))
    // As omp: without a search, the models that hold a role come first.
    if (!params?.query) all.sort((a, b) => Number(!!b.roles) - Number(!!a.roles))
    return { rows: all.filter((m) => m.name.includes(params?.query ?? '')), recent: 0 }
  },
  svc: { ModelRoles: async () => ({ profile: { default: 'p/m2' }, project: {} }), SetModelRoles: async () => {} },
  errorText: String,
}))

import ModelPicker from './ModelPicker.svelte'
import { TabState } from '../lib/tab.svelte'
import { guardFocus } from '../lib/focus'
import { settle } from '../test-settle'

guardFocus(window)

let app: Record<string, unknown> | null = null
let tab: TabState
beforeEach(() => page.viewport(900, 800))
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  go.sent = []
  go.models = []
  go.held = 'p/m2'
})
async function press(keys: string) {
  await userEvent.keyboard(keys)
  await settle()
}
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
/** By the keyboard to a control of the picker: a list that scrolls is a stop too in Chromium. */
async function reach(el: () => Element, keys = '{Tab}') {
  for (let i = 0; i < 8 && document.activeElement !== el(); i++) await userEvent.keyboard(keys)
  expect(document.activeElement).toBe(el())
}
const search = () => q<HTMLInputElement>('.picker > input')

async function open(state: Record<string, unknown>) {
  go.state = state
  tab = new TabState('tab-1', '/work', state)
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'advisor', subcommands: [{ name: 'on' }, { name: 'off' }] }] })
  const host = document.createElement('div')
  host.style.cssText = 'position:absolute;bottom:20px;left:20px'
  document.body.append(host)
  app = mount(ModelPicker, { target: host, props: { tab, onClose: () => {} } })
  await settle()
  expect(document.activeElement).toBe(search())
}

test("the search takes the focus as the list becomes the advisor's, and again, empty, as it goes back to the conversation's", async () => {
  await open({ advisorEnabled: true, advisors: [{ name: 'default', status: 'no_model' }] })
  await press('Model 1')
  await reach(() => q('.nomodel button'))
  await press('{Enter}')
  expect(document.activeElement).toBe(search())
  expect(search().placeholder).toBe('Search a model for the advisor')
  expect(search().value).toBe('')
  await press('Model 5')
  expect(search().value).toBe('Model 5')

  await reach(() => q('.pick-head button'), '{Shift>}{Tab}{/Shift}')
  await press('{Enter}')
  expect(document.activeElement).toBe(search())
  expect(search().placeholder).not.toContain('advisor')
  expect(search().value).toBe('')
  expect(document.querySelectorAll('.picker .row')).toHaveLength(60)
  expect(go.models).toEqual([])
})

test('the switch of the advisor keeps the focus while omp turns it on, and takes no second turn until then', async () => {
  await open({ advisorEnabled: false, advisors: [] })
  const box = q<HTMLInputElement>('.picker .advisor input')
  await reach(() => box)
  await press(' ')
  expect(go.sent).toEqual(['/advisor on'])
  expect(document.activeElement).toBe(box)
  expect(box.getAttribute('aria-disabled')).toBe('true')
  await press(' {Enter}')
  expect(go.sent).toEqual(['/advisor on'])
  expect(box.checked).toBe(true)
  expect(go.models).toEqual([])

  go.state = { advisorEnabled: true, advisors: [{ name: 'default', status: 'running', model: { provider: 'p', id: 'm1' } }] }
  tab.handle({ type: 'command_output', text: 'Advisor enabled.' })
  await settle()
  expect(document.activeElement).toBe(box)
  expect(box.checked).toBe(true)
  expect(box.getAttribute('aria-disabled')).toBe('false')
  await press(' ')
  expect(go.sent).toEqual(['/advisor on', '/advisor off'])
})

test('the default made another: its label follows once omp has read it, with the search, the choice and the rows on screen as they were', async () => {
  await open({ model: { provider: 'p', id: 'm3', name: 'Model 3' } })
  const labelled = () => [...document.querySelectorAll('.picker .row')].filter((r) => r.querySelector('.role')).map((r) => r.querySelector('.nm')!.textContent)
  await press('Model')
  expect(labelled()).toEqual(['Model 2'])
  await press('{ArrowDown}'.repeat(25))
  const at = () => ({
    chosen: q('.picker .row.sel .nm').textContent,
    // In the list: the line under it goes with the click, and the picker stands on its bottom.
    top: Math.round(q('.picker .row.sel').getBoundingClientRect().top - q('.picker .list').getBoundingClientRect().top),
    search: search().value,
    order: [...document.querySelectorAll('.picker .row .nm')].map((n) => n.textContent).join(),
  })
  const before = at()
  expect(before.chosen).toBe('Model 25')
  expect(q('.picker .list').scrollTop).toBeGreaterThan(200)
  await reach(() => q('.picker .start button'))
  await press('{Enter}')
  // omp has not read its config yet.
  await new Promise((r) => setTimeout(r, 400))
  expect(labelled()).toEqual(['Model 2'])
  go.held = 'p/m3'
  await vi.waitFor(() => expect(labelled()).toEqual(['Model 3']), { timeout: 3000 })
  await settle()
  expect(at()).toEqual(before)
})

test('the presets are reached and switched by the keyboard, and keep the focus while omp works and when it refuses', async () => {
  const on = (active: string | null) => ({ modelPresets: { names: ['deep', 'text'], active } })
  await open(on(null))
  const button = (name: string) => [...document.querySelectorAll('.presets button')].find((b) => b.textContent === name)!
  await reach(() => button('deep'), '{Shift>}{Tab}{/Shift}')
  await press('{Enter}')
  expect(go.sent).toEqual(['/modelpreset switch deep'])
  expect(document.activeElement).toBe(button('deep'))
  expect(button('text').getAttribute('aria-disabled')).toBe('true')
  await press('{Enter}')
  expect(go.sent).toHaveLength(1)
  tab.handle({ type: 'command_output', text: 'not applied' })
  await settle()
  expect(document.activeElement).toBe(button('deep'))
  expect(button('text').getAttribute('aria-disabled')).toBe('false')

  // Done: the focus is the composer's.
  const composer = document.createElement('textarea')
  composer.dataset.composer = ''
  document.body.append(composer)
  await press('{Enter}')
  go.state = on('deep')
  tab.handle({ type: 'command_output', text: 'Switched' })
  await settle()
  expect(document.activeElement).toBe(composer)
})

test('many presets, and a long name, take more lines and not more width; the list stays on screen', async () => {
  await open({})
  const width = q('.picker').getBoundingClientRect().width
  unmount(app!)
  await open({ modelPresets: { names: ['a'.repeat(120), ...Array.from({ length: 60 }, (_, i) => `preset-${i}`)], active: 'preset-3' } })
  const picker = q('.picker').getBoundingClientRect()
  expect(picker.width).toBe(width)
  expect(picker.top).toBeGreaterThan(0)
  const row = q('.presets')
  expect(row.scrollWidth).toBe(row.clientWidth)
  const tops = new Set([...row.querySelectorAll('button')].map((b) => b.getBoundingClientRect().top))
  expect(tops.size).toBeGreaterThan(3)
})

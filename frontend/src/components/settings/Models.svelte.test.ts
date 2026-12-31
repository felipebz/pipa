// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The profile's config.yml, the project's, the catalog, and what omp shows in the tab.
const go = vi.hoisted(() => {
  const state = {
    profile: {} as Record<string, unknown>,
    project: {} as Record<string, unknown>,
    rows: [] as unknown[],
    refuse: '',
    preset: '',
  }
  const model = (provider: string, id: string, name: string, thinking: string[] | null, kind = 'chat') => ({ selector: `${provider}/${id}`, provider, id, name, kind, thinking })
  const svc = {
    ModelRoles: vi.fn(async (_tab: string, _profile: string) => ({ profile: { ...state.profile }, project: { ...state.project }, preset: state.preset })),
    Models: vi.fn(async (_profile: string) => [
      model('a', 'opus-5', 'Opus 5', ['low', 'high', 'max']),
      model('a', 'opus-6', 'Opus 6', ['low', 'high']),
      model('b', 'mini:batch', 'Mini (batch)', null),
      model('a', 'paint-1', 'Paint 1', null, 'image'),
      model('b', 'paint-2', 'Paint 2', null, 'image'),
      model('b', 'voice', 'Voice', null, 'tts'),
    ]),
    AgentModels: vi.fn(async () => ({ profile: {}, project: {} })),
    ListAgents: vi.fn(async () => []),
    SetModelRoles: vi.fn(async (_tab: string, _profile: string, roles: Record<string, string>) => {
      if (state.refuse) throw new Error(state.refuse)
      for (const [role, value] of Object.entries(roles)) {
        if (value) state.profile[role] = value
        else delete state.profile[role]
      }
    }),
  }
  return { state, svc, call: vi.fn(async () => ({ rows: state.rows })) }
})
vi.mock('../../lib/bridge', () => ({ svc: go.svc, call: go.call, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))

import Models from './Models.svelte'
import { setLocale } from '../../lib/i18n.svelte'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  vi.clearAllMocks()
  setLocale('pt-BR')
  go.state.refuse = ''
  go.state.preset = ''
  go.state.project = {}
  go.state.profile = { slow: 'a/opus-5:max', default: 'a/opus-5', plan: 'a/opus-5:high', commit: 'b/mini:batch', review: ['a/opus-5', 'b/mini:batch'] }
  go.state.rows = [
    { provider: 'a', id: 'opus-5', name: 'Opus 5', roles: [{ role: 'default' }, { role: 'plan' }] },
    { provider: 'b', id: 'mini:batch', name: 'Mini (batch)', roles: [{ role: 'smol', auto: true }] },
  ]
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0)
    else await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
async function show(props: { tabId?: string; onSection?: (id: string) => void } = {}) {
  app = mount(Models, { target: document.body, props: { info: {}, profile: 'work', tabId: 'tab-1', ...props } })
  await settle()
}
const role = (name: string) => document.querySelector<HTMLElement>(`[data-role="${name}"]`)!
const which = (name: string) => [...role(name).querySelectorAll('.which span')].map((s) => s.textContent)
const level = (name: string) => role(name).querySelector<HTMLSelectElement>('select')
const press = async (name: string, label: string) => {
  ;[...role(name).querySelectorAll('button')].find((b) => b.textContent === label)!.click()
  await settle()
}
async function pick(name: string, model: string) {
  role(name).querySelector<HTMLButtonElement>('.model')!.click()
  flushSync()
  ;[...role(name).querySelectorAll<HTMLElement>('.row')].find((r) => r.querySelector('.nm')?.textContent === model)!.click()
  await settle()
}

test('a line per role, the default first: those configured, and those omp chooses for in the tab', async () => {
  await show()
  expect(go.svc.ModelRoles).toHaveBeenCalledWith('tab-1', 'work')
  expect([...document.querySelectorAll<HTMLElement>('[data-role]')].map((r) => r.dataset.role)).toEqual(['default', 'commit', 'plan', 'review', 'slow', 'smol'])
  expect(role('default').querySelector('.head')?.textContent).toContain('novas conversas')
  expect(which('default')).toEqual(['Opus 5', 'a/opus-5'])
  expect(which('commit')).toEqual(['Mini (batch)', 'b/mini:batch'])
  // A list to fall back on is its text, without a level to choose.
  expect(role('review').querySelector('.raw')?.textContent).toBe('a/opus-5, b/mini:batch')
  expect(level('review')).toBeNull()
  // omp's choice, with nothing to take out.
  expect(which('smol')).toEqual(['automático', 'b/mini:batch'])
  expect(role('smol').textContent).not.toContain('Remover modelo')
})

test('without a tab the roles are the configured ones', async () => {
  await show({ tabId: '' })
  expect(go.call).not.toHaveBeenCalled()
  expect(role('smol')).toBeNull()
  expect(which('default')).toEqual(['Opus 5', 'a/opus-5'])
})

test("the levels are the model's own and its default; a choice is written with the model", async () => {
  await show()
  expect([...level('plan')!.options].map((o) => o.textContent)).toEqual(['padrão do modelo', 'low', 'high', 'max'])
  expect(level('plan')!.value).toBe('high')
  expect(level('default')!.value).toBe('')
  expect(level('commit')!.disabled).toBe(true)
  const select = level('plan')!
  select.value = 'low'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { plan: 'a/opus-5:low' })
  select.value = ''
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { plan: 'a/opus-5' })
})

test('a new model asks about the roles on the same old one before it writes; in all, each keeps its level and the lost ones are told', async () => {
  await show()
  await pick('default', 'Opus 6')
  expect(role('default').querySelector('.ask')?.textContent).toContain('Trocar também em plan e slow?')
  expect(which('default')).toEqual(['Opus 6', 'a/opus-6'])
  expect(go.svc.SetModelRoles).not.toHaveBeenCalled()
  await press('default', 'Trocar em todos')
  expect(go.svc.SetModelRoles.mock.calls).toEqual([['', 'work', { default: 'a/opus-6', plan: 'a/opus-6:high', slow: 'a/opus-6' }]])
  expect(role('default').querySelector('.ask')).toBeNull()
  expect(role('default').textContent).toContain('Opus 6 não tem o nível que estava em slow (max)')
  expect(which('plan')).toEqual(['Opus 6', 'a/opus-6'])
  expect(role('review').querySelector('.raw')?.textContent).toBe('a/opus-5, b/mini:batch')
})

test('or only in this one; a role that shares its model with none is not asked about', async () => {
  await show()
  await pick('plan', 'Opus 6')
  await press('plan', 'Só este')
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { plan: 'a/opus-6:high' })
  expect(which('default')).toEqual(['Opus 5', 'a/opus-5'])
  await pick('commit', 'Opus 6')
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { commit: 'a/opus-6' })
  expect(go.svc.SetModelRoles).toHaveBeenCalledTimes(2)
})

test('the same model again changes nothing', async () => {
  await show()
  await pick('plan', 'Opus 5')
  expect(role('plan').querySelector('.ask')).toBeNull()
  expect(go.svc.SetModelRoles).not.toHaveBeenCalled()
})

test('a role left without a model keeps its line: "automatic" once omp shows its choice, never before; and it can have one again', async () => {
  vi.useFakeTimers()
  try {
    await show()
    await press('slow', 'Remover modelo')
    expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { slow: '' })
    expect(which('slow')).toEqual(['não definido'])
    expect(level('slow')).toBeNull()
    // omp still has the old value the first time it is asked, and the next one its own choice.
    go.state.rows = [{ provider: 'a', id: 'opus-5', name: 'Opus 5', roles: [{ role: 'slow' }] }]
    await vi.advanceTimersByTimeAsync(1500)
    await settle()
    expect(which('slow')).toEqual(['não definido'])
    go.state.rows = [{ provider: 'a', id: 'opus-6', name: 'Opus 6', roles: [{ role: 'slow', auto: true }] }]
    await vi.advanceTimersByTimeAsync(1500)
    await settle()
    expect(which('slow')).toEqual(['automático', 'a/opus-6'])
    await pick('slow', 'Opus 5')
    expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { slow: 'a/opus-5' })
  } finally {
    vi.useRealTimers()
  }
})

test('one of your own has no choice of omp\'s to go back to: it says so, with what goes without it; the default is always automatic', async () => {
  vi.useFakeTimers()
  try {
    go.state.profile = { default: 'a/opus-5', mine: 'a/opus-6' }
    await show()
    await press('mine', 'Remover modelo')
    expect(role('mine').textContent).not.toContain('@mine')
    go.state.rows = [{ provider: 'a', id: 'opus-5', name: 'Opus 5', roles: [{ role: 'default' }] }]
    await vi.advanceTimersByTimeAsync(1500)
    await settle()
    expect(which('mine')).toEqual(['sem modelo'])
    expect(role('mine').textContent).toContain('agentes que usam @mine ficam sem ele')
    await press('default', 'Remover modelo')
    go.state.rows = []
    await vi.advanceTimersByTimeAsync(1500)
    await settle()
    expect(which('default')).toEqual(['automático'])
    expect(role('default').textContent).not.toContain('@default')
  } finally {
    vi.useRealTimers()
  }
})

test('"auto" and "off" are levels where the tab\'s omp shows them: told from the model, chosen, and kept when it changes', async () => {
  go.state.profile = { default: 'a/opus-5:off', plan: 'a/opus-5:auto', slow: 'a/opus-5:max' }
  go.state.rows = [
    { provider: 'a', id: 'opus-5', name: 'Opus 5', thinking: ['auto', 'off', 'low', 'high', 'max'], roles: [{ role: 'default' }] },
    { provider: 'a', id: 'opus-6', name: 'Opus 6', thinking: ['auto', 'low', 'high'] },
  ]
  await show()
  expect(which('default')).toEqual(['Opus 5', 'a/opus-5'])
  expect([level('default')!.value, level('plan')!.value, level('slow')!.value]).toEqual(['off', 'auto', 'max'])
  expect([...level('default')!.options].map((o) => o.textContent)).toEqual(['padrão do modelo', 'auto', 'off', 'low', 'high', 'max'])
  await pick('default', 'Opus 6')
  await press('default', 'Trocar em todos')
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { default: 'a/opus-6', plan: 'a/opus-6:auto', slow: 'a/opus-6' })
  expect(role('default').textContent).toContain('default (off) e slow (max)')
})

test('without a tab only the catalog\'s levels are known: "auto" and "off" are text', async () => {
  go.state.profile = { default: 'a/opus-5:off', plan: 'a/opus-5:auto', slow: 'a/opus-5:max' }
  await show({ tabId: '' })
  expect(role('default').querySelector('.raw')?.textContent).toBe('a/opus-5:off')
  expect(role('plan').querySelector('.raw')?.textContent).toBe('a/opus-5:auto')
  expect(level('slow')!.value).toBe('max')
  expect([...level('slow')!.options].map((o) => o.textContent)).toEqual(['padrão do modelo', 'low', 'high', 'max'])
})

test('a role whose model is not for chat is offered models of the same kind only, also right after losing it', async () => {
  go.state.profile = { default: 'a/opus-5', image: 'a/paint-1' }
  await show()
  const offered = async (name: string) => {
    role(name).querySelector<HTMLButtonElement>('.model')!.click()
    await settle()
    const rows = [...role(name).querySelectorAll('.row .nm')].map((r) => r.textContent)
    document.querySelector<HTMLElement>('.backdrop')!.click()
    flushSync()
    return rows
  }
  expect(which('image')).toEqual(['Paint 1', 'a/paint-1'])
  expect(await offered('image')).toEqual(['Paint 1', 'Paint 2'])
  expect(await offered('default')).toEqual(['Opus 5', 'Opus 6', 'Mini (batch)'])
  await press('image', 'Remover modelo')
  expect(await offered('image')).toEqual(['Paint 1', 'Paint 2'])
  await pick('image', 'Paint 2')
  expect(go.svc.SetModelRoles).toHaveBeenLastCalledWith('', 'work', { image: 'b/paint-2' })
})

test('a value that is not one model opens no list: its text, and the way to edit it as text', async () => {
  go.state.profile = { default: 'a/opus-5', plan: '@slow', slow: 'a/gone:high', review: ['a/opus-5', 'b/mini:batch'] }
  const onSection = vi.fn()
  await show({ onSection })
  for (const [name, text] of [['plan', '@slow'], ['slow', 'a/gone:high'], ['review', 'a/opus-5, b/mini:batch']]) {
    expect(role(name).querySelector('.raw')?.textContent, name).toBe(text)
    expect(role(name).querySelector('.model'), name).toBeNull()
    expect(level(name), name).toBeNull()
  }
  await press('review', 'Editar em omp')
  expect(onSection).toHaveBeenCalledWith('omp')
  expect(role('default').textContent).not.toContain('Editar em omp')
})

test('a new role is named, then given a model; the name is checked as omp does', async () => {
  await show()
  const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!
  const name = async (text: string) => {
    const input = document.querySelector<HTMLInputElement>('.add input')!
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  button('Adicionar papel…').click()
  await settle()
  expect(document.activeElement).toBe(document.querySelector('.add input'))
  expect(button('Escolher modelo').disabled).toBe(true)
  for (const [bad, why] of [['2x', 'Comece com uma letra'], ['my role', 'Comece com uma letra'], ['a:b', 'Comece com uma letra'], ['plan', 'já está na lista']]) {
    await name(bad)
    expect(document.querySelector('.hint')?.textContent, bad).toContain(why)
    expect(button('Escolher modelo').disabled, bad).toBe(true)
  }
  await name('fast_2')
  button('Escolher modelo').click()
  await settle()
  // Its line is there with the list open; nothing is written until a model is picked.
  expect(document.querySelector('.add')).toBeNull()
  expect(role('fast_2').querySelector('.picker')).not.toBeNull()
  expect(go.svc.SetModelRoles).not.toHaveBeenCalled()
  // What it lacks is told only if it is left without one.
  expect(role('fast_2').textContent).not.toContain('ficam sem ele')
  role('fast_2').querySelector<HTMLElement>('.backdrop')!.click()
  await settle()
  expect(role('fast_2').textContent).toContain('agentes que usam @fast_2 ficam sem ele')
  role('fast_2').querySelector<HTMLButtonElement>('.model')!.click()
  await settle()
  ;[...role('fast_2').querySelectorAll<HTMLElement>('.row')].find((r) => r.textContent?.includes('Opus 6'))!.click()
  await settle()
  expect(go.svc.SetModelRoles.mock.calls).toEqual([['', 'work', { fast_2: 'a/opus-6' }]])
  expect(which('fast_2')).toEqual(['Opus 6', 'a/opus-6'])
})

test('Esc leaves the new role, back to its button, and not the dialog', async () => {
  await show()
  const open = () => document.querySelector<HTMLButtonElement>('.new')!
  open().click()
  await settle()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  await settle()
  expect(document.querySelector('.add')).toBeNull()
  expect(document.activeElement).toBe(open())
})

test('what omp refuses shows at the role, and the question stays to try again', async () => {
  await show()
  go.state.refuse = 'config.yml is read-only'
  await pick('default', 'Opus 6')
  await press('default', 'Só este')
  expect(role('default').querySelector('[role="alert"]')?.textContent).toBe('config.yml is read-only')
  expect(role('default').querySelector('.ask')).not.toBeNull()
  expect(which('plan')).toEqual(['Opus 5', 'a/opus-5'])
})

test("the project's model, which wins in the folder, is told at the role, one only the project sets too", async () => {
  go.state.project = { default: 'a/opus-6:low', plan: null, vision: '@slow' }
  await show()
  expect(role('default').textContent).toContain('Nesta pasta vale o do projeto: Opus 6')
  expect(role('plan').textContent).not.toContain('Nesta pasta')
  expect(which('vision')).toEqual(['não definido'])
  expect(role('vision').textContent).toContain('Nesta pasta vale o do projeto: @slow')
})

test('the list starts on the role\'s own model, then those in use, searches, and Esc closes it alone', async () => {
  await show()
  const button = role('commit').querySelector<HTMLButtonElement>('.model')!
  button.focus()
  button.click()
  await settle()
  const rows = () => [...role('commit').querySelectorAll('.row .nm')].map((r) => r.textContent)
  expect(rows()).toEqual(['Mini (batch)', 'Opus 5', 'Opus 6'])
  expect(role('commit').querySelector('.row.sel .check')?.textContent).toBe('●')
  const input = role('commit').querySelector<HTMLInputElement>('.picker input')!
  expect(document.activeElement).toBe(input)
  input.value = 'opus 6'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
  expect(rows()).toEqual(['Opus 6'])
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  flushSync()
  expect(role('commit').querySelector('.picker')).toBeNull()
  expect(document.activeElement).toBe(button)
})

test('a preset in effect is told on top: its roles are used instead of these', async () => {
  await show()
  expect(document.querySelector('[role="note"]')).toBeNull()
  unmount(app!)
  go.state.preset = 'deep'
  await show()
  expect(document.querySelector('[role="note"]')?.textContent).toBe('Os papéis definidos pelo preset deep valem no lugar dos desta tela.')
  expect(document.querySelectorAll('[data-role]').length).toBeGreaterThan(0)
})

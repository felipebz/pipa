// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// The profile's config.yml, the project's, what the listing omp says, and what the tab's omp shows.
const go = vi.hoisted(() => {
  const state = {
    roles: {} as Record<string, unknown>,
    preset: '',
    profile: {} as Record<string, unknown>,
    project: {} as Record<string, unknown>,
    rows: [] as unknown[],
    agents: (async () => []) as () => Promise<unknown[]>,
    refuse: '',
  }
  const model = (id: string, name: string, thinking: string[] | null, kind = 'chat') => ({ selector: `a/${id}`, provider: 'a', id, name, kind, thinking })
  const svc = {
    ModelRoles: vi.fn(async () => ({ profile: { ...state.roles }, project: {}, preset: state.preset })),
    Models: vi.fn(async () => [model('big', 'Big', ['low', 'high']), model('mini:batch', 'Mini', ['low']), model('paint', 'Paint', null, 'image')]),
    AgentModels: vi.fn(async (_tab: string, _profile: string) => ({ profile: { ...state.profile }, project: { ...state.project } })),
    ListAgents: vi.fn((_tab: string, _profile: string) => state.agents()),
    SetAgentModels: vi.fn(async (_tab: string, _profile: string, models: Record<string, string>) => {
      if (state.refuse) throw new Error(state.refuse)
      for (const [name, value] of Object.entries(models)) {
        if (value) state.profile[name] = value
        else delete state.profile[name]
      }
    }),
  }
  return { state, svc, call: vi.fn(async () => ({ rows: state.rows })) }
})
vi.mock('../../lib/bridge', () => ({ svc: go.svc, call: go.call, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))

import Models from './Models.svelte'
import { setLocale } from '../../lib/i18n.svelte'

const kind = (name: string, model: string[], source = 'bundled') => ({ name, description: `About ${name}`, model, source })
let app: Record<string, unknown> | null = null
beforeEach(() => {
  vi.clearAllMocks()
  setLocale('pt-BR')
  Object.assign(go.state, {
    roles: { default: 'a/big', smol: 'a/mini:batch', drawing: 'a/paint' },
    preset: '',
    profile: {},
    project: {},
    refuse: '',
    rows: [{ provider: 'a', id: 'big', name: 'Big', roles: [{ role: 'default' }, { role: 'slow', auto: true }] }],
    agents: async () => [kind('scout', ['@smol']), kind('reviewer', ['@slow']), kind('mine', ['a/big:high'], 'user'), kind('security', []), kind('heir', ['@default']), kind('either', ['a/big', '@smol'])],
  })
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  setLocale('en')
})

async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
async function show(props: { tabId?: string; preset?: string; onSection?: (id: string) => void } = {}) {
  app = mount(Models, { target: document.body, props: { info: {}, profile: 'work', tabId: 'tab-1', ...props } })
  await settle()
}
const agent = (name: string) => document.querySelector<HTMLElement>(`[data-agent="${name}"]`)!
const names = () => [...document.querySelectorAll<HTMLElement>('[data-agent]')].map((r) => r.dataset.agent)
const which = (name: string) => [...agent(name).querySelectorAll('.which span')].map((s) => s.textContent)
const button = (name: string, label: string) => [...agent(name).querySelectorAll('button')].find((b) => b.textContent === label)
const says = (name: string) => agent(name).querySelector('[role="status"], [role="alert"]')?.textContent
const rows = (name: string) => [...agent(name).querySelectorAll<HTMLElement>('.row')]
async function pick(name: string, label: string) {
  agent(name).querySelector<HTMLButtonElement>('.model')!.click()
  flushSync()
  rows(name).find((r) => r.querySelector('.nm')?.textContent === label)!.click()
  await settle()
}

test('a line per agent, with its description and where its model comes from', async () => {
  await show()
  expect(go.svc.ListAgents).toHaveBeenCalledExactlyOnceWith('tab-1', 'work')
  expect(names()).toEqual(['scout', 'reviewer', 'mine', 'security', 'heir', 'either'])
  expect(agent('scout').textContent).toContain('About scout')
  expect(which('scout')).toEqual(['papel smol', 'a/mini:batch'])
  // The model omp chose for a role nobody set.
  expect(which('reviewer')).toEqual(['papel slow', 'a/big'])
  expect(which('mine')).toEqual(['Big', 'a/big:high'])
  expect(which('security')).toEqual(['sem modelo próprio'])
  // Defined on the default role, it runs on the conversation's model: which, is not known here.
  expect(which('heir')).toEqual(['papel default'])
  expect(which('either')).toEqual(['a/big, @smol'])
  expect(button('scout', 'Remover')).toBeUndefined()
})

test('the roles do not wait for the list', async () => {
  let answer = (_: unknown[]) => {}
  go.state.agents = () => new Promise((r) => (answer = r))
  await show()
  expect(document.querySelectorAll('[data-role]').length).toBeGreaterThan(0)
  expect(document.body.textContent).toContain('Lendo os subagentes…')
  answer([kind('scout', ['@smol'])])
  await settle()
  expect(names()).toEqual(['scout'])
})

test('a role is chosen, or a model with a level; removed, the definition is back', async () => {
  await show()
  agent('security').querySelector<HTMLButtonElement>('.model')!.click()
  flushSync()
  // The roles that have a model for chat, then the chat models.
  expect(rows('security').map((r) => r.querySelector('.nm')?.textContent)).toEqual(['@default', '@slow', '@smol', 'Big', 'Mini'])
  rows('security')[2].click()
  await settle()
  expect(go.svc.SetAgentModels).toHaveBeenLastCalledWith('', 'work', { security: '@smol' })
  expect(which('security')).toEqual(['papel smol', 'a/mini:batch'])

  await pick('scout', 'Big')
  const level = agent('scout').querySelector('select')!
  expect([...level.options].map((o) => o.textContent)).toEqual(['nível padrão', 'low', 'high'])
  level.value = 'high'
  level.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.state.profile).toEqual({ security: '@smol', scout: 'a/big:high' })
  // Another model without that level: told.
  await pick('scout', 'Mini')
  expect(go.state.profile.scout).toBe('a/mini:batch')
  expect(says('scout')).toBe('Mini não tem o nível high: ficou o nível padrão.')

  button('scout', 'Remover')!.click()
  await settle()
  expect(go.svc.SetAgentModels).toHaveBeenLastCalledWith('', 'work', { scout: '' })
  expect(which('scout')).toEqual(['papel smol', 'a/mini:batch'])
  expect(go.state.profile).toEqual({ security: '@smol' })
})

test('the search finds roles too, and what is in use comes first', async () => {
  await show()
  agent('mine').querySelector<HTMLButtonElement>('.model')!.click()
  await settle()
  expect(rows('mine')[0].querySelector('.nm')?.textContent).toBe('Big')
  const input = agent('mine').querySelector<HTMLInputElement>('.picker input')!
  input.value = 'smol'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  flushSync()
  expect(rows('mine').map((r) => r.querySelector('.nm')?.textContent)).toEqual(['@smol'])
})

test('a list of models is its text, edited in the omp section; an agent that is not here keeps its line', async () => {
  go.state.profile = { scout: ['a/big', '@smol'], gone: '@smol:high' }
  const onSection = vi.fn()
  await show({ onSection })
  expect(agent('scout').querySelector('.raw')?.textContent).toBe('a/big, @smol')
  expect(agent('scout').querySelector('.model')).toBeNull()
  button('scout', 'Editar em omp')!.click()
  expect(onSection).toHaveBeenCalledWith('omp')
  expect(names().at(-1)).toBe('gone')
  expect(which('gone')).toEqual(['papel smol:high', 'a/mini:batch'])
  expect(agent('gone').textContent).toContain('não encontrado nesta pasta')
  await pick('reviewer', 'Big')
  expect(go.svc.SetAgentModels).toHaveBeenLastCalledWith('', 'work', { reviewer: 'a/big' })
})

test("the project's choice, which wins in the folder, is told", async () => {
  go.state.project = { scout: '@slow', mine: 'a/mini:batch' }
  await show()
  expect(agent('scout').textContent).toContain('Nesta pasta vale o do projeto: papel slow')
  expect(agent('mine').textContent).toContain('Nesta pasta vale o do projeto: Mini')
  expect(agent('reviewer').textContent).not.toContain('Nesta pasta')
})

test.each([
  ['of the configuration', { state: 'deep', props: {} }],
  ['of the conversation alone', { state: '', props: { preset: 'deep' } }],
])('with a preset on, %s, a fixed model is told not to follow it; a role does', async (_, { state, props }) => {
  go.state.preset = state
  await show(props)
  // The preset may give smol another model than the configuration's: only omp could say it.
  expect(which('scout')).toEqual(['papel smol'])
  expect(which('reviewer')).toEqual(['papel slow', 'a/big'])
  await pick('scout', 'Big')
  expect(says('scout')).toBe('Um modelo fixo não muda ao trocar de preset; um papel muda.')
  await pick('scout', '@slow')
  expect(says('scout')).toBeUndefined()
})

test('without a preset nothing is told', async () => {
  await show()
  await pick('scout', 'Big')
  expect(says('scout')).toBeUndefined()
})

test('a list that fails says why there, with what is configured; the roles work', async () => {
  go.state.agents = async () => Promise.reject(new Error('omp --mode rpc: boom'))
  go.state.profile = { scout: 'a/big' }
  await show()
  expect(document.querySelector('section [role="alert"]')?.textContent).toBe('omp --mode rpc: boom')
  expect(names()).toEqual(['scout'])
  expect(which('scout')).toEqual(['Big', 'a/big'])
  expect(agent('scout').textContent).not.toContain('não encontrado')
  expect(document.querySelectorAll('[data-role]').length).toBeGreaterThan(0)
  await pick('scout', '@smol')
  expect(go.state.profile).toEqual({ scout: '@smol' })
})

test('what omp refuses shows at the agent', async () => {
  await show()
  go.state.refuse = 'omp config set: no'
  await pick('scout', 'Big')
  expect(says('scout')).toBe('omp config set: no')
  expect(which('scout')).toEqual(['papel smol', 'a/mini:batch'])
})

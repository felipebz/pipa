// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

const go = vi.hoisted(() => {
  const entry = (id: string, type: string, over: Record<string, unknown> = {}) => ({ id, type, description: '', value: null, hasValue: false, redacted: false, options: null, set: false, layer: null, ...over })
  const state = {
    list: [] as ReturnType<typeof entry>[],
    refuse: '',
  }
  const svc = {
    OmpConfig: vi.fn(async (_tab: string, _profile: string, scope: string) => ({ scope, entries: state.list })),
    SetOmpConfig: vi.fn(async (_profile: string, _key: string, _value: string) => {
      if (state.refuse) throw new Error(state.refuse)
    }),
    ResetOmpConfig: vi.fn(async (_profile: string, _key: string) => {}),
  }
  return { entry, state, svc }
})
vi.mock('../../lib/bridge', () => ({ svc: go.svc, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('../../lib/i18n.svelte', () => ({
  t: (key: string) => key,
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import Omp from './Omp.svelte'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  vi.clearAllMocks()
  go.state.refuse = ''
  go.state.list = [
    go.entry('ui.flag', 'boolean', { description: 'A switch.', value: false, hasValue: true }),
    go.entry('ui.count', 'number', { value: 3, hasValue: true }),
    go.entry('ui.mode', 'enum', { options: ['a', 'b', 'c'], value: 'a', hasValue: true, set: true, layer: 'a' }),
    go.entry('ui.name', 'string', { value: 'x', hasValue: true }),
    go.entry('ui.items', 'array', { value: ['p'], hasValue: true }),
    go.entry('ui.map', 'record', { value: {}, hasValue: true }),
    go.entry('secret.key', 'string', { redacted: true, set: true }),
    go.entry('loose', 'boolean', { description: 'No prefix.', value: true, hasValue: true }),
  ]
})
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

async function settle() {
  for (let i = 0; i < 4; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}
async function show(props: { tabId?: string; profile?: string; onConfigWritten?: () => void } = {}) {
  app = mount(Omp, { target: document.body, props: { info: {}, profile: 'work', tabId: 'tab-1', ...props } })
  await settle()
  // The groups start folded; a search opens them.
  const search = document.querySelector<HTMLInputElement>('.search')!
  search.value = '.'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel)!
const field = (id: string) => document.getElementById(`omp-${id}`) as HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement
const problem = () => [...document.querySelectorAll('[role="alert"]')].map((p) => p.textContent)
async function type(el: HTMLInputElement | HTMLTextAreaElement, text: string, change = true) {
  el.value = text
  el.dispatchEvent(new Event('input', { bubbles: true }))
  if (change) el.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
}

test('the list is the one omp gave: grouped by prefix, each key with the control of its type and omp\'s own description', async () => {
  await show()
  expect(go.svc.OmpConfig).toHaveBeenCalledWith('tab-1', 'work', 'user')
  expect([...document.querySelectorAll('.group > summary')].map((s) => s.textContent?.trim())).toEqual(['omp.groupGeneral1', 'ui6', 'secret1'])
  expect(field('ui.flag').type).toBe('checkbox')
  expect(field('ui.flag').checked).toBe(false)
  expect(field('ui.count').type).toBe('number')
  expect(field('ui.mode').tagName).toBe('SELECT')
  expect([...field('ui.mode').options].map((o) => o.value)).toEqual(['a', 'b', 'c'])
  expect(field('ui.name').type).toBe('text')
  // A list or an object is a line of summary and an Edit button, no box until asked for.
  expect(field('ui.items').tagName).toBe('SPAN')
  expect(field('ui.items').textContent).toBe('omp.sum.items')
  expect(field('ui.map').textContent).toBe('omp.sum.empty')
  expect(document.querySelector('textarea')).toBeNull()
  expect(field('ui.flag').closest('.row')!.textContent).toContain('A switch.')
  // Inside its group a key shows its name without the prefix, the whole id as the title.
  expect(q('label[for="omp-ui.flag"]').textContent).toBe('flag')
  expect(q('label[for="omp-ui.flag"]').getAttribute('title')).toBe('ui.flag')
  expect(q('label[for="omp-loose"]').textContent).toBe('loose')
  // A credential is never shown: set or not, and a button to change it.
  expect(field('secret.key').textContent).toBe('omp.credentialSet')
  expect(document.querySelector('input[type="password"]')).toBeNull()
})

test('every control sits in the same column, the name and the description in the row', async () => {
  await show()
  for (const id of ['ui.flag', 'ui.count', 'ui.mode', 'ui.name', 'ui.items']) {
    expect(field(id).closest('.ctl')!.parentElement!.classList.contains('row'), id).toBe(true)
  }
  expect(field('ui.flag').closest('.row')!.querySelector('.desc')!.textContent).toBe('A switch.')
})

test('the search finds by id or description and opens the groups it finds in', async () => {
  await show()
  const search = q<HTMLInputElement>('.search')
  await type(search, 'no prefix', false)
  expect([...document.querySelectorAll('.row .name')].map((l) => l.textContent)).toEqual(['loose'])
  await type(search, 'zzz', false)
  expect(document.querySelectorAll('.row')).toHaveLength(0)
  expect(document.body.textContent).toContain('omp.empty')
})

test('a switch writes true or false the way omp parses it, then the list is read again', async () => {
  await show()
  const flag = field('ui.flag')
  flag.checked = true
  flag.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.svc.SetOmpConfig).toHaveBeenCalledWith('work', 'ui.flag', 'true')
  expect(go.svc.OmpConfig).toHaveBeenCalledTimes(2)
})

test('a number, a text and a choice write as typed; a number that is not one does not write', async () => {
  await show()
  await type(field('ui.count'), '7.5')
  expect(go.svc.SetOmpConfig).toHaveBeenLastCalledWith('work', 'ui.count', '7.5')
  await type(field('ui.name'), 'two words')
  expect(go.svc.SetOmpConfig).toHaveBeenLastCalledWith('work', 'ui.name', 'two words')
  field('ui.mode').value = 'c'
  field('ui.mode').dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(go.svc.SetOmpConfig).toHaveBeenLastCalledWith('work', 'ui.mode', 'c')

  go.svc.SetOmpConfig.mockClear()
  await type(field('ui.count'), '')
  expect(go.svc.SetOmpConfig).not.toHaveBeenCalled()
  expect(problem()).toEqual(['omp.notNumber'])
})

const button = (label: string, root: ParentNode = document) => [...root.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement
const box = () => q<HTMLTextAreaElement>('textarea')

test('a JSON box is written once it is valid and of its type, in one line; an invalid one is not written and says why', async () => {
  await show()
  button('omp.edit', field('ui.items').closest('.row')!).click()
  await settle()
  expect(box().value).toBe('[\n  "p"\n]')
  await type(box(), '["a", "b"', false)
  button('omp.save').click()
  await settle()
  expect(go.svc.SetOmpConfig).not.toHaveBeenCalled()
  expect(problem()).toEqual(['omp.json.invalid'])

  await type(box(), '{"a": 1}', false)
  button('omp.save').click()
  await settle()
  expect(go.svc.SetOmpConfig).not.toHaveBeenCalled()
  expect(problem()).toEqual(['omp.json.notArray'])

  await type(box(), '[\n "a",\n "b"\n]', false)
  button('omp.save').click()
  await settle()
  expect(go.svc.SetOmpConfig).toHaveBeenCalledWith('work', 'ui.items', '["a","b"]')
  expect(problem()).toEqual([])
  // Written, the box closes.
  expect(document.querySelector('textarea')).toBeNull()
})

test('Cancel closes a box without writing, and the next Edit starts again from the value', async () => {
  await show()
  const row = field('ui.items').closest('.row')!
  button('omp.edit', row).click()
  await settle()
  await type(box(), '[1]', false)
  button('omp.cancel').click()
  await settle()
  expect(document.querySelector('textarea')).toBeNull()
  expect(go.svc.SetOmpConfig).not.toHaveBeenCalled()
  button('omp.edit', row).click()
  await settle()
  expect(box().value).toBe('[\n  "p"\n]')
})

test('a credential is changed in a password field that is written as typed; Cancel leaves it', async () => {
  await show()
  const row = field('secret.key').closest('.row')!
  button('omp.change', row).click()
  await settle()
  const pw = q<HTMLInputElement>('input[type="password"]')
  expect(pw.value).toBe('')
  await type(pw, 's3cret', false)
  button('omp.cancel').click()
  await settle()
  expect(document.querySelector('input[type="password"]')).toBeNull()
  expect(go.svc.SetOmpConfig).not.toHaveBeenCalled()
  button('omp.change', row).click()
  await settle()
  await type(q<HTMLInputElement>('input[type="password"]'), 'new key', false)
  button('omp.save').click()
  await settle()
  expect(go.svc.SetOmpConfig).toHaveBeenCalledWith('work', 'secret.key', 'new key')
  expect(document.querySelector('input[type="password"]')).toBeNull()
})

test('when omp refuses, its words show at the key, and a switch goes back to where the key is', async () => {
  await show()
  go.state.refuse = 'Invalid value: z. Valid values: a, b, c'
  field('ui.mode').value = 'b'
  field('ui.mode').dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(problem()).toEqual(['Invalid value: z. Valid values: a, b, c'])

  const flag = field('ui.flag')
  flag.checked = true
  flag.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
  expect(flag.checked).toBe(false)
})

test('a key the layer sets can go back to the default; one it does not set has no such button', async () => {
  await show()
  const row = (id: string) => field(id).closest('.row')!
  const reset = (id: string) => [...row(id).querySelectorAll('button')].find((b) => b.textContent === 'omp.reset')
  expect(reset('ui.flag')).toBeUndefined()
  reset('ui.mode')!.click()
  await settle()
  expect(go.svc.ResetOmpConfig).toHaveBeenCalledWith('work', 'ui.mode')
  expect(go.svc.OmpConfig).toHaveBeenCalledTimes(2)
})

test('a write and a reset tell the tabs, whose omp follows the config; a write omp refuses does not', async () => {
  const written = vi.fn()
  await show({ onConfigWritten: written })
  const choose = async (value: string) => {
    field('ui.mode').value = value
    field('ui.mode').dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
  }
  go.state.refuse = 'Invalid value'
  await choose('b')
  expect(written).not.toHaveBeenCalled()
  go.state.refuse = ''
  await choose('c')
  expect(written).toHaveBeenCalledTimes(1)
  ;[...field('ui.mode').closest('.row')!.querySelectorAll('button')].find((b) => b.textContent === 'omp.reset')!.click()
  await settle()
  expect(written).toHaveBeenCalledTimes(2)
})

test('the project scope is read from the tab\'s folder and cannot be edited; without a tab it cannot be chosen', async () => {
  await show()
  const seg = (scope: string) => [...document.querySelectorAll<HTMLButtonElement>('.seg')].find((b) => b.textContent === `omp.scope.${scope}`)!
  seg('project').click()
  await settle()
  expect(go.svc.OmpConfig).toHaveBeenLastCalledWith('tab-1', 'work', 'project')
  expect(document.body.textContent).toContain('omp.projectNote')
  expect(field('ui.flag').disabled).toBe(true)
  expect(field('ui.name').disabled).toBe(true)
  expect([...document.querySelectorAll('button')].some((b) => b.textContent === 'omp.reset')).toBe(false)

  unmount(app!)
  document.body.innerHTML = ''
  await show({ tabId: '' })
  expect(seg('project').disabled).toBe(true)
})

test('a list that cannot be read says why, in omp\'s words', async () => {
  go.svc.OmpConfig.mockRejectedValueOnce(new Error('omp config list: boom'))
  app = mount(Omp, { target: document.body, props: { info: {}, profile: '', tabId: '' } })
  await settle()
  expect(q('[role="alert"]').textContent).toBe('omp config list: boom')
})

test('the model roles stay editable here, with a way to their own screen', async () => {
  go.state.list = [go.entry('modelRoles', 'record', { value: { default: 'a/b' }, hasValue: true }), go.entry('task.agentModelOverrides', 'record', { value: {}, hasValue: true }), go.entry('other', 'record', { value: {}, hasValue: true })]
  const onSection = vi.fn()
  app = mount(Omp, { target: document.body, props: { info: {}, profile: '', tabId: '', onSection } })
  await settle()
  const row = (id: string) => field(id).closest('.row')!
  expect([...row('modelRoles').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['omp.edit', 'omp.editInModels'])
  expect(row('task.agentModelOverrides').textContent).toContain('omp.editInModels')
  expect(row('other').textContent).not.toContain('omp.editInModels')
  row('modelRoles').querySelector<HTMLButtonElement>('.to-models')!.click()
  expect(onSection).toHaveBeenCalledWith('models')
})

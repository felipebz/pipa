// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: { Plugins: vi.fn(async () => ''), ReloadTab: vi.fn(async () => {}) },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import { call, svc } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'
import PluginsDialog from './PluginsDialog.svelte'

let app: Record<string, unknown> | null = null
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  vi.clearAllMocks()
})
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

type Item = { id: string; scope: string; shadowedBy?: string; entries: { version?: string; enabled?: boolean }[] }
const KIT_USER: Item = { id: 'kit@market', scope: 'user', entries: [{ version: '1.0.0' }] }
const KIT_PROJECT: Item = { id: 'kit@market', scope: 'project', entries: [{ version: '1.1.0' }] }
const has = (marketplace: Item[], npm: unknown[] = []) => vi.mocked(svc.Plugins).mockResolvedValue(JSON.stringify({ npm, marketplace }))
const MARKETS = 'Marketplaces:\n  market  owner/repo\n  other  /home/me/mk'
const CATALOG = 'Available plugins:\n  - kit@1.0.0\n      A kit of commands\n  - lint\n  - --force@1.0.0'

const COMMANDS = ['marketplace', 'plugins'].map((name) => ({ name, subcommands: [] }))
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)

/** omp answers the oldest command waiting */
async function answer(tab: TabState, text: string) {
  await settle()
  tab.handle({ type: 'command_output', text })
  await settle()
}
async function open(markets = MARKETS) {
  const tab = new TabState('tab-1', '/home/me/proj', {})
  tab.handle({ type: 'available_commands_update', commands: COMMANDS })
  tab.plugins.show()
  app = mount(PluginsDialog, { target: document.body, props: { tab, home: '/home/me' } })
  await answer(tab, markets)
  vi.mocked(call).mockClear()
  return tab
}
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel)
const rows = () => [...document.querySelectorAll('.row')]
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!
async function click(el: HTMLElement) {
  el.click()
  await settle()
}
async function type(sel: string, value: string) {
  const input = q<HTMLInputElement>(sel)!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

test('offered only where omp has both commands', () => {
  const tab = new TabState('tab-1', '/w', {})
  tab.handle({ type: 'available_commands_update', commands: [COMMANDS[0]] })
  expect(tab.plugins.available()).toBe(false)
  tab.handle({ type: 'available_commands_update', commands: COMMANDS })
  expect(tab.plugins.available()).toBe(true)
})

test('the same plugin in both scopes: two rows, and each acts in its own', async () => {
  has([{ ...KIT_USER, shadowedBy: 'project' }, KIT_PROJECT])
  const tab = await open()
  expect(rows().map((r) => [...r.querySelectorAll('.tag')].map((x) => x.textContent))).toEqual([
    ['1.1.0', 'plugins.scope.project'],
    ['1.0.0', 'plugins.scope.user'],
  ])
  expect(rows()[1].textContent).toContain('plugins.shadowed')

  has([KIT_USER, { ...KIT_PROJECT, entries: [{ version: '1.1.0', enabled: false }] }])
  await click(rows()[0].querySelector<HTMLInputElement>('.sw')!)
  await answer(tab, 'Disabled kit@market')
  expect(rows().map((r) => r.querySelector<HTMLInputElement>('.sw')!.checked)).toEqual([false, true])

  await click(button('plugins.upgrade', rows()[1]))
  await answer(tab, 'Upgraded kit@market to 1.2.0')
  expect(rows()[1].querySelector('.out')!.textContent).toBe('Upgraded kit@market to 1.2.0')

  // Removing waits for a yes, which says which of the two goes.
  await click(button('plugins.remove', rows()[1]))
  expect(sent()).toHaveLength(2)
  expect(rows()[1].querySelector('.ask')!.textContent).toBe('plugins.removeAsk(kit (plugins.scope.user))')
  has([KIT_PROJECT])
  await click(button('plugins.remove', rows()[1]))
  await answer(tab, 'Uninstalled kit@market')
  expect(rows()).toHaveLength(1)
  expect(sent()).toEqual(['/plugins disable --scope project kit@market', '/marketplace upgrade --scope user kit@market', '/marketplace uninstall --scope user kit@market'])
})

test("a refusal shows omp's words, leaves the switch where it was, and is not a change to apply", async () => {
  has([KIT_USER])
  const tab = await open()
  await click(q<HTMLInputElement>('.sw')!)
  await answer(tab, 'Plugin error: Plugin kit@market not found in runtime config')
  expect(q('.row .out.err')!.textContent).toBe('Plugin error: Plugin kit@market not found in runtime config')
  expect(q<HTMLInputElement>('.sw')!.checked).toBe(true)
  expect(q('.apply')).toBeNull()
})

test('one from npm is only turned on and off', async () => {
  has([], [{ name: '@me/tool', version: '2.0.0', enabled: true, manifest: { description: 'A tool' } }])
  await open()
  expect(rows()[0].querySelectorAll('button')).toHaveLength(0)
  expect(rows()[0].textContent).toContain('A tool')
  await click(q<HTMLInputElement>('.sw')!)
  expect(sent()).toEqual(['/plugins disable @me/tool'])
})

test('installing: the warning with where it comes from, first; then in the scope chosen', async () => {
  has([KIT_USER])
  const tab = await open()
  await click(button('plugins.view.catalog'))
  await answer(tab, CATALOG)
  expect(sent()).toEqual(['/marketplace discover market'])
  // A name omp would take for an option cannot be installed.
  expect(button('plugins.install', rows()[2])).toBeUndefined()

  await click(button('plugins.install', rows()[0]))
  expect(sent()).toHaveLength(1)
  expect(q('.warning')!.textContent).toBe('plugins.warning(market,owner/repo)')
  // The user has it: the project is what is left.
  const radio = (value: string) => q<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!
  expect([radio('user').disabled, radio('project').checked]).toEqual([true, true])
  has([KIT_USER, KIT_PROJECT])
  await click(button('plugins.install', q('.edit')!))
  await answer(tab, 'Installed kit from market')
  expect(q('.edit')).toBeNull()
  expect([...rows()[0].querySelectorAll('.tag')].map((x) => x.textContent)).toEqual(['1.0.0', 'plugins.installedIn(plugins.scope.project)', 'plugins.installedIn(plugins.scope.user)'])
  expect(button('plugins.install', rows()[0])).toBeUndefined()

  await click(button('plugins.install', rows()[1]))
  expect(radio('user').checked).toBe(true)
  await click(button('plugins.install', q('.edit')!))
  await answer(tab, 'Marketplace error: Plugin source directory does not exist: "/x"')
  expect(rows()[1].querySelector('.out.err')!.textContent).toContain('does not exist: "/x"')
  expect(q('.warning')).not.toBeNull()
  expect(sent()).toEqual(['/marketplace discover market', '/marketplace install --scope project kit@market', '/marketplace install --scope user lint@market'])
})

test('the catalog is of one marketplace at a time, and is searched by name and description', async () => {
  has([])
  const tab = await open()
  await click(button('plugins.view.catalog'))
  await answer(tab, CATALOG)
  await type('input[type="search"]', 'COMMANDS')
  expect(rows().map((r) => r.querySelector('.nm')!.textContent)).toEqual(['kit'])
  await type('input[type="search"]', 'zzz')
  expect(document.body.textContent).toContain('plugins.noMatch')
  const select = q<HTMLSelectElement>('select')!
  select.value = 'other'
  select.dispatchEvent(new Event('change', { bubbles: true }))
  await answer(tab, 'No plugins available in configured marketplaces')
  expect(document.body.textContent).toContain('plugins.catalogEmpty')
  expect(sent()).toEqual(['/marketplace discover market', '/marketplace discover other'])
})

test('no marketplace: what it is and the field to add one; its plugins come after, and nothing is installed', async () => {
  has([])
  const tab = await open('No marketplaces configured.')
  expect(document.body.textContent).toContain('plugins.empty')
  await click(button('plugins.openCatalog'))
  expect(document.body.textContent).toContain('plugins.marketplaceHint')
  expect(sent()).toEqual([])
  await type('.add input', ' nada ')
  await click(button('plugins.add'))
  await answer(tab, "Marketplace error: Unrecognized source format. Did you mean './nada' (local)?")
  expect(q('.add .out.err')!.textContent).toContain('Unrecognized source format')
  await type('.add input', '/home/me/mk')
  await click(button('plugins.add'))
  await answer(tab, 'Added marketplace: other')
  await answer(tab, MARKETS)
  await answer(tab, CATALOG)
  expect(q<HTMLSelectElement>('select')!.value).toBe('other')
  expect(rows()).toHaveLength(3)
  expect(sent()).toEqual(['/marketplace add nada', '/marketplace add /home/me/mk', '/marketplace list', '/marketplace discover other'])
  // A marketplace alone changes nothing omp runs.
  expect(q('.apply')).toBeNull()
})

test('marketplaces: update, and remove after a yes', async () => {
  has([])
  const tab = await open()
  await click(button('plugins.view.marketplaces'))
  await click(button('plugins.update', rows()[0]))
  await answer(tab, 'Marketplace error: git fetch failed')
  expect(rows()[0].querySelector('.out.err')!.textContent).toBe('Marketplace error: git fetch failed')
  await click(button('plugins.remove', rows()[1]))
  expect(rows()[1].textContent).toContain('plugins.removeMarketplaceAsk(other)')
  await click(button('plugins.remove', rows()[1]))
  await answer(tab, 'Removed marketplace: other')
  await answer(tab, 'Marketplaces:\n  market  owner/repo')
  expect(rows()).toHaveLength(1)
  expect(sent()).toEqual(['/marketplace update market', '/marketplace remove other', '/marketplace list'])
})

test('an answer in a form not known shows as it came, not as an empty list', async () => {
  vi.mocked(svc.Plugins).mockResolvedValue('Plugins: kit 1.0.0')
  const tab = await open('1. market (owner/repo)')
  expect(q('.out.other')!.textContent).toBe('Plugins: kit 1.0.0')
  expect(document.body.textContent).not.toContain('plugins.empty')
  await click(button('plugins.view.catalog'))
  expect(q('.out.other')!.textContent).toBe('1. market (owner/repo)')
  expect(document.body.textContent).not.toContain('plugins.noMarketplaces')
  vi.mocked(svc.Plugins).mockRejectedValue(new Error('omp plugin: broken registry'))
  await click(button('↻'))
  await answer(tab, MARKETS)
  await answer(tab, 'kit, lint')
  expect(q('.out.other')!.textContent).toBe('kit, lint')
  await click(button('plugins.view.installed'))
  expect(q('.out.err')!.textContent).toBe('omp plugin: broken registry')
})

test('after a change omp can start again, over running jobs only with a yes; that also settles the MCP screen', async () => {
  has([KIT_USER])
  const tab = await open()
  await click(q<HTMLInputElement>('.sw')!)
  await answer(tab, 'Disabled kit@market')
  expect(q('.apply')!.textContent).toContain('plugins.applyNote')
  vi.spyOn(tab.jobs, 'running', 'get').mockReturnValue(1)
  await click(button('screen.applyNow'))
  expect(tab.reloadWanted).toBeNull()
  await click(button('jobs.endConfirm'))
  expect(tab.reloadWanted).toEqual({ kind: 'plugins', endJobs: true })
  expect(tab.plugins.open).toBe(false)
  tab.mcp.changed = true
  await tab.onRestarted({}, false)
  expect([tab.plugins.changed, tab.mcp.changed]).toEqual([false, false])
})

// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {}, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))

import { call } from '../lib/bridge'
import { TabState } from '../lib/tab.svelte'
import McpDialog from './McpDialog.svelte'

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
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const LIST = 'files | stdio | enabled | npx [user]\nweb | http | disabled | https://ex.com/mcp [project]\nweird line'

async function open(list = LIST) {
  const tab = new TabState('tab-1', '/home/me/proj', {})
  tab.handle({ type: 'available_commands_update', commands: [{ name: 'mcp', subcommands: [{ name: 'list' }] }] })
  tab.mcp.show()
  await settle()
  tab.handle({ type: 'command_output', text: list })
  app = mount(McpDialog, { target: document.body, props: { tab, home: '/home/me' } })
  await settle()
  return tab
}
/** omp answers the oldest command waiting */
async function answer(tab: TabState, text: string) {
  await settle()
  tab.handle({ type: 'command_output', text })
  await settle()
}
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel)
const buttons = (row: Element) => [...row.querySelectorAll('button')].map((b) => b.textContent?.trim())

test('lists the servers with the folder of the tab, an odd line as it came, and reauthorize only on http and sse', async () => {
  await open()
  expect(q('.folder')?.textContent).toBe('~/proj')
  const rows = [...document.querySelectorAll('.row')]
  expect(rows.map((r) => r.querySelector('.nm')?.textContent)).toEqual(['files', 'web'])
  expect(rows.map((r) => r.querySelector<HTMLInputElement>('input[role="switch"]')!.checked)).toEqual([true, false])
  expect(buttons(rows[0])).toEqual(['mcp.test', 'mcp.remove'])
  expect(buttons(rows[1])).toEqual(['mcp.test', 'mcp.reauth', 'mcp.remove'])
  expect(q('.out.other')?.textContent).toBe('weird line')
})

test('an empty list offers adding', async () => {
  await open('No MCP servers configured.')
  expect(q('.emptybox')?.textContent).toContain('mcp.empty')
  expect(q('.emptybox button')?.textContent).toBe('mcp.add')
})

test('the switch sends the command, and removing asks first', async () => {
  const tab = await open()
  q<HTMLInputElement>('.row input[role="switch"]')!.click()
  await answer(tab, 'Server "files" disabled (user config).')
  await answer(tab, LIST)
  expect(sent()).toEqual(['/mcp list', '/mcp disable files', '/mcp list'])

  const row = document.querySelectorAll('.row')[1]
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.remove')!.click()
  await settle()
  expect(sent()).toHaveLength(3)
  expect(row.querySelector('.ask')?.textContent).toBe('mcp.removeAsk(web)')
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.remove')!.click()
  await settle()
  expect(sent().at(-1)).toBe('/mcp remove web --scope project')
})

test("a test shows omp's output under the server", async () => {
  const tab = await open()
  document.querySelectorAll('.row')[0].querySelector('button')!.click()
  await answer(tab, 'Connection to "files" failed: spawn npx ENOENT')
  expect(q('.row .out.err')?.textContent).toBe('Connection to "files" failed: spawn npx ENOENT')
})

test('the add form builds the command with quotes, offers the folder for the project scope, and keeps omp\'s refusal on screen', async () => {
  const tab = await open()
  q<HTMLButtonElement>('.head .btn')!.click()
  await settle()
  const name = q<HTMLInputElement>('.form input.in')!
  name.value = 'docs'
  name.dispatchEvent(new Event('input', { bubbles: true }))
  const cmd = document.querySelectorAll<HTMLInputElement>('.form input.in')[1]
  cmd.value = 'npx -y "my docs"'
  cmd.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect(document.body.textContent).toContain('mcp.form.scopeProject(~/proj)')
  q<HTMLButtonElement>('.actions .primary')!.click()
  await answer(tab, 'Failed to add server: "docs" already exists')
  expect(sent().at(-1)).toBe('/mcp add docs --scope user -- npx -y "my docs"')
  expect(q('.form .out.err')?.textContent).toBe('Failed to add server: "docs" already exists')
  expect(sent().filter((m) => m.startsWith('/mcp test'))).toEqual([])
})

test('closing and opening again shows it clean: no answers, no open form, the list read again', async () => {
  const tab = await open()
  document.querySelectorAll('.row')[0].querySelector('button')!.click()
  await answer(tab, 'Connection to "files" failed: boom')
  await answer(tab, LIST)
  expect(q('.row .out.err')).not.toBeNull()
  q<HTMLButtonElement>('.head .btn')!.click()
  await settle()
  const name = q<HTMLInputElement>('.form input.in')!
  name.value = 'half'
  name.dispatchEvent(new Event('input', { bubbles: true }))
  const cmd = document.querySelectorAll<HTMLInputElement>('.form input.in')[1]
  cmd.value = 'x'
  cmd.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  q<HTMLButtonElement>('.actions .primary')!.click()
  await answer(tab, 'Failed to add server: nope')
  expect(q('.form .out.err')).not.toBeNull()

  // App unmounts the dialog when the tab's screen closes, and mounts it when it opens.
  tab.mcp.hide()
  unmount(app!)
  app = null
  vi.mocked(call).mockClear()
  tab.mcp.show()
  app = mount(McpDialog, { target: document.body, props: { tab, home: '/home/me' } })
  await settle()
  expect(document.querySelector('.row')).toBeNull()
  expect(q('[role="status"]')?.textContent).toBe('mcp.loading')
  expect(sent()).toEqual(['/mcp list'])
  await answer(tab, 'files | stdio | enabled | npx [user]')
  expect(q('.out')).toBeNull()
  expect(q('.form')).toBeNull()
  expect([...document.querySelectorAll('.row .nm')].map((n) => n.textContent)).toEqual(['files'])
})

test('after a change the screen says it applies when omp starts again, and offers to do it', async () => {
  const tab = await open()
  expect(q('.apply')).toBeNull()
  q<HTMLInputElement>('.row input[role="switch"]')!.click()
  await answer(tab, 'Server "files" disabled (user config).')
  await answer(tab, LIST)
  expect(q('.apply')?.textContent).toContain('mcp.applyNote')
  q<HTMLButtonElement>('.apply button')!.click()
  await settle()
  expect(tab.reloadWanted).toEqual({ kind: 'mcp' })
  expect(tab.mcp.open).toBe(false)
})

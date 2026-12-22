// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

vi.mock('../lib/bridge', () => ({ call: vi.fn(async () => ({})), svc: {
      McpPairs: vi.fn(async () => []),
      SetMcpPairs: vi.fn(async () => {}),
      McpOAuth: vi.fn(async () => ({ clientId: '', clientSecret: '', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' })),
      SetMcpOAuth: vi.fn(async () => {}),
    }, errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)) }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join(',')})` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import { call, svc } from '../lib/bridge'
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
  expect(buttons(rows[0])).toEqual(['mcp.test', 'mcp.edit', 'mcp.remove'])
  expect(buttons(rows[1])).toEqual(['mcp.test', 'mcp.reauth', 'mcp.edit', 'mcp.remove'])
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

test('with background jobs running it says that they end before omp starts again; saying no leaves everything as it was', async () => {
  const tab = await open()
  q<HTMLInputElement>('.row input[role="switch"]')!.click()
  await answer(tab, 'Server "files" disabled (user config).')
  await answer(tab, LIST)
  void tab.jobs.load()
  await answer(tab, 'Background Jobs\nRunning: 2\n\n```text\n[a] bash (running) — 1s\n[b] bash (running) — 1s\n```')
  const ask = () => document.querySelector('[role="alertdialog"]')
  q<HTMLButtonElement>('.apply button')!.click()
  await settle()
  expect(ask()?.textContent).toContain('mcp.endJobs 2')
  expect(tab.reloadWanted).toBeNull()
  ask()!.querySelector<HTMLButtonElement>('[data-autofocus]')!.click()
  await settle()
  expect(ask()).toBeNull()
  expect(tab.reloadWanted).toBeNull()
  expect(tab.mcp.open).toBe(true)
  q<HTMLButtonElement>('.apply button')!.click()
  await settle()
  ask()!.querySelector<HTMLButtonElement>('.danger')!.click()
  await settle()
  expect(tab.reloadWanted).toEqual({ kind: 'mcp', endJobs: true })
  expect(tab.mcp.open).toBe(false)
  tab.jobs.stop()
})

const rowInputs = (root: ParentNode = document) => [...root.querySelectorAll<HTMLInputElement>('.pair')].map((p) => [...p.querySelectorAll('input')] as HTMLInputElement[])
const typeInto = (el: HTMLInputElement, v: string) => {
  el.value = v
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

test('the add form has the pairs of its transport; a value shows as typed when it names a variable or is a !command, and masked otherwise until shown', async () => {
  const tab = await open()
  q<HTMLButtonElement>('.head .btn')!.click()
  await settle()
  expect(q('.pairs legend')?.textContent).toBe('mcp.env')
  q<HTMLButtonElement>('.pairs .foot .btn')!.click()
  await settle()
  const [key, value] = rowInputs()[0]
  typeInto(key, 'API_KEY')
  typeInto(value, 'MY_KEY_VAR')
  await settle()
  expect(value.type).toBe('text')
  typeInto(value, '!pass show grafana')
  await settle()
  expect(value.type).toBe('text')
  typeInto(value, 'sk-live-123')
  await settle()
  expect(value.type).toBe('password')
  const show = q<HTMLButtonElement>('.pair .btn')!
  expect(show.textContent).toBe('mcp.pairShow')
  show.click()
  await settle()
  expect(value.type).toBe('text')
  expect(show.textContent).toBe('mcp.pairHide')

  // Headers for http.
  document.querySelectorAll<HTMLInputElement>('input[name=mcp-transport]')[1].click()
  await settle()
  expect(q('.pairs legend')?.textContent).toBe('mcp.headers')
  expect(rowInputs()).toEqual([])
  document.querySelectorAll<HTMLInputElement>('input[name=mcp-transport]')[0].click()
  await settle()

  const name = q<HTMLInputElement>('.form input.in')!
  typeInto(name, 'docs')
  typeInto(document.querySelectorAll<HTMLInputElement>('.form input.in')[1], 'npx x')
  await settle()
  q<HTMLButtonElement>('.actions .primary')!.click()
  await answer(tab, 'Added MCP server "docs" (user).')
  await answer(tab, LIST)
  expect(svc.SetMcpPairs).toHaveBeenCalledWith('tab-1', 'user', 'docs', 'env', [{ key: 'API_KEY', value: 'sk-live-123' }], true)
})

test('edit opens the pairs the file has for that server; saving replaces them and offers to restart omp', async () => {
  vi.mocked(svc.McpPairs).mockResolvedValueOnce([
    { key: 'TOKEN', value: 'MY_TOKEN_VAR' },
    { key: 'SECRET', value: 'literal-secret' },
  ] as never)
  const tab = await open()
  const row = document.querySelectorAll('.row')[1]
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  expect(svc.McpPairs).toHaveBeenCalledWith('tab-1', 'project', 'web', 'headers')
  expect(row.querySelector('.pairs legend')?.textContent).toBe('mcp.headers')
  const [[k1, v1], [k2, v2]] = rowInputs(row)
  expect([k1.value, v1.value, v1.type]).toEqual(['TOKEN', 'MY_TOKEN_VAR', 'text'])
  expect([k2.value, v2.value, v2.type]).toEqual(['SECRET', 'literal-secret', 'password'])
  typeInto(v1, 'OTHER_VAR')
  await settle()
  ;[...row.querySelectorAll<HTMLButtonElement>('.edit .btn')].find((b) => b.textContent === 'mcp.save')!.click()
  await settle()
  expect(svc.SetMcpPairs).toHaveBeenCalledWith(
    'tab-1',
    'project',
    'web',
    'headers',
    [
      { key: 'TOKEN', value: 'OTHER_VAR' },
      { key: 'SECRET', value: 'literal-secret' },
    ],
    false,
  )
  expect(row.querySelector('.edit')).toBeNull()
  expect(q('.apply')).not.toBeNull()
  expect(tab.mcp.changed).toBe(true)
})

test("an edit the file refuses shows the file's words and stays open; a file that cannot be read shows only that", async () => {
  const tab = await open()
  void tab
  vi.mocked(svc.SetMcpPairs).mockRejectedValueOnce(new Error('server "files" is not in /p/mcp.json'))
  const row = document.querySelectorAll('.row')[0]
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  expect(row.querySelector('.pairs legend')?.textContent).toBe('mcp.env')
  ;[...row.querySelectorAll<HTMLButtonElement>('.edit .btn')].find((b) => b.textContent === 'mcp.save')!.click()
  await settle()
  expect(row.querySelector('.edit .msg.err')?.textContent).toBe('server "files" is not in /p/mcp.json')
  expect(q('.apply')).toBeNull()

  vi.mocked(svc.McpPairs).mockRejectedValueOnce(new Error('/p/mcp.json does not exist'))
  ;[...row.querySelectorAll<HTMLButtonElement>('.edit .btn')].find((b) => b.textContent === 'mcp.cancel')!.click()
  await settle()
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  expect(row.querySelector('.edit .msg.err')?.textContent).toBe('/p/mcp.json does not exist')
  expect(row.querySelector('.pairs')).toBeNull()
})

test('lines of other sources are shown as they are, with the note that they are edited where they live', async () => {
  await open()
  expect(q('.out.other')?.textContent).toBe('weird line')
  expect(document.body.textContent).toContain('mcp.otherNote')
  expect(document.querySelectorAll('.row')).toHaveLength(2)
})

const field = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLLabelElement>('.oauth .f')].find((f) => f.textContent?.includes(label))!.querySelector('input')!

test('the add form has the oauth client for http and sse only, folded; the secret is masked until shown and says what omp reads', async () => {
  const tab = await open()
  q<HTMLButtonElement>('.head .btn')!.click()
  await settle()
  expect(q('details.sect')).toBeNull()
  document.querySelectorAll<HTMLInputElement>('input[name=mcp-transport]')[1].click()
  await settle()
  const sect = q<HTMLDetailsElement>('details.sect')!
  expect(sect.open).toBe(false)
  expect(sect.querySelector('summary')?.textContent).toBe('mcp.oauth')
  sect.open = true
  await settle()
  const secret = field(sect, 'mcp.oauthClientSecret')
  typeInto(field(sect, 'mcp.oauthClientId'), 'fake-client-id')
  typeInto(secret, 'MY_SECRET_VAR')
  await settle()
  // A secret is a literal even when it looks like a variable's name.
  expect(secret.type).toBe('password')
  expect(sect.textContent).toContain('mcp.oauthSecretNote')
  sect.querySelector<HTMLButtonElement>('.row .btn')!.click()
  await settle()
  expect(secret.type).toBe('text')
  typeInto(field(sect, 'mcp.oauthCallbackPort'), '8765')
  typeInto(field(sect, 'mcp.oauthRedirectUri'), 'http://localhost:8765/callback')
  typeInto(document.querySelectorAll<HTMLInputElement>('.form > label.field input.in')[0], 'web')
  typeInto(document.querySelectorAll<HTMLInputElement>('.form > label.field input.in')[1], 'example.com/mcp')
  await settle()
  q<HTMLButtonElement>('.actions .primary')!.click()
  await answer(tab, 'Added MCP server "web" (user).')
  await answer(tab, LIST)
  expect(svc.SetMcpOAuth).toHaveBeenCalledWith('tab-1', 'user', 'web', expect.objectContaining({ clientId: 'fake-client-id', clientSecret: 'MY_SECRET_VAR', callbackPort: 8765, redirectUri: 'http://localhost:8765/callback' }))
})

test('an oauth client omp would refuse keeps the add form from being sent', async () => {
  await open()
  q<HTMLButtonElement>('.head .btn')!.click()
  await settle()
  document.querySelectorAll<HTMLInputElement>('input[name=mcp-transport]')[2].click()
  await settle()
  const sect = q<HTMLDetailsElement>('details.sect')!
  sect.open = true
  typeInto(document.querySelectorAll<HTMLInputElement>('.form > label.field input.in')[0], 'web')
  typeInto(document.querySelectorAll<HTMLInputElement>('.form > label.field input.in')[1], 'example.com/sse')
  typeInto(field(sect, 'mcp.oauthClientId'), 'fake-client-id')
  typeInto(field(sect, 'mcp.oauthRedirectUri'), 'https://localhost/callback')
  await settle()
  expect(q<HTMLButtonElement>('.actions .primary')!.disabled).toBe(true)
  expect(q('.form .msg.err')?.textContent).toBe('mcp.error.oauthHttpsPort')
  typeInto(field(sect, 'mcp.oauthCallbackPort'), '8765')
  await settle()
  expect(q<HTMLButtonElement>('.actions .primary')!.disabled).toBe(false)
})

test('edit shows the oauth client the file has, open; saving it tells a server that was signed in to sign in again', async () => {
  vi.mocked(svc.McpOAuth).mockResolvedValueOnce({ clientId: 'fake-client-id', clientSecret: 'fake-secret', scope: 'read', redirectUri: '', callbackPort: 8765, callbackPath: '', prompt: '' } as never)
  const tab = await open()
  const row = document.querySelectorAll('.row')[1]
  ;[...row.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  expect(svc.McpOAuth).toHaveBeenCalledWith('tab-1', 'project', 'web')
  const sect = row.querySelector<HTMLDetailsElement>('details.sect')!
  expect(sect.open).toBe(true)
  expect(field(sect, 'mcp.oauthClientId').value).toBe('fake-client-id')
  expect(field(sect, 'mcp.oauthClientSecret').type).toBe('password')
  expect(field(sect, 'mcp.oauthCallbackPort').value).toBe('8765')
  expect(row.querySelector('.note')).toBeNull()
  typeInto(field(sect, 'mcp.oauthClientId'), 'another-fake-id')
  await settle()
  ;[...row.querySelectorAll<HTMLButtonElement>('.edit .btn')].find((b) => b.textContent === 'mcp.save')!.click()
  await settle()
  expect(svc.SetMcpOAuth).toHaveBeenCalledWith('tab-1', 'project', 'web', expect.objectContaining({ clientId: 'another-fake-id', clientSecret: 'fake-secret', callbackPort: 8765 }))
  expect(row.querySelector('.note')?.textContent).toBe('mcp.oauthChanged')
  expect(tab.mcp.changed).toBe(true)
})

test('saving without changing the client does not say to sign in again; a stdio server has no oauth block', async () => {
  vi.mocked(svc.McpOAuth).mockResolvedValueOnce({ clientId: 'fake-client-id', clientSecret: '', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' } as never)
  await open()
  const web = document.querySelectorAll('.row')[1]
  ;[...web.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  ;[...web.querySelectorAll<HTMLButtonElement>('.edit .btn')].find((b) => b.textContent === 'mcp.save')!.click()
  await settle()
  expect(web.querySelector('.note')).toBeNull()
  const files = document.querySelectorAll('.row')[0]
  ;[...files.querySelectorAll('button')].find((b) => b.textContent === 'mcp.edit')!.click()
  await settle()
  expect(files.querySelector('.oauth')).toBeNull()
})

test('a test that fails for lack of a sign-in says to reauthorize; any other failure does not', async () => {
  const tab = await open()
  const row = document.querySelectorAll('.row')[1]
  row.querySelector('button')!.click()
  await answer(tab, 'Connection to "web" failed: HTTP 401: {"error": "unauthorized"}')
  expect(row.querySelector('.note')?.textContent).toBe('mcp.needsLogin')
  await answer(tab, LIST)
  row.querySelector('button')!.click()
  await answer(tab, 'Connection to "web" failed: HTTP 500: boom')
  expect(row.querySelector('.note')).toBeNull()
})

const testButton = (row: Element) => [...row.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'mcp.test')!

test('a test in omp\'s format shows a status line and the tools folded; opened, they sit in columns under their prefix, with the whole name as the title', async () => {
  const tab = await open()
  const row = document.querySelector('.row')!
  testButton(row).click()
  await answer(tab, 'Server "files" connected (3 tools).\n  - analise__consultar_analise\n  - analise__listar\n  - ping')
  // Across the row, under the name and the buttons, not in the narrow column on the left.
  const result = row.querySelector(':scope > .result')!
  expect(result.querySelector('.status')?.textContent).toContain('mcp.connected')
  expect(result.querySelector('.status')?.textContent).toContain('mcp.toolCount')
  expect(result.querySelector('.grid')).toBeNull()
  expect(result.querySelector('pre')).toBeNull()
  ;[...result.querySelectorAll('button')].find((b) => b.textContent === 'mcp.showTools')!.click()
  await settle()
  expect([...result.querySelectorAll('.prefix')].map((p) => p.textContent)).toEqual(['analise'])
  expect([...result.querySelectorAll('.grid li')].map((l) => [l.textContent, l.getAttribute('title')])).toEqual([
    ['ping', 'ping'],
    ['consultar_analise', 'analise__consultar_analise'],
    ['listar', 'analise__listar'],
  ])
  // Up to 20 tools there is no filter.
  expect(result.querySelector('input')).toBeNull()
})

test('over 20 tools there is a filter; an answer that is not in the format stays text, a failure in red', async () => {
  const tab = await open()
  const row = document.querySelector('.row')!
  testButton(row).click()
  const names = Array.from({ length: 21 }, (_, i) => `tool_${i + 1}`)
  await answer(tab, `Server "files" connected (21 tools).\n${names.map((n) => `  - ${n}`).join('\n')}`)
  const result = row.querySelector(':scope > .result')!
  ;[...result.querySelectorAll('button')].find((b) => b.textContent === 'mcp.showTools')!.click()
  await settle()
  expect(result.querySelectorAll('.grid li')).toHaveLength(21)
  const filter = result.querySelector<HTMLInputElement>('input')!
  filter.value = 'tool_2'
  filter.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect([...result.querySelectorAll('.grid li')].map((l) => l.textContent)).toEqual(['tool_2', 'tool_20', 'tool_21'])

  // A test reads the list again afterwards; omp answers that one first.
  await answer(tab, LIST)
  testButton(row).click()
  await answer(tab, 'Server "files" connected (1 tools).\n  - a\nsomething new omp prints')
  expect(row.querySelector('.tools')).toBeNull()
  expect(row.querySelector(':scope > .result pre.out')?.textContent).toContain('something new omp prints')
  expect(row.querySelector('pre.out.err')).toBeNull()

  await answer(tab, LIST)
  testButton(row).click()
  await answer(tab, 'Connection to "files" failed: boom')
  expect(row.querySelector(':scope > .result pre.out.err')?.textContent).toBe('Connection to "files" failed: boom')
})

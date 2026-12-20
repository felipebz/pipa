import { beforeEach, expect, test, vi } from 'vitest'
import { call } from './bridge'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: {},
  errorText: String,
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, i18n: { locale: 'en' } }))

beforeEach(() => vi.clearAllMocks())

const MCP = { name: 'mcp', subcommands: [{ name: 'list' }, { name: 'add' }] }
const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
const flush = () => new Promise((r) => setTimeout(r, 0))
const LIST = 'files | stdio | enabled | npx [user]\nweb | http | disabled | https://ex.com/mcp [project]'

function tabWith(commands: unknown[] = [MCP]) {
  const tab = new TabState('tab-1', '/w', {})
  tab.handle({ type: 'available_commands_update', commands })
  return tab
}
/** omp answers the oldest command waiting */
const answer = async (tab: TabState, text: string) => {
  await flush()
  tab.handle({ type: 'command_output', text })
  await flush()
}

test('the screen opens only where omp offers /mcp, and reads /mcp list without putting it in the chat', async () => {
  expect(tabWith([]).mcp.available()).toBe(false)
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  expect(tab.mcp.open).toBe(true)
  expect(sent()).toEqual(['/mcp list'])
  expect(tab.mcp.list?.servers.map((s) => [s.name, s.enabled, s.scope])).toEqual([
    ['files', true, 'user'],
    ['web', false, 'project'],
  ])
  expect(tab.transcript.messages).toEqual([])
})

test('the switch sends enable or disable by what the list says, then reads the list again', async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  const [files, web] = tab.mcp.list!.servers
  void tab.mcp.toggle(files)
  await answer(tab, 'Server "files" disabled (user config).')
  await answer(tab, LIST.replace('files | stdio | enabled', 'files | stdio | disabled'))
  void tab.mcp.toggle(web)
  await answer(tab, 'Server "web" enabled (project config).')
  await answer(tab, LIST)
  expect(sent()).toEqual(['/mcp list', '/mcp disable files', '/mcp list', '/mcp enable web', '/mcp list'])
})

test('test, reauthorize and remove: the command, omp\'s answer by the row, a new reading', async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  const [files, web] = tab.mcp.list!.servers
  void tab.mcp.act('test', files)
  await answer(tab, 'Server "files" connected (1 tools).\n  - read')
  expect(tab.mcp.results.files).toEqual({ ok: true, text: 'Server "files" connected (1 tools).\n  - read' })
  await answer(tab, LIST)
  void tab.mcp.act('reauth', web)
  await answer(tab, 'Reauthorizing "web"… opening your browser (5 minute timeout).')
  await answer(tab, LIST)
  void tab.mcp.act('remove', web)
  await answer(tab, 'Removed server "web" from project config.')
  await answer(tab, 'files | stdio | enabled | npx [user]')
  expect(sent()).toEqual(['/mcp list', '/mcp test files', '/mcp list', '/mcp reauth web', '/mcp list', '/mcp remove web --scope project', '/mcp list'])
  expect(tab.mcp.results.web).toBeUndefined()
  expect(tab.mcp.list?.servers.map((s) => s.name)).toEqual(['files'])
})

test("a failure is omp's own words under the row; a server with a space in its name gets no command that reads one word", async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, 'Slack Corp | http | enabled | https://ex.com [user]')
  const [slack] = tab.mcp.list!.servers
  expect(await tab.mcp.act('test', slack)).toBeNull()
  expect(await tab.mcp.act('remove', slack)).toBeNull()
  expect(sent()).toEqual(['/mcp list'])
  const fake = { name: 'x', scope: 'user' as const }
  void tab.mcp.act('test', fake)
  await answer(tab, 'Connection to "x" failed: boom')
  expect(tab.mcp.results.x).toEqual({ ok: false, text: 'Connection to "x" failed: boom' })
})

test('add sends the quoted command, and tests the server once omp took it; a refusal is shown and nothing else runs', async () => {
  const tab = tabWith()
  const form = { name: 'files', transport: 'stdio' as const, command: 'npx -y "my server"', url: '', token: '', scope: 'user' as const }
  const added = tab.mcp.add(form)
  await answer(tab, 'Added MCP server "files" (user).')
  await answer(tab, 'files | stdio | enabled | npx [user]')
  await answer(tab, 'Server "files" connected (0 tools).')
  await answer(tab, 'files | stdio | enabled | npx [user]')
  expect(await added).toBe(true)
  expect(sent()).toEqual(['/mcp add files --scope user -- npx -y "my server"', '/mcp list', '/mcp test files', '/mcp list'])

  vi.mocked(call).mockClear()
  const refused = tab.mcp.add(form)
  await answer(tab, 'Failed to add server: "files" already exists')
  expect(await refused).toBe(false)
  expect(tab.mcp.added).toEqual({ ok: false, text: 'Failed to add server: "files" already exists' })
  expect(sent()).toEqual(['/mcp add files --scope user -- npx -y "my server"'])
})

test('a form omp would misread sends nothing', async () => {
  const tab = tabWith()
  expect(await tab.mcp.add({ name: 'a b', transport: 'stdio', command: 'x', url: '', token: '', scope: 'user' })).toBe(false)
  expect(sent()).toEqual([])
})

test('a change to the servers waits for omp to start again; neither /mcp reload nor anything else runs, and testing changes nothing', async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  const [files] = tab.mcp.list!.servers
  expect(tab.mcp.changed).toBe(false)
  void tab.mcp.act('test', files)
  await answer(tab, 'Server "files" connected (1 tools).')
  await answer(tab, LIST)
  expect(tab.mcp.changed).toBe(false)
  void tab.mcp.toggle(files)
  await answer(tab, 'Server "files" disabled (user config).')
  await answer(tab, LIST)
  expect(tab.mcp.changed).toBe(true)
  expect(sent()).not.toContain('/mcp reload')

  tab.mcp.applyNow()
  expect(tab.mcp.open).toBe(false)
  expect(tab.reloadWanted).toEqual({ kind: 'mcp' })
  tab.mcp.started()
  expect(tab.mcp.changed).toBe(false)
})

test('a failed change is not a change to apply', async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  void tab.mcp.act('enable', { name: 'ghost', scope: 'user' })
  await answer(tab, 'Server "ghost" not found in user or project config.')
  await answer(tab, LIST)
  expect(tab.mcp.changed).toBe(false)
  tab.mcp.applyNow()
  expect(tab.reloadWanted).toBeNull()
})

import { beforeEach, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { emptyOAuth, newRow } from './mcp'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(async () => ({})),
  svc: {
    McpPairs: vi.fn(async () => []),
    SetMcpPairs: vi.fn(async () => {}),
    McpOAuth: vi.fn(async () => ({ clientId: '', clientSecret: '', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' })),
    SetMcpOAuth: vi.fn(async () => {}),
  },
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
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
  const signed = tab.mcp.act('reauth', web)
  await answer(tab, 'Reauthorizing "web"… opening your browser (5 minute timeout).')
  await answer(tab, '━━━ OAuth Authorization Required ━━━\nOpening your browser to authorize. If it did not open:\nhttps://example.com/authorize?x=1')
  await answer(tab, 'Waiting for you to finish in the browser…')
  await answer(tab, 'Finishing sign-in…')
  expect(tab.mcp.busy).toBe(true)
  await answer(tab, '✓ Reauthorized "web" (project config). Credentials apply on the next connection.')
  expect((await signed)?.ok).toBe(true)
  expect(tab.mcp.results.web.text).toContain('Waiting for you to finish in the browser…')
  expect(tab.mcp.results.web.text).toContain('✓ Reauthorized "web"')
  expect(tab.mcp.changed).toBe(true)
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
  const form = { name: 'files', transport: 'stdio' as const, command: 'npx -y "my server"', url: '', token: '', scope: 'user' as const, env: [], headers: [], oauth: emptyOAuth() }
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
  expect(await tab.mcp.add({ name: 'a b', transport: 'stdio', command: 'x', url: '', token: '', scope: 'user', env: [], headers: [], oauth: emptyOAuth() })).toBe(false)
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

const STDIO = { name: 'files', transport: 'stdio' as const, command: 'npx x', url: '', token: '', scope: 'project' as const, env: [], headers: [], oauth: emptyOAuth() }

test('add: the environment is written to mcp.json after /mcp add made the entry, and only then is the server tested', async () => {
  const tab = tabWith()
  const added = tab.mcp.add({ ...STDIO, env: [newRow('API_KEY', 'MY_KEY_VAR'), newRow()] })
  await answer(tab, 'Added MCP server "files" (project).')
  await answer(tab, 'files | stdio | enabled | npx [project]')
  await answer(tab, 'Server "files" connected (0 tools).')
  await answer(tab, 'files | stdio | enabled | npx [project]')
  expect(await added).toBe(true)
  expect(sent()).toEqual(['/mcp add files --scope project -- npx x', '/mcp list', '/mcp test files', '/mcp list'])
  expect(svc.SetMcpPairs).toHaveBeenCalledWith('tab-1', 'project', 'files', 'env', [{ key: 'API_KEY', value: 'MY_KEY_VAR' }], true)
  expect(tab.mcp.changed).toBe(true)
})

test('add, http: the headers are merged into what the token wrote; no pairs, no write', async () => {
  const tab = tabWith()
  const added = tab.mcp.add({ ...STDIO, name: 'web', transport: 'http', command: '', url: 'ex.com/mcp', token: 'abc', scope: 'user', headers: [newRow('X-Team', '!pass show team')] })
  await answer(tab, 'Added MCP server "web" (user).')
  await answer(tab, 'web | http | enabled | https://ex.com/mcp [user]')
  await answer(tab, 'Server "web" connected (0 tools).')
  await answer(tab, 'web | http | enabled | https://ex.com/mcp [user]')
  await added
  expect(svc.SetMcpPairs).toHaveBeenCalledWith('tab-1', 'user', 'web', 'headers', [{ key: 'X-Team', value: '!pass show team' }], true)

  vi.mocked(svc.SetMcpPairs).mockClear()
  const plain = tab.mcp.add({ ...STDIO, name: 'plain' })
  await answer(tab, 'Added MCP server "plain" (project).')
  await answer(tab, 'plain | stdio | enabled | npx [project]')
  await answer(tab, 'Server "plain" connected (0 tools).')
  await answer(tab, 'plain | stdio | enabled | npx [project]')
  await plain
  expect(svc.SetMcpPairs).not.toHaveBeenCalled()
})

test("add: when the file refuses the pairs, the server stays added, omp's test is skipped and the row says why", async () => {
  vi.mocked(svc.SetMcpPairs).mockRejectedValueOnce(new Error('/p/.omp/mcp.json is not valid JSON'))
  const tab = tabWith()
  const added = tab.mcp.add({ ...STDIO, env: [newRow('A', 'B')] })
  await answer(tab, 'Added MCP server "files" (project).')
  await answer(tab, 'files | stdio | enabled | npx [project]')
  expect(await added).toBe(true)
  expect(sent()).toEqual(['/mcp add files --scope project -- npx x', '/mcp list'])
  expect(tab.mcp.results.files).toEqual({ ok: false, text: '/p/.omp/mcp.json is not valid JSON' })
})

test("edit: the pairs come from the field of the server's transport and are replaced, not merged", async () => {
  vi.mocked(svc.McpPairs).mockResolvedValueOnce([{ key: 'Authorization', value: 'Bearer x' }] as never)
  const tab = tabWith()
  const web = { name: 'web', scope: 'user' as const, type: 'http' }
  expect(await tab.mcp.readEdit(web)).toMatchObject({ pairs: [{ key: 'Authorization', value: 'Bearer x' }], oauth: { clientId: '', show: false } })
  expect(svc.McpPairs).toHaveBeenCalledWith('tab-1', 'user', 'web', 'headers')
  expect(await tab.mcp.saveEdit(web, [newRow('Authorization', 'Bearer y'), newRow()], null)).toEqual({ saved: true })
  expect(svc.SetMcpPairs).toHaveBeenCalledWith('tab-1', 'user', 'web', 'headers', [{ key: 'Authorization', value: 'Bearer y' }], false)
  expect(svc.SetMcpOAuth).not.toHaveBeenCalled()
  expect(tab.mcp.changed).toBe(true)
  // stdio has the environment and no oauth block to read.
  expect(await tab.mcp.readEdit({ name: 'files', scope: 'project', type: 'stdio' })).toMatchObject({ oauth: null })
  expect(svc.McpPairs).toHaveBeenLastCalledWith('tab-1', 'project', 'files', 'env')
  expect(svc.McpOAuth).toHaveBeenCalledTimes(1)
})

test("edit: a refusal comes back as the file's words and changes nothing; pairs the form would reject are not sent", async () => {
  vi.mocked(svc.SetMcpPairs).mockRejectedValueOnce(new Error('server "files" is not in /p/mcp.json'))
  const tab = tabWith()
  const files = { name: 'files', scope: 'user' as const, type: 'stdio' }
  expect(await tab.mcp.saveEdit(files, [newRow('A', 'B')], null)).toEqual({ error: 'server "files" is not in /p/mcp.json' })
  expect(tab.mcp.changed).toBe(false)
  vi.mocked(svc.SetMcpPairs).mockClear()
  expect(await tab.mcp.saveEdit(files, [newRow('not valid', 'B')], null)).toEqual({ error: '' })
  expect(svc.SetMcpPairs).not.toHaveBeenCalled()
  expect(tab.mcp.changed).toBe(false)
})

const HTTP = { ...STDIO, name: 'web', transport: 'http' as const, command: '', url: 'example.com/mcp', scope: 'user' as const }
const CLIENT = { clientId: 'fake-client-id', clientSecret: 'fake-secret', scope: 'read', redirectUri: 'http://localhost:8765/callback', callbackPort: '8765' }

test('add, http: the headers and the oauth client go in after /mcp add and before the test; a 401 there says to sign in', async () => {
  const order: string[] = []
  vi.mocked(call).mockImplementation((async (_tab: string, cmd: string, p: { message?: string }) => {
    if (cmd === 'prompt') order.push(p.message!)
    return {}
  }) as never)
  vi.mocked(svc.SetMcpPairs).mockImplementationOnce((async () => void order.push('headers')) as never)
  vi.mocked(svc.SetMcpOAuth).mockImplementationOnce((async () => void order.push('oauth')) as never)
  const tab = tabWith()
  const added = tab.mcp.add({ ...HTTP, headers: [newRow('X-Team', 'TEAM_VAR')], oauth: { ...emptyOAuth(), ...CLIENT } })
  await answer(tab, 'Added MCP server "web" (user).')
  await answer(tab, 'web | http | enabled | https://example.com/mcp [user]')
  await answer(tab, 'Connection to "web" failed: HTTP 401: {"error": "unauthorized"}')
  await answer(tab, 'web | http | enabled | https://example.com/mcp [user]')
  expect(await added).toBe(true)
  expect(order).toEqual(['/mcp add web --scope user --url example.com/mcp --transport http', 'headers', 'oauth', '/mcp list', '/mcp test web', '/mcp list'])
  expect(svc.SetMcpOAuth).toHaveBeenCalledWith('tab-1', 'user', 'web', { clientId: 'fake-client-id', clientSecret: 'fake-secret', scope: 'read', redirectUri: 'http://localhost:8765/callback', callbackPort: 8765, callbackPath: '', prompt: '' })
  expect(tab.mcp.results.web.ok).toBe(false)
  vi.mocked(call).mockImplementation(async () => ({}))
})

test('add: an empty oauth form writes nothing, and stdio never writes one', async () => {
  const tab = tabWith()
  const a = tab.mcp.add({ ...HTTP, name: 'noauth' })
  await answer(tab, 'Added MCP server "noauth" (user).')
  await answer(tab, 'noauth | http | enabled | https://example.com/mcp [user]')
  await answer(tab, 'Server "noauth" connected (0 tools).')
  await answer(tab, 'noauth | http | enabled | https://example.com/mcp [user]')
  await a
  const b = tab.mcp.add({ ...STDIO, name: 'local', oauth: { ...emptyOAuth(), ...CLIENT } })
  await answer(tab, 'Added MCP server "local" (project).')
  await answer(tab, 'local | stdio | enabled | npx [project]')
  await answer(tab, 'Server "local" connected (0 tools).')
  await answer(tab, 'local | stdio | enabled | npx [project]')
  await b
  expect(svc.SetMcpOAuth).not.toHaveBeenCalled()
})

test("add: when the file refuses the oauth client, the server stays added, the test is skipped and the row says why", async () => {
  vi.mocked(svc.SetMcpOAuth).mockRejectedValueOnce(new Error('an https redirect URI on localhost needs a callback port'))
  const tab = tabWith()
  const added = tab.mcp.add({ ...HTTP, oauth: { ...emptyOAuth(), clientId: 'fake-client-id' } })
  await answer(tab, 'Added MCP server "web" (user).')
  await answer(tab, 'web | http | enabled | https://example.com/mcp [user]')
  expect(await added).toBe(true)
  expect(sent().filter((m) => m.startsWith('/mcp test'))).toEqual([])
  expect(tab.mcp.results.web).toEqual({ ok: false, text: 'an https redirect URI on localhost needs a callback port' })
})

test('edit, http: the oauth client is written first, replacing the block; one the form rejects writes nothing at all', async () => {
  const tab = tabWith()
  const web = { name: 'web', scope: 'project' as const, type: 'sse' }
  expect(await tab.mcp.saveEdit(web, [newRow('X-Team', 'T')], { ...emptyOAuth(), ...CLIENT, callbackPort: '99999' })).toEqual({ error: '' })
  expect(svc.SetMcpOAuth).not.toHaveBeenCalled()
  expect(svc.SetMcpPairs).not.toHaveBeenCalled()
  expect(await tab.mcp.saveEdit(web, [newRow('X-Team', 'T')], { ...emptyOAuth(), ...CLIENT })).toEqual({ saved: true })
  expect(svc.SetMcpOAuth).toHaveBeenCalledWith('tab-1', 'project', 'web', expect.objectContaining({ clientId: 'fake-client-id', callbackPort: 8765 }))
  expect(svc.SetMcpPairs).toHaveBeenCalledWith('tab-1', 'project', 'web', 'headers', [{ key: 'X-Team', value: 'T' }], false)
  expect(vi.mocked(svc.SetMcpOAuth).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(svc.SetMcpPairs).mock.invocationCallOrder[0])
  // Clearing the form takes the block out.
  expect(await tab.mcp.saveEdit(web, [], emptyOAuth())).toEqual({ saved: true })
  expect(svc.SetMcpOAuth).toHaveBeenLastCalledWith('tab-1', 'project', 'web', { clientId: '', clientSecret: '', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' })
})

test('reauthorize owns every message it sends: none is taken for the list or for a test queued behind it, and a refusal ends it at once', async () => {
  const tab = tabWith()
  tab.mcp.show()
  await answer(tab, LIST)
  const [files] = tab.mcp.list!.servers
  const web = { name: 'web', scope: 'user' as const }
  const signed = tab.mcp.act('reauth', web)
  await flush()
  // The user asks for a reading while it goes on: it waits for its turn, as omp answers in order.
  void tab.mcp.load()
  await answer(tab, 'Reauthorizing "web"… opening your browser (5 minute timeout).')
  await answer(tab, 'Waiting for you to finish in the browser…')
  await answer(tab, '✓ Reauthorized "web" (user config). Server reconnected.')
  await signed
  // What the list got is the list, not the sign-in's messages.
  await answer(tab, LIST)
  await answer(tab, LIST)
  expect(tab.mcp.list?.servers.map((s) => s.name)).toEqual(['files', 'web'])
  expect(tab.mcp.list?.other).toEqual([])

  const refused = tab.mcp.act('reauth', files)
  await answer(tab, 'stdio servers manage their own credentials, so OMP has no OAuth to reauthorize.')
  const r = await refused
  expect(r?.ok).toBe(false)
  expect(tab.mcp.busy).toBe(false)
})

test('a name with a space can be reauthorized, the one command that reads the whole rest as the name', async () => {
  const tab = tabWith()
  const signed = tab.mcp.act('reauth', { name: 'Slack Corp', scope: 'user' })
  await answer(tab, '✓ Reauthorized "Slack Corp" (user config).')
  expect((await signed)?.ok).toBe(true)
  expect(sent()).toContain('/mcp reauth Slack Corp')
})

test("while a sign-in goes on in the browser, another command's output is that command's, and the sign-in ends with its own message", async () => {
  const tab = tabWith()
  const outputs = (tab as unknown as { outputs: { text(m: string): Promise<string | null> } }).outputs
  const signed = tab.mcp.act('reauth', { name: 'web', scope: 'user' })
  await flush()
  await answer(tab, 'Reauthorizing "web"… opening your browser (5 minute timeout).')
  // /context at the end of a turn, asked while omp waits for the browser.
  const context = outputs.text('/context')
  await flush()
  await answer(tab, 'Context window: 12% of 200k used')
  expect(await context).toBe('Context window: 12% of 200k used')
  await answer(tab, 'Waiting for you to finish in the browser…')
  // A reading asked meanwhile gets its own answer too, and the next message of the sign-in is still the sign-in's.
  const list = outputs.text('/mcp list')
  await flush()
  await answer(tab, 'files | stdio | enabled | npx [user]')
  expect(await list).toBe('files | stdio | enabled | npx [user]')
  await answer(tab, '✓ Reauthorized "web" (user config). Server reconnected.')
  const r = await signed
  expect(r?.ok).toBe(true)
  expect(r?.text).toBe('Reauthorizing "web"… opening your browser (5 minute timeout).\n\nWaiting for you to finish in the browser…\n\n✓ Reauthorized "web" (user config). Server reconnected.')
  expect(tab.transcript.messages).toEqual([])
})

test('a sign-in that goes quiet is let go of after a while, and what comes after is not taken for it', async () => {
  vi.useFakeTimers()
  try {
    const tab = tabWith()
    const signed = tab.mcp.act('reauth', { name: 'web', scope: 'user' })
    await vi.advanceTimersByTimeAsync(0)
    tab.handle({ type: 'command_output', text: 'Reauthorizing "web"… opening your browser (5 minute timeout).' })
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(tab.mcp.busy).toBe(true)
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000)
    const r = await signed
    expect(r?.ok).toBe(false)
    expect(tab.mcp.busy).toBe(false)
    // Its late message finds nobody waiting, so it is not taken for the sign-in's end.
    tab.handle({ type: 'command_output', text: '✓ Reauthorized "web" (user config).' })
    expect(tab.mcp.changed).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

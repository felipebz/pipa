import { expect, test } from 'vitest'
import { addProblem, emptyOAuth, isReference, needsLogin, newRow, oauthEmpty, oauthFormOf, oauthOf, oauthProblem, pairField, pairsOf, pairsProblem, mcpActionCommand, mcpAddCommand, mcpWorked, groupTools, nameable, parseMcpList, parseMcpTools, quoteArg, splitCommand, type McpAdd } from './mcp'

const LIST = [
  'files | stdio | enabled | npx [user]',
  'Slack Corp | http | disabled | https://mcp.example.com/slack [project]',
  'odd | sse | enabled | https://a.example.com/x [y] [user]',
].join('\n')

test('/mcp list: a line is name | type | state | where [scope]', () => {
  expect(parseMcpList(LIST).servers).toEqual([
    { name: 'files', type: 'stdio', enabled: true, where: 'npx', scope: 'user' },
    { name: 'Slack Corp', type: 'http', enabled: false, where: 'https://mcp.example.com/slack', scope: 'project' },
    { name: 'odd', type: 'sse', enabled: true, where: 'https://a.example.com/x [y]', scope: 'user' },
  ])
})

test('a line that is not a server stays as it came, beside the ones that are', () => {
  const list = parseMcpList('files | stdio | enabled | npx [user]\nFailed to list MCP servers: EACCES\n\nname | stdio | maybe | x [user]')
  expect(list.servers.map((s) => s.name)).toEqual(['files'])
  expect(list.other).toEqual(['Failed to list MCP servers: EACCES', 'name | stdio | maybe | x [user]'])
})

test('an empty list is no servers and no lines', () => {
  expect(parseMcpList('No MCP servers configured.')).toEqual({ servers: [], other: [] })
  expect(parseMcpList('')).toEqual({ servers: [], other: [] })
})

test('commands that read one word cannot name a server whose name has a space', () => {
  expect(nameable('files')).toBe(true)
  expect(nameable('Slack Corp')).toBe(false)
})

// omp reads an argument's quote only where the argument starts (or after "="), up to the first
// same quote before a space or the end; the arguments here are what that rule must give back.
test.each([
  ['plain', 'plain'],
  ['a b', '"a b"'],
  ["it's", `"it's"`],
  ['say "hi"', '"say "hi""'],
  ['"quoted"', '""quoted""'],
  ['five" long', `'five" long'`],
  ['--root=a b', '"--root=a b"'],
  ['C:\\Program Files\\x.exe', '"C:\\Program Files\\x.exe"'],
  ['a=\'b\'', '"a=\'b\'"'],
])('quoteArg(%j) is %s', (arg, quoted) => {
  expect(quoteArg(arg)).toBe(quoted)
})

test('an argument omp cannot be given is refused, not sent wrong', () => {
  expect(() => quoteArg('')).toThrow()
  expect(() => quoteArg('a\nb')).toThrow()
  expect(() => quoteArg(`"x" 'y' z`)).toThrow()
})

test('a typed command splits like a shell reads quotes; a backslash is a letter', () => {
  expect(splitCommand(`npx -y "my server" 'a b'  --root C:\\dir`)).toEqual(['npx', '-y', 'my server', 'a b', '--root', 'C:\\dir'])
  expect(splitCommand('a"b c"d')).toEqual(['ab cd'])
  expect(() => splitCommand('npx "oops')).toThrow()
})

const form = (over: Partial<McpAdd>): McpAdd => ({ name: 'files', transport: 'stdio', command: '', url: '', token: '', scope: 'user', env: [], headers: [], oauth: emptyOAuth(), ...over })

test('/mcp add, stdio: the command goes after --, each argument quoted for omp', () => {
  const f = form({ command: 'npx -y @modelcontextprotocol/server-filesystem "/home/me/my docs"' })
  expect(addProblem(f)).toBeNull()
  expect(mcpAddCommand(f)).toBe('/mcp add files --scope user -- npx -y @modelcontextprotocol/server-filesystem "/home/me/my docs"')
})

test('/mcp add, http and sse: the URL, the transport, the token only when there is one', () => {
  expect(mcpAddCommand(form({ name: 'web', transport: 'http', url: 'https://ex.com/mcp?a=b', scope: 'project' }))).toBe(
    '/mcp add web --scope project --url https://ex.com/mcp?a=b --transport http',
  )
  expect(mcpAddCommand(form({ name: 'live', transport: 'sse', url: ' ex.com/sse ', token: ' s3cr"et ' }))).toBe(
    '/mcp add live --scope user --url ex.com/sse --transport sse --token "s3cr"et"',
  )
})

test('a form omp would misread is a problem, not a command', () => {
  expect(addProblem(form({ name: '', command: 'x' }))).toBe('name')
  expect(addProblem(form({ name: '-x', command: 'x' }))).toBe('name')
  expect(addProblem(form({ name: 'a b', command: 'x' }))).toBe('name')
  expect(addProblem(form({ command: '  ' }))).toBe('command')
  expect(addProblem(form({ command: 'npx "oops' }))).toBe('quote')
  expect(addProblem(form({ command: `x "a' b"'c" d'` }))).toBe('quote')
  expect(addProblem(form({ transport: 'http', url: '' }))).toBe('url')
  expect(addProblem(form({ transport: 'http', url: 'a b' }))).toBe('url')
  expect(addProblem(form({ transport: 'sse', url: 'ex.com', token: 'a b' }))).toBe('token')
})

test('actions: remove names the scope the list gave; the others take the name alone', () => {
  const s = { name: 'files', scope: 'project' as const }
  expect(mcpActionCommand('remove', s)).toBe('/mcp remove files --scope project')
  expect(mcpActionCommand('enable', s)).toBe('/mcp enable files')
  expect(mcpActionCommand('disable', s)).toBe('/mcp disable files')
  expect(mcpActionCommand('test', s)).toBe('/mcp test files')
  expect(mcpActionCommand('reauth', s)).toBe('/mcp reauth files')
})

test("omp's answers: what says it worked, and what is an error", () => {
  expect(mcpWorked('add', 'Added MCP server "x" (user).')).toBe(true)
  expect(mcpWorked('add', 'Failed to add server: exists')).toBe(false)
  expect(mcpWorked('add', 'Unknown option: --x')).toBe(false)
  expect(mcpWorked('test', 'Server "x" connected (2 tools).\n  - a')).toBe(true)
  expect(mcpWorked('test', 'Connection to "x" failed: boom')).toBe(false)
  expect(mcpWorked('disable', 'Server "x" disabled (user config).')).toBe(true)
  expect(mcpWorked('enable', 'Server "x" not found in user or project config.')).toBe(false)
  expect(mcpWorked('remove', 'Removed server "x" from user config.')).toBe(true)
  expect(mcpWorked('remove', 'Failed to remove MCP server: nope')).toBe(false)
  expect(mcpWorked('reauth', 'Reauthorizing "x"… opening your browser (5 minute timeout).')).toBe(true)
  expect(mcpWorked('reauth', 'Server "x" not found. Run /mcp list to see configured servers.')).toBe(false)
})

test('a value is a reference when it names a variable or is a !command; any other is the secret itself', () => {
  for (const v of ['', 'MY_API_KEY', 'token', '!pass show grafana']) expect(isReference(v), v).toBe(true)
  for (const v of ['sk-123abc', 'Bearer abc', 'a b', '9lives', 'p@ss']) expect(isReference(v), v).toBe(false)
})

test('empty rows are not pairs; the others keep their value as typed and lose the spaces around the name', () => {
  expect(pairsOf([newRow(), newRow(' API_KEY ', ' x '), newRow('', 'orphan value')])).toEqual([
    { key: 'API_KEY', value: ' x ' },
    { key: '', value: 'orphan value' },
  ])
})

test('names: variables and headers each have their own, and none is given twice', () => {
  const rows = (...kv: string[][]) => kv.map(([k, v]) => newRow(k, v))
  expect(pairsProblem(rows(['API_KEY', 'x'], ['_B2', 'y']), 'env')).toBeNull()
  expect(pairsProblem(rows(['2BAD', 'x']), 'env')).toBe('pairKey')
  expect(pairsProblem(rows(['has space', 'x']), 'env')).toBe('pairKey')
  expect(pairsProblem(rows(['', 'value without a name']), 'env')).toBe('pairKey')
  expect(pairsProblem(rows(['A', '1'], ['A', '2']), 'env')).toBe('pairDup')
  expect(pairsProblem(rows(['X-Team', 'a']), 'headers')).toBeNull()
  expect(pairsProblem(rows(['X Team', 'a']), 'headers')).toBe('pairKey')
  expect(pairsProblem(rows(['X-Team', 'a'], ['x-team', 'b']), 'headers')).toBe('pairDup')
  expect(pairsProblem([newRow(), newRow()], 'env')).toBeNull()
})

test('the environment is for stdio, the headers for http and sse', () => {
  expect([pairField('stdio'), pairField('http'), pairField('sse')]).toEqual(['env', 'headers', 'headers'])
})

test('the form carries the pairs of its transport only, and the token keeps the Authorization header', () => {
  const bad = [newRow('2BAD', 'x')]
  expect(addProblem(form({ command: 'x', env: bad }))).toBe('pairKey')
  expect(addProblem(form({ command: 'x', transport: 'http', url: 'ex.com', env: bad }))).toBeNull()
  expect(addProblem(form({ transport: 'http', url: 'ex.com', headers: [newRow('X-Team', 't')] }))).toBeNull()
  expect(addProblem(form({ transport: 'http', url: 'ex.com', token: 'abc', headers: [newRow('authorization', 'other')] }))).toBe('pairAuth')
  expect(addProblem(form({ transport: 'http', url: 'ex.com', headers: [newRow('Authorization', 'MY_TOKEN_VAR')] }))).toBeNull()
  // The /mcp add line has no place for them: they are written to mcp.json, not sent to omp.
  expect(mcpAddCommand(form({ command: 'npx x', env: [newRow('A', 'B')] }))).toBe('/mcp add files --scope user -- npx x')
})

const oauth = (over: Partial<ReturnType<typeof emptyOAuth>>) => ({ ...emptyOAuth(), ...over })

test('the oauth form: trimmed fields, the port a number, and empty when nothing is in it', () => {
  expect(oauthEmpty(emptyOAuth())).toBe(true)
  expect(oauthEmpty(oauth({ scope: '  ' }))).toBe(true)
  expect(oauthEmpty(oauth({ clientId: 'abc' }))).toBe(false)
  expect(oauthOf(oauth({ clientId: ' fake-id ', callbackPort: ' 8765 ', prompt: ' consent ' }))).toEqual({
    clientId: 'fake-id',
    clientSecret: '',
    scope: '',
    redirectUri: '',
    callbackPort: 8765,
    callbackPath: '',
    prompt: 'consent',
  })
  expect(oauthOf(oauth({ callbackPort: '' })).callbackPort).toBe(0)
  expect(oauthOf(oauth({ callbackPort: '80a' })).callbackPort).toBeNaN()
  // What the file has comes back as the form: no port is an empty field, and the secret is hidden.
  expect(oauthFormOf({ clientId: 'fake-id', clientSecret: 's', scope: '', redirectUri: '', callbackPort: 0, callbackPath: '', prompt: '' })).toMatchObject({ callbackPort: '', show: false })
})

test("what omp refuses at sign-in is a problem in the form: the port, the redirect, an https one on localhost, a secret alone", () => {
  expect(oauthProblem(emptyOAuth())).toBeNull()
  expect(oauthProblem(oauth({ clientId: 'a', callbackPort: '8765' }))).toBeNull()
  for (const port of ['0x10', '-1', '1.5', '70000', 'abc']) expect(oauthProblem(oauth({ clientId: 'a', callbackPort: port })), port).toBe('oauthPort')
  expect(oauthProblem(oauth({ clientSecret: 's' }))).toBe('oauthSecretNoId')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'example.com/cb' }))).toBe('oauthRedirect')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'ftp://example.com/cb' }))).toBe('oauthRedirect')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'https://example.com/cb' }))).toBeNull()
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'http://localhost:8765/cb' }))).toBeNull()
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'https://localhost/cb' }))).toBe('oauthHttpsPort')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'https://127.0.0.1:8443/cb', callbackPort: '8443' }))).toBe('oauthHttpsPort')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'https://localhost/cb', callbackPort: '443' }))).toBe('oauthHttpsPort')
  expect(oauthProblem(oauth({ clientId: 'a', redirectUri: 'https://localhost/cb', callbackPort: '8765' }))).toBeNull()
})

test('the oauth block is for http and sse; stdio does not look at it', () => {
  const bad = oauth({ clientSecret: 's' })
  expect(addProblem(form({ transport: 'http', url: 'ex.com', oauth: bad }))).toBe('oauthSecretNoId')
  expect(addProblem(form({ transport: 'sse', url: 'ex.com', oauth: bad }))).toBe('oauthSecretNoId')
  expect(addProblem(form({ command: 'x', oauth: bad }))).toBeNull()
  expect(mcpAddCommand(form({ transport: 'http', url: 'ex.com', oauth: oauth({ clientId: 'a' }) }))).toBe('/mcp add files --scope user --url ex.com --transport http')
})

test('a test that fails with 401 says the server wants a sign-in; other failures do not', () => {
  expect(needsLogin('Connection to "web" failed: HTTP 401: {"error": "unauthorized"} [WWW-Authenticate: Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource"]')).toBe(true)
  expect(needsLogin('Connection to "web" failed: HTTP 403: forbidden')).toBe(false)
  expect(needsLogin('Connection to "web" failed: HTTP 500: boom')).toBe(false)
  expect(needsLogin('Server "web" connected (2 tools).')).toBe(false)
})

test("the test's answer in omp's format gives its count (omp's own) and the tools in order; any other is not read", () => {
  expect(parseMcpTools('Server "web" connected (2 tools).\n  - ping\n  - pong\n')).toEqual({ count: 2, tools: ['ping', 'pong'] })
  expect(parseMcpTools('Server "web" connected (1 tools).\n  - only')).toEqual({ count: 1, tools: ['only'] })
  expect(parseMcpTools('Server "web" connected (0 tools).')).toEqual({ count: 0, tools: [] })
  // omp's count is kept even if it says another number than the lines.
  expect(parseMcpTools('Server "web" connected (5 tools).\n  - a')).toEqual({ count: 5, tools: ['a'] })
  // Anything else is text: an error, a 401, a line that is not a tool, another indent.
  expect(parseMcpTools('Connection to "web" failed: HTTP 401: {}')).toBeNull()
  expect(parseMcpTools('Server "web" connected (2 tools).\n  - a\nand something else')).toBeNull()
  expect(parseMcpTools('Server "web" connected (2 tools).\n- a\n- b')).toBeNull()
  expect(parseMcpTools('Server "web" connected (2 tools).\n  - a\n\n  - b')).toBeNull()
  expect(parseMcpTools('Server "web" connected.')).toBeNull()
})

test('tools named <prefix>__<tool> group under the prefix, the rest naming them; the others come first, with no header; the filter keeps whole names that match', () => {
  const tools = ['analisesolicitacao__consultar_analise', 'plain', 'analisesolicitacao__listar', 'outro__a__b', '__odd', 'trailing__']
  expect(groupTools(tools)).toEqual([
    {
      prefix: '',
      tools: [
        { name: 'plain', label: 'plain' },
        { name: '__odd', label: '__odd' },
        { name: 'trailing__', label: 'trailing__' },
      ],
    },
    {
      prefix: 'analisesolicitacao',
      tools: [
        { name: 'analisesolicitacao__consultar_analise', label: 'consultar_analise' },
        { name: 'analisesolicitacao__listar', label: 'listar' },
      ],
    },
    { prefix: 'outro', tools: [{ name: 'outro__a__b', label: 'a__b' }] },
  ])
  // The filter looks at the whole name, prefix included, and groups with no match go.
  expect(groupTools(tools, ' ANALISE ').map((g) => g.prefix)).toEqual(['analisesolicitacao'])
  expect(groupTools(tools, 'listar')[0].tools.map((x) => x.label)).toEqual(['listar'])
  expect(groupTools(tools, 'nope')).toEqual([])
})

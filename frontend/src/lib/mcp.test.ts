import { expect, test } from 'vitest'
import { addProblem, mcpActionCommand, mcpAddCommand, mcpWorked, nameable, parseMcpList, quoteArg, splitCommand, type McpAdd } from './mcp'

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

const form = (over: Partial<McpAdd>): McpAdd => ({ name: 'files', transport: 'stdio', command: '', url: '', token: '', scope: 'user', ...over })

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

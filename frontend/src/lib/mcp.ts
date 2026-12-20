// The MCP servers screen only speaks /mcp: it reads what `/mcp list` prints
// and builds the command lines omp's own parser takes (slash-commands/helpers/
// mcp.ts and utils/command-args.ts in omp). It never reads mcp.json.

export type McpScope = 'user' | 'project'
export type McpTransport = 'stdio' | 'http' | 'sse'

/** A line of `/mcp list`: "name | type | enabled|disabled | where [scope]". */
export interface McpServer {
  name: string
  /** stdio, http or sse; as omp prints it */
  type: string
  enabled: boolean
  /** the command, or the URL without its query: what omp shows */
  where: string
  scope: McpScope
}

/** What `/mcp list` printed: the servers, and the lines that are not one (shown as they came). */
export interface McpList {
  servers: McpServer[]
  other: string[]
}

const EMPTY = 'No MCP servers configured.'
const LINE = /^(.+?) \| (\S+) \| (enabled|disabled) \| (.*) \[(user|project)\]$/

/** Reads `/mcp list`: a line that does not match is kept raw, and an empty list is no servers and no lines. */
export function parseMcpList(text: string): McpList {
  const list: McpList = { servers: [], other: [] }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line === EMPTY) continue
    const m = LINE.exec(line)
    if (m) list.servers.push({ name: m[1], type: m[2], enabled: m[3] === 'enabled', where: m[4], scope: m[5] as McpScope })
    else list.other.push(line)
  }
  return list
}

/**
 * A name the commands take whole: enable, disable, test and remove read the
 * first word, and add reads the first argument, where a quote or a leading "-"
 * means something else.
 */
export const NAME = /^[A-Za-z0-9_][A-Za-z0-9._:-]*$/

/** A server omp's commands can name: those that read one word cannot take a name with a space. */
export function nameable(name: string): boolean {
  return !/\s/.test(name)
}

/**
 * One argument as omp's /mcp add reads it. omp splits on spaces and tabs; a
 * quote delimits only where an argument starts (or after "="), and ends at the
 * first same quote followed by a space or the end, with no escapes. So an
 * argument with a space or a quote goes in the quote its own text does not
 * close early; one that has neither goes bare.
 */
export function quoteArg(arg: string): string {
  if (!arg) throw new Error('empty')
  if (/[\r\n\0]/.test(arg)) throw new Error('newline')
  if (!/[ \t"']/.test(arg)) return arg
  for (const q of ['"', "'"]) if (!new RegExp(`${q}[ \\t]`).test(arg)) return q + arg + q
  throw new Error('quotes')
}

/**
 * Splits what the user typed for a command the way a shell reads quotes, so
 * `npx -y "my server"` is three words. A backslash is a letter: Windows paths.
 * Throws on an open quote.
 */
export function splitCommand(text: string): string[] {
  const words: string[] = []
  let cur = ''
  let started = false
  let quote = ''
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = ''
      else cur += c
    } else if (c === '"' || c === "'") {
      quote = c
      started = true
    } else if (c === ' ' || c === '\t') {
      if (started) words.push(cur)
      cur = ''
      started = false
    } else {
      cur += c
      started = true
    }
  }
  if (quote) throw new Error('open quote')
  if (started) words.push(cur)
  return words
}

export interface McpAdd {
  name: string
  transport: McpTransport
  /** stdio: the command with its arguments, as typed */
  command: string
  /** http and sse */
  url: string
  /** http and sse; optional */
  token: string
  scope: McpScope
}

/** Why a form cannot be sent, as a key of the locale (mcp.error.*); null when it can. */
export function addProblem(f: McpAdd): 'name' | 'command' | 'quote' | 'url' | 'token' | null {
  if (!NAME.test(f.name.trim())) return 'name'
  if (f.transport === 'stdio') {
    let words: string[]
    try {
      words = splitCommand(f.command)
    } catch {
      return 'quote'
    }
    if (!words.length || words.some((w) => !w || /[\r\n\0]/.test(w))) return 'command'
    try {
      words.forEach(quoteArg)
    } catch {
      return 'quote'
    }
    return null
  }
  const url = f.url.trim()
  if (!url || /[\r\n\0]/.test(url) || /\s/.test(url)) return 'url'
  if (/[\r\n\0]/.test(f.token) || /\s/.test(f.token.trim())) return 'token'
  return null
}

/** The /mcp add line for a form that addProblem passes. */
export function mcpAddCommand(f: McpAdd): string {
  const head = `/mcp add ${f.name.trim()} --scope ${f.scope}`
  if (f.transport === 'stdio') return `${head} -- ${splitCommand(f.command).map(quoteArg).join(' ')}`
  const token = f.token.trim()
  return `${head} --url ${quoteArg(f.url.trim())} --transport ${f.transport}${token ? ` --token ${quoteArg(token)}` : ''}`
}

/** The verbs the screen runs on a listed server. */
export type McpAction = 'enable' | 'disable' | 'test' | 'reauth' | 'remove'

/** The command for an action on a server; remove names the scope the list gave, so it takes the right one. */
export function mcpActionCommand(action: McpAction, s: Pick<McpServer, 'name' | 'scope'>): string {
  return action === 'remove' ? `/mcp remove ${s.name} --scope ${s.scope}` : `/mcp ${action} ${s.name}`
}

/** An action reauthorizes through a browser: only for servers that speak http or sse. */
export function reauthable(s: Pick<McpServer, 'type'>): boolean {
  return s.type === 'http' || s.type === 'sse'
}

/** Whether omp's answer to a command says it worked: everything else it prints is an error or a usage line. */
export function mcpWorked(action: McpAction | 'add', text: string): boolean {
  switch (action) {
    case 'add':
      return /^Added MCP server /.test(text)
    case 'enable':
    case 'disable':
      return /^Server ".*" (enabled|disabled)/.test(text)
    case 'remove':
      return /^Removed server /.test(text)
    case 'test':
      return /^Server ".*" connected/.test(text)
    case 'reauth':
      return !/^(Usage:|Server ".*" not found|Failed )/.test(text)
  }
}

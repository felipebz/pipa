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

/** One environment variable (stdio) or header (http, sse) of a server. */
export interface Pair {
  key: string
  value: string
}

/** A pair as the form holds it: an id to keep its row, and whether its value is shown. */
export interface PairRow extends Pair {
  id: number
  show: boolean
}

let rowId = 0
export const newRow = (key = '', value = ''): PairRow => ({ id: ++rowId, key, value, show: false })
export const rowsOf = (pairs: Pair[]): PairRow[] => pairs.map((p) => newRow(p.key, p.value))
/** The pairs of the rows with something in them. */
export const pairsOf = (rows: Pair[]): Pair[] => rows.filter((r) => r.key.trim() || r.value).map((r) => ({ key: r.key.trim(), value: r.value }))

/** What omp's configuration values refer to: a variable's name or a !command. Anything else is the secret itself. */
export const isReference = (value: string): boolean => value === '' || value.startsWith('!') || /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)

/** The field of a server that holds its pairs: stdio has the environment, http and sse the headers. */
export const pairField = (type: string): 'env' | 'headers' => (type === 'http' || type === 'sse' ? 'headers' : 'env')

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/

/** Why pairs cannot be saved: a name that is not valid or empty, or given twice; null when they can. */
export function pairsProblem(rows: Pair[], field: 'env' | 'headers'): 'pairKey' | 'pairDup' | null {
  const seen = new Set<string>()
  for (const p of pairsOf(rows)) {
    if (!(field === 'env' ? ENV_NAME : HEADER_NAME).test(p.key)) return 'pairKey'
    const k = field === 'env' ? p.key : p.key.toLowerCase()
    if (seen.has(k)) return 'pairDup'
    seen.add(k)
  }
  return null
}

/** The oauth block of an http or sse server as the form holds it: the client of an app already registered with the provider. */
export interface OAuthForm {
  clientId: string
  clientSecret: string
  scope: string
  redirectUri: string
  /** a number, as typed */
  callbackPort: string
  callbackPath: string
  prompt: string
  /** the secret shows */
  show: boolean
}

/** The oauth block as the file has it: no field empty is a field not there, a callback port of 0 is none. */
export interface OAuthData {
  clientId: string
  clientSecret: string
  scope: string
  redirectUri: string
  callbackPort: number
  callbackPath: string
  prompt: string
}

export const emptyOAuth = (): OAuthForm => ({ clientId: '', clientSecret: '', scope: '', redirectUri: '', callbackPort: '', callbackPath: '', prompt: '', show: false })

export const oauthFormOf = (o: OAuthData): OAuthForm => ({ ...o, callbackPort: o.callbackPort ? String(o.callbackPort) : '', show: false })

/** The form's fields trimmed, the port as a number (NaN when it is not a whole number). */
export function oauthOf(f: OAuthForm): OAuthData {
  const port = f.callbackPort.trim()
  return {
    clientId: f.clientId.trim(),
    clientSecret: f.clientSecret.trim(),
    scope: f.scope.trim(),
    redirectUri: f.redirectUri.trim(),
    callbackPort: port === '' ? 0 : /^\d+$/.test(port) ? Number(port) : Number.NaN,
    callbackPath: f.callbackPath.trim(),
    prompt: f.prompt.trim(),
  }
}

export const oauthEmpty = (f: OAuthForm): boolean => {
  const o = oauthOf(f)
  return !(o.clientId || o.clientSecret || o.scope || o.redirectUri || o.callbackPort || o.callbackPath || o.prompt)
}

/**
 * What omp refuses of an oauth block when it signs in (mcp/oauth-flow.ts), said
 * before the file holds it: a port that is not 1 to 65535, a redirect that is
 * not an http(s) URL, an https redirect on localhost without a callback port
 * of its own, and a secret without its client.
 */
export function oauthProblem(f: OAuthForm): 'oauthPort' | 'oauthRedirect' | 'oauthHttpsPort' | 'oauthSecretNoId' | null {
  const o = oauthOf(f)
  if (Number.isNaN(o.callbackPort) || o.callbackPort > 65535) return 'oauthPort'
  if (o.clientSecret && !o.clientId) return 'oauthSecretNoId'
  if (!o.redirectUri) return null
  let u: URL
  try {
    u = new URL(o.redirectUri)
  } catch {
    return 'oauthRedirect'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'oauthRedirect'
  if (u.protocol === 'https:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
    if (!o.callbackPort || o.callbackPort === Number(u.port || 443)) return 'oauthHttpsPort'
  }
  return null
}

/** omp's answer to a test says the server wants a sign-in: it answered 401, and /mcp test never signs in. */
export const needsLogin = (text: string): boolean => /^Connection to ".*" failed: HTTP 401\b/.test(text)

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
  /** stdio: the environment /mcp add cannot take; omp is not asked for it, pipa writes it */
  env: PairRow[]
  /** http and sse: the headers beside the token */
  headers: PairRow[]
  /** http and sse: the client of an app registered with the provider; none is empty */
  oauth: OAuthForm
}

/** Why a form cannot be sent, as a key of the locale (mcp.error.*); null when it can. */
export function addProblem(f: McpAdd): 'name' | 'command' | 'quote' | 'url' | 'token' | 'pairKey' | 'pairDup' | 'pairAuth' | 'oauthPort' | 'oauthRedirect' | 'oauthHttpsPort' | 'oauthSecretNoId' | null {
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
    return pairsProblem(f.env, 'env')
  }
  const url = f.url.trim()
  if (!url || /[\r\n\0]/.test(url) || /\s/.test(url)) return 'url'
  if (/[\r\n\0]/.test(f.token) || /\s/.test(f.token.trim())) return 'token'
  const problem = pairsProblem(f.headers, 'headers')
  if (problem) return problem
  // The token is the Authorization header: another one would take its place.
  if (f.token.trim() && pairsOf(f.headers).some((p) => p.key.toLowerCase() === 'authorization')) return 'pairAuth'
  return oauthProblem(f.oauth)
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
      return reauthProgress(text) || /^✓ /.test(text)
  }
}

/** What /mcp reauth says on the way, as it signs in; its last message is not one of these. */
export const reauthProgress = (text: string): boolean => /^(Reauthorizing "|━━━ OAuth Authorization Required|Waiting for you to finish|Finishing sign-in)/.test(text)

/**
 * What /mcp reauth says to end (slash-commands/helpers/mcp.ts, mcp/oauth-reauth.ts
 * in omp): it signed in, it was cancelled, it failed, or it refused.
 */
const REAUTH_END = [
  /^✓ Reauthorized /,
  /^Reauthorization cancelled for /,
  /^Failed to reauthorize server /,
  /^Usage: \/mcp reauth/,
  /^Server ".*" not found\. Run \/mcp list/,
  /^Server ".*" is disabled\. Run \/mcp enable/,
  /^Server connection succeeded without OAuth/,
  /^this server proxies OAuth through mcp-remote/,
  /^stdio servers manage their own credentials/,
]

/** Whether a message is /mcp reauth's own, on the way or at its end: any other is another command's. */
export const reauthOwn = (text: string): boolean => reauthProgress(text) || REAUTH_END.some((re) => re.test(text))

/** What `/mcp test` says of a server that connected: omp's own count, and the tools in the order it listed them. */
export interface McpTools {
  count: number
  tools: string[]
}

/**
 * Reads the test's answer when it is exactly omp's format: `Server "<name>"
 * connected (<n> tools).` and then only `  - <tool>` lines. Anything else (an
 * error, a 401, a format that changed) is null, and shows as the text it is.
 */
export function parseMcpTools(text: string): McpTools | null {
  const [head, ...rest] = text.trimEnd().split(/\r?\n/)
  const m = /^Server ".*" connected \((\d+) tools?\)\.$/.exec(head)
  if (!m) return null
  const tools: string[] = []
  for (const line of rest) {
    const tool = /^ {2}- (\S.*)$/.exec(line)?.[1].trimEnd()
    if (!tool) return null
    tools.push(tool)
  }
  return { count: Number(m[1]), tools }
}

/** A run of tools under one prefix ("" for the ones without it). */
export interface ToolGroup {
  prefix: string
  tools: { name: string; label: string }[]
}

/** Tools of a server are often named <prefix>__<tool>: the prefix heads a group, the rest names the tool. The groups keep the order the prefixes first appear in. */
export function groupTools(tools: string[], query = ''): ToolGroup[] {
  const q = query.trim().toLowerCase()
  const groups = new Map<string, ToolGroup>()
  for (const name of tools) {
    if (q && !name.toLowerCase().includes(q)) continue
    const at = name.indexOf('__')
    const split = at > 0 && at + 2 < name.length
    const prefix = split ? name.slice(0, at) : ''
    const g = groups.get(prefix) ?? { prefix, tools: [] }
    g.tools.push({ name, label: split ? name.slice(at + 2) : name })
    groups.set(prefix, g)
  }
  // The ones without a prefix come first: after a header they would look like its own.
  return [...groups.values()].sort((a, b) => Number(!!a.prefix) - Number(!!b.prefix))
}

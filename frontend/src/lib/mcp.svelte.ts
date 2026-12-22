import { modesOf } from './context'
import type { CommandOutputs } from './commandOutput'
import { errorText } from './bridge'
import { NOT_MINE } from './commandOutput'
import { addProblem, mcpActionCommand, mcpAddCommand, mcpWorked, nameable, pairField, pairsOf, oauthEmpty, oauthFormOf, oauthOf, oauthProblem, pairsProblem, parseMcpList, reauthable, reauthOwn, reauthProgress, type McpAction, type McpAdd, type McpList, type McpScope, type McpServer, type OAuthData, type OAuthForm, type Pair } from './mcp'

/** How long a sign-in may go without a word before the screen lets go of it: omp itself gives up after five minutes. */
const REAUTH_IDLE_MS = 6 * 60 * 1000

/** What omp answered to a command, and whether that says it worked. */
export interface McpResult {
  ok: boolean
  text: string
}

/** What the MCP state reads from its tab. */
export type McpDeps = {
  outputs: CommandOutputs
  /** the tab's session is closed, restarting or not started */
  closed: () => boolean
  /** the commands omp offers */
  commands: () => Parameters<typeof modesOf>[0]
  /** omp starts again on the session once the tab is free; endJobs: even with background jobs running, which end */
  reload: (endJobs: boolean) => void
  /** that restart is asked for and waits */
  reloading: () => boolean
  /** the environment and headers of a server, in the mcp.json of its scope: pipa's own, omp has no command for them */
  pairs: {
    read: (scope: McpScope, name: string, field: 'env' | 'headers') => Promise<Pair[]>
    write: (scope: McpScope, name: string, field: 'env' | 'headers', pairs: Pair[], merge: boolean) => Promise<void>
  }
  /** the oauth block of an http or sse server, in the same file */
  oauth: {
    read: (scope: McpScope, name: string) => Promise<OAuthData>
    write: (scope: McpScope, name: string, oauth: OAuthData) => Promise<void>
  }
}

/**
 * The MCP servers of a tab, over omp's /mcp commands alone: the list is what
 * `/mcp list` prints, and each action is a command whose answer shows as omp
 * said it. omp keeps the servers (mcp.json, its settings); nothing here reads
 * or writes them.
 */
export class McpState {
  /** the screen is open */
  open = $state(false)
  /** `/mcp list`, last read; null before the first reading */
  list = $state.raw<McpList | null>(null)
  /** the list is being read */
  loading = $state(false)
  /** a command runs: the actions wait for it, as omp answers in order */
  busy = $state(false)
  /** the last answer for a server, by name: a test's output, a failure to enable */
  results = $state.raw<Record<string, McpResult>>({})
  /** the server a command is running on */
  running = $state<{ name: string; action: McpAction } | null>(null)
  /** the answer to the last add */
  added = $state.raw<McpResult | null>(null)
  /**
   * The servers changed since omp started. omp run by a host (this one) reads
   * them once, at start: /mcp enable, disable, add and remove only write the
   * configuration, and neither /mcp reload nor /reload reconnects, so the
   * conversation's omp uses the old set until it starts again.
   */
  changed = $state(false)

  constructor(private d: McpDeps) {}

  /** omp offers /mcp, and the tab can run it. */
  available(): boolean {
    return !this.d.closed() && !!modesOf(this.d.commands(), 'mcp')
  }

  /** Opens the screen clean: what the last opening showed (answers, errors) is gone, and the list is read again. */
  show() {
    if (!this.available()) return
    this.open = true
    this.results = {}
    this.added = null
    this.list = null
    void this.load()
  }

  hide() {
    this.open = false
  }

  /** Reads `/mcp list` again. */
  async load() {
    if (this.d.closed() || this.loading) return
    this.loading = true
    try {
      const text = await this.d.outputs.text('/mcp list')
      if (text != null) this.list = parseMcpList(text)
    } finally {
      this.loading = false
    }
  }

  /** Runs an action on a listed server, keeps omp's answer by its row, and reads the list again. */
  async act(action: McpAction, server: Pick<McpServer, 'name' | 'scope'>): Promise<McpResult | null> {
    // reauth reads the whole rest as the name; the others read one word.
    if (this.busy || this.d.closed() || (action !== 'reauth' && !nameable(server.name))) return null
    this.busy = true
    this.running = { name: server.name, action }
    try {
      const result = action === 'reauth' ? await this.reauth(server) : await this.run(action, server)
      if (!result) return null
      const { [server.name]: _gone, ...rest } = this.results
      this.results = action === 'remove' && result.ok ? rest : { ...this.results, [server.name]: result }
      if (result.ok && (action === 'enable' || action === 'disable' || action === 'remove')) this.changed = true
      return result
    } finally {
      this.running = null
      this.busy = false
      void this.load()
    }
  }

  private async run(action: McpAction, server: Pick<McpServer, 'name' | 'scope'>): Promise<McpResult | null> {
    const text = await this.d.outputs.text(mcpActionCommand(action, server))
    return text == null ? null : { ok: mcpWorked(action, text), text }
  }

  /**
   * /mcp reauth answers at once and goes on in the browser, saying more as it does:
   * all of it is its own, shown as it comes, until its last message. A sign-in
   * that worked is for the next omp, which reads the credential when it starts.
   */
  private reauth(server: Pick<McpServer, 'name' | 'scope'>): Promise<McpResult | null> {
    return new Promise((resolve) => {
      const lines: string[] = []
      let idle: ReturnType<typeof setTimeout> | undefined
      const finish = (result: McpResult | null) => {
        clearTimeout(idle)
        this.d.outputs.release(taker)
        resolve(result)
      }
      // omp waits five minutes in the browser; a sign-in that never says its end is let go after a little more.
      const wait = () => {
        clearTimeout(idle)
        idle = setTimeout(() => finish({ ok: false, text: lines.join('\n\n') }), REAUTH_IDLE_MS)
      }
      const taker = (text: string) => {
        // It runs on in the background while other commands of the tab answer: only its own messages are its.
        if (!reauthOwn(text)) return NOT_MINE
        lines.push(text)
        const result = { ok: mcpWorked('reauth', text), text: lines.join('\n\n') }
        if (reauthProgress(text)) {
          this.results = { ...this.results, [server.name]: result }
          wait()
          return false
        }
        if (/^✓ /.test(text)) this.changed = true
        finish(result)
      }
      wait()
      void this.d.outputs.promptFor(mcpActionCommand('reauth', server), taker).then((sent) => sent || finish(null))
    })
  }

  /** Turns a server on or off. */
  toggle(server: McpServer) {
    return this.act(server.enabled ? 'disable' : 'enable', server)
  }

  /**
   * Adds a server and, when omp took it, tests it. True when it was added;
   * what omp said, either way, is in `added`.
   */
  async add(form: McpAdd): Promise<boolean> {
    if (this.busy || this.d.closed() || addProblem(form)) return false
    this.busy = true
    this.added = null
    let ok = false
    try {
      const text = await this.d.outputs.text(mcpAddCommand(form))
      if (text == null) return false
      ok = mcpWorked('add', text)
      this.added = { ok, text }
    } finally {
      this.busy = false
    }
    if (!ok) return false
    this.changed = true
    const name = form.name.trim()
    // /mcp add made the entry; what it cannot take goes in after, beside what it wrote (the token's header).
    const field = form.transport === 'stdio' ? 'env' : 'headers'
    const pairs = pairsOf(form.transport === 'stdio' ? form.env : form.headers)
    const oauth = form.transport === 'stdio' || oauthEmpty(form.oauth) ? null : oauthOf(form.oauth)
    const failures: string[] = []
    // What /mcp add cannot take goes in after it, headers and the oauth client, and only then is the server tested.
    if (pairs.length) {
      try {
        await this.d.pairs.write(form.scope, name, field, pairs, true)
      } catch (e) {
        failures.push(errorText(e))
      }
    }
    if (oauth) {
      try {
        await this.d.oauth.write(form.scope, name, oauth)
      } catch (e) {
        failures.push(errorText(e))
      }
    }
    const failed = failures.join('\n')
    await this.load()
    // A server that lacks its environment would only fail the test.
    if (failed) this.results = { ...this.results, [name]: { ok: false, text: failed } }
    else await this.act('test', { name, scope: form.scope })
    return true
  }

  /**
   * What a listed server has that /mcp add could not take: the environment or
   * headers and, for http and sse, the oauth client, as its mcp.json has them;
   * the error as text when the file cannot be read.
   */
  async readEdit(server: Pick<McpServer, 'name' | 'scope' | 'type'>): Promise<{ pairs: Pair[]; oauth: OAuthForm | null } | { error: string }> {
    try {
      const pairs = await this.d.pairs.read(server.scope, server.name, pairField(server.type))
      const oauth = reauthable(server) ? oauthFormOf(await this.d.oauth.read(server.scope, server.name)) : null
      return { pairs, oauth }
    } catch (e) {
      return { error: errorText(e) }
    }
  }

  /**
   * Replaces them, and the servers have changed for the omp that is running; else why not
   * ('' when nothing could be tried). The oauth block goes first: if it is refused, nothing was written.
   */
  async saveEdit(server: Pick<McpServer, 'name' | 'scope' | 'type'>, rows: Pair[], oauth: OAuthForm | null): Promise<{ saved: true } | { error: string }> {
    const field = pairField(server.type)
    if (this.busy || this.d.closed() || pairsProblem(rows, field) || (oauth && oauthProblem(oauth))) return { error: '' }
    this.busy = true
    try {
      if (oauth) await this.d.oauth.write(server.scope, server.name, oauthOf(oauth))
      await this.d.pairs.write(server.scope, server.name, field, pairsOf(rows), false)
      this.changed = true
      return { saved: true }
    } catch (e) {
      return { error: errorText(e) }
    } finally {
      this.busy = false
    }
  }

  /** omp is starting again: it has read the servers as they are. */
  started() {
    this.changed = false
  }

  /** Starts omp again on this conversation, when nothing runs, so the servers as listed are the ones it uses; endJobs: the user agreed to end the jobs running. */
  applyNow(endJobs = false) {
    if (!this.changed || this.d.reloading()) return
    this.open = false
    this.d.reload(endJobs)
  }
}

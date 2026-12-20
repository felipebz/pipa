import { modesOf } from './context'
import type { CommandOutputs } from './commandOutput'
import { addProblem, mcpActionCommand, mcpAddCommand, mcpWorked, nameable, parseMcpList, type McpAction, type McpAdd, type McpList, type McpServer } from './mcp'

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
  /** omp starts again on the session once the tab is free */
  reload: () => void
  /** that restart is asked for and waits */
  reloading: () => boolean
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
    if (this.busy || this.d.closed() || !nameable(server.name)) return null
    this.busy = true
    this.running = { name: server.name, action }
    try {
      const text = await this.d.outputs.text(mcpActionCommand(action, server))
      if (text == null) return null
      const result = { ok: mcpWorked(action, text), text }
      if (result.ok && (action === 'enable' || action === 'disable' || action === 'remove')) this.changed = true
      const { [server.name]: _gone, ...rest } = this.results
      this.results = action === 'remove' && result.ok ? rest : { ...this.results, [server.name]: result }
      return result
    } finally {
      this.running = null
      this.busy = false
      // A reauthorization goes on in the browser after omp answers; the list does not depend on it.
      void this.load()
    }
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
    await this.load()
    await this.act('test', { name: form.name.trim(), scope: form.scope })
    return true
  }

  /** omp is starting again: it has read the servers as they are. */
  started() {
    this.changed = false
  }

  /** Starts omp again on this conversation, when nothing runs, so the servers as listed are the ones it uses. */
  applyNow() {
    if (!this.changed || this.d.reloading()) return
    this.open = false
    this.d.reload()
  }
}

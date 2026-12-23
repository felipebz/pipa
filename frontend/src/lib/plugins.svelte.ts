import { errorText } from './bridge'
import { modesOf } from './context'
import { OmpScreen, type CommandResult, type ScreenDeps } from './ompScreen.svelte'
import {
  addedMarketplace,
  installable,
  installCommand,
  parseCatalog,
  parseInstalled,
  parseMarketplaces,
  pluginCommand,
  pluginWorked,
  type Catalog,
  type InstalledList,
  type InstalledPlugin,
  type MarketplaceAction,
  type MarketplaceList,
  type PluginAction,
  type PluginScope,
} from './plugins'

/** What the plugins state reads from its tab. */
export type PluginsDeps = ScreenDeps & {
  /** what `omp plugin list --json` prints in the tab's folder: no command of the session gives it */
  installed: () => Promise<string>
}

/** What the screen shows: what is installed, a marketplace's plugins, or the marketplaces. */
export type PluginsView = 'installed' | 'catalog' | 'marketplaces'

/** The keys the answers and the running command go by: an installed plugin in its scope, one of a catalog, a marketplace. */
export const installedKey = (p: Pick<InstalledPlugin, 'id' | 'scope'>) => `installed ${p.scope ?? 'npm'} ${p.id}`
export const catalogKey = (plugin: string, marketplace: string) => `catalog ${plugin}@${marketplace}`
export const marketplaceKey = (name: string) => `marketplace ${name}`

/**
 * The plugins of a tab, over omp's /marketplace and /plugins and its list of
 * what is installed. In the session that is open, a change reloads the skills
 * and the commands alone: a plugin's agents, hooks, tools and MCP servers are
 * read when omp starts, so `changed` says that they wait for it.
 */
export class PluginsState extends OmpScreen<PluginsDeps> {
  view = $state<PluginsView>('installed')
  /** the installed plugins, last read; null before the first reading */
  installed = $state.raw<InstalledList | null>(null)
  /** `/marketplace list`, last read; null before the first reading */
  marketplaces = $state.raw<MarketplaceList | null>(null)
  /** the marketplace whose plugins the catalog shows */
  marketplace = $state('')
  /** the plugins of each marketplace looked at since the screen opened */
  catalogs = $state.raw<Record<string, Catalog>>({})
  /** the last answer about a plugin or a marketplace, by key */
  results = $state.raw<Record<string, CommandResult>>({})
  /** what the command that runs is about, and what it does */
  running = $state<{ key: string; action: string } | null>(null)
  /** the answer to the last marketplace added */
  added = $state.raw<CommandResult | null>(null)
  /** counts the readings of what is installed: only the last one asked for shows */
  private reads = 0
  /** why omp could not list what is installed */
  unread = $state('')

  /** omp offers /marketplace and /plugins, and the tab can run them. */
  available(): boolean {
    const commands = this.d.commands()
    return !this.d.closed() && !!modesOf(commands, 'marketplace') && !!modesOf(commands, 'plugins')
  }

  show() {
    if (!this.available()) return
    this.open = true
    this.view = 'installed'
    this.results = {}
    this.added = null
    this.installed = null
    this.unread = ''
    this.marketplaces = null
    this.catalogs = {}
    void this.load()
  }

  /** Reads everything again. */
  async load() {
    if (this.d.closed() || this.loading) return
    this.loading = true
    this.catalogs = {}
    try {
      await Promise.all([this.readInstalled(), this.readMarketplaces()])
      if (this.view === 'catalog') await this.browse()
    } finally {
      this.loading = false
    }
  }

  private async readInstalled() {
    const read = ++this.reads
    let list: InstalledList | null = null
    let unread = ''
    try {
      list = parseInstalled(await this.d.installed())
    } catch (e) {
      unread = errorText(e)
    }
    if (read !== this.reads) return
    this.installed = list
    this.unread = unread
  }

  private async readMarketplaces() {
    const text = await this.d.outputs.text('/marketplace list')
    if (text == null) return
    this.marketplaces = parseMarketplaces(text)
    const names = this.marketplaces.marketplaces.map((m) => m.name)
    if (!names.includes(this.marketplace)) this.marketplace = names[0] ?? ''
  }

  go(view: PluginsView) {
    this.view = view
    if (view === 'catalog') void this.browse()
  }

  /** Reads the plugins of a marketplace, the one shown by default; each once, until something changes them. */
  async browse(name = this.marketplace) {
    this.marketplace = name
    if (!name || this.catalogs[name] || this.d.closed()) return
    const text = await this.d.outputs.text(`/marketplace discover ${name}`)
    if (text != null) this.catalogs = { ...this.catalogs, [name]: parseCatalog(text) }
  }

  /** Runs one command, and keeps omp's answer by its key. */
  private async run(key: string, action: Parameters<typeof pluginWorked>[0], line: string): Promise<CommandResult | null> {
    if (this.busy || this.d.closed()) return null
    this.busy = true
    this.running = { key, action }
    this.forget(key)
    try {
      const text = await this.d.outputs.text(line)
      if (text == null) return null
      const result = { ok: pluginWorked(action, text), text }
      this.results = { ...this.results, [key]: result }
      return result
    } finally {
      this.running = null
      this.busy = false
    }
  }

  private forget(key: string) {
    const { [key]: _gone, ...rest } = this.results
    this.results = rest
  }

  /** Turns an installed plugin on or off, brings it to the version of its catalog, or removes it, in its own scope. */
  async act(action: PluginAction, plugin: InstalledPlugin) {
    const result = await this.run(installedKey(plugin), action, pluginCommand(action, plugin))
    if (!result) return
    if (result.ok) this.changed = true
    // The row says the rest itself; the version it came to is only in omp's words.
    if (result.ok && action !== 'upgrade') this.forget(installedKey(plugin))
    await this.readInstalled()
  }

  toggle(plugin: InstalledPlugin) {
    return this.act(plugin.enabled ? 'disable' : 'enable', plugin)
  }

  /** Installs a plugin of a marketplace, in the scope the user chose; true when omp did. */
  async install(plugin: string, marketplace: string, scope: PluginScope): Promise<boolean> {
    if (!installable(plugin)) return false
    const result = await this.run(catalogKey(plugin, marketplace), 'install', installCommand(plugin, marketplace, scope))
    if (!result?.ok) return false
    this.changed = true
    await this.readInstalled()
    return true
  }

  /** Adds a marketplace, whose plugins show next; true when omp did. Nothing is installed. */
  async add(source: string): Promise<boolean> {
    const from = source.trim()
    if (!from) return false
    this.added = null
    const key = marketplaceKey('')
    const result = await this.run(key, 'add', `/marketplace add ${from}`)
    this.forget(key)
    this.added = result
    if (!result?.ok) return false
    await this.readMarketplaces()
    const name = addedMarketplace(result.text)
    if (this.marketplaces?.marketplaces.some((m) => m.name === name)) this.marketplace = name
    if (this.view === 'catalog') await this.browse()
    return true
  }

  /** Reads a marketplace's catalog again from its source, or removes it; what was installed from it stays. */
  async manage(action: MarketplaceAction, name: string) {
    const key = marketplaceKey(name)
    const result = await this.run(key, action, `/marketplace ${action} ${name}`)
    if (!result?.ok) return
    const { [name]: _gone, ...rest } = this.catalogs
    this.catalogs = rest
    if (action === 'remove') this.forget(key)
    await this.readMarketplaces()
    if (this.view === 'catalog') await this.browse()
  }
}

// The plugins screen speaks omp's /marketplace and /plugins, and reads what is
// installed from `omp plugin list --json`. What it prints is read here
// (slash-commands/builtin-marketplace.ts and cli/plugin-cli.ts in omp), and
// whatever is not in the form known comes back in `other`, to show as it came.

export type PluginScope = 'user' | 'project'

/** An installed plugin; one installed in both scopes is two. */
export interface InstalledPlugin {
  /** what omp's commands take: "name@marketplace", or the npm package */
  id: string
  name: string
  /** "" for one installed from npm */
  marketplace: string
  /** null for one installed from npm: omp turns it on and off everywhere */
  scope: PluginScope | null
  /** "" when omp does not say */
  version: string
  enabled: boolean
  /** the one of the project is used instead */
  shadowed: boolean
  description: string
}

export interface InstalledList {
  plugins: InstalledPlugin[]
  other: string[]
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

function npmPlugin(v: unknown): InstalledPlugin | null {
  if (!isRec(v) || !str(v.name)) return null
  const description = isRec(v.manifest) ? str(v.manifest.description) : ''
  return { id: str(v.name), name: str(v.name), marketplace: '', scope: null, version: str(v.version), enabled: v.enabled !== false, shadowed: false, description }
}

function marketplacePlugin(v: unknown): InstalledPlugin | null {
  if (!isRec(v) || (v.scope !== 'user' && v.scope !== 'project')) return null
  const id = str(v.id)
  const at = id.lastIndexOf('@')
  if (at < 1 || at === id.length - 1) return null
  const entry = Array.isArray(v.entries) && isRec(v.entries[0]) ? v.entries[0] : {}
  // omp writes `enabled` once it was turned on or off: without it, it is on.
  return { id, name: id.slice(0, at), marketplace: id.slice(at + 1), scope: v.scope, version: str(entry.version), enabled: entry.enabled !== false, shadowed: !!v.shadowedBy, description: '' }
}

/** Reads `omp plugin list --json`: the marketplaces' first, by name. */
export function parseInstalled(text: string): InstalledList {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    json = null
  }
  if (!isRec(json) || !Array.isArray(json.npm) || !Array.isArray(json.marketplace)) return { plugins: [], other: [text.trim()] }
  const list: InstalledList = { plugins: [], other: [] }
  const take = (items: unknown[], read: (v: unknown) => InstalledPlugin | null) => {
    const found: InstalledPlugin[] = []
    for (const item of items) {
      const p = read(item)
      if (p) found.push(p)
      else list.other.push(JSON.stringify(item))
    }
    list.plugins.push(...found.toSorted((a, b) => a.id.localeCompare(b.id) || (a.scope ?? '').localeCompare(b.scope ?? '')))
  }
  take(json.marketplace, marketplacePlugin)
  take(json.npm, npmPlugin)
  return list
}

export interface Marketplace {
  name: string
  /** where it came from, as it was added: owner/repo, a URL, a folder */
  source: string
}

export interface MarketplaceList {
  marketplaces: Marketplace[]
  other: string[]
}

/** Reads `/marketplace list`. */
export function parseMarketplaces(text: string): MarketplaceList {
  const lines = text.trimEnd().split(/\r?\n/)
  if (lines.length === 1 && lines[0] === 'No marketplaces configured.') return { marketplaces: [], other: [] }
  if (lines[0] !== 'Marketplaces:') return { marketplaces: [], other: [text.trim()] }
  const list: MarketplaceList = { marketplaces: [], other: [] }
  for (const line of lines.slice(1)) {
    const m = /^ {2}(\S+) {2}(\S.*)$/.exec(line)
    if (m) list.marketplaces.push({ name: m[1], source: m[2] })
    else if (line.trim()) list.other.push(line.trim())
  }
  return list
}

export interface CatalogPlugin {
  name: string
  /** "" when the catalog has none */
  version: string
  description: string
}

export interface Catalog {
  plugins: CatalogPlugin[]
  other: string[]
}

/**
 * Reads `/marketplace discover <marketplace>`: "  - name@version" and, under
 * it, the description. omp prints a description as the catalog has it, so its
 * next lines are not set in.
 */
export function parseCatalog(text: string): Catalog {
  const raw: Catalog = { plugins: [], other: [text.trim()] }
  const lines = text.trimEnd().split(/\r?\n/)
  if (lines.length === 1 && lines[0] === 'No plugins available in configured marketplaces') return { plugins: [], other: [] }
  if (lines[0] !== 'Available plugins:') return raw
  const plugins: CatalogPlugin[] = []
  /** the plugin above has a description, which goes on */
  let described = false
  for (const line of lines.slice(1)) {
    const head = /^ {2}- (\S.*)$/.exec(line)?.[1]
    const last = plugins.at(-1)
    if (head) {
      const at = head.lastIndexOf('@')
      plugins.push({ name: at > 0 ? head.slice(0, at) : head, version: at > 0 ? head.slice(at + 1) : '', description: '' })
      described = false
    } else if (last && (described || line.startsWith('      '))) {
      last.description = described ? `${last.description}\n${line.trim()}` : line.trim()
      described = true
    } else if (line.trim()) return raw
  }
  return { plugins, other: [] }
}

/** The names omp takes for a plugin and a marketplace (extensibility/plugins/marketplace/types.ts): no space, nothing its commands would read as an option. */
export const installable = (name: string): boolean => name.length <= 64 && /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(name)

/** The plugins whose name or description has every word of the query. */
export function searchCatalog(plugins: CatalogPlugin[], query: string): CatalogPlugin[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return plugins
  return plugins.filter((p) => {
    const text = `${p.name}\n${p.description}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
}

/** What the screen does to an installed plugin. */
export type PluginAction = 'enable' | 'disable' | 'upgrade' | 'uninstall'
/** What it does to a marketplace. */
export type MarketplaceAction = 'update' | 'remove'

/** The command for an action; the scope always goes, as omp refuses to guess it for a plugin in both. */
export function pluginCommand(action: PluginAction, p: Pick<InstalledPlugin, 'id' | 'scope'>): string {
  const verb = action === 'enable' || action === 'disable' ? `/plugins ${action}` : `/marketplace ${action}`
  return `${verb}${p.scope ? ` --scope ${p.scope}` : ''} ${p.id}`
}

export const installCommand = (plugin: string, marketplace: string, scope: PluginScope): string => `/marketplace install --scope ${scope} ${plugin}@${marketplace}`

const WORKED = {
  enable: /^Enabled /,
  disable: /^Disabled /,
  upgrade: /^Upgraded /,
  uninstall: /^Uninstalled /,
  install: /^Installed /,
  add: /^Added marketplace: /,
  update: /^Updated marketplace: /,
  remove: /^Removed marketplace: /,
}

/** Whether omp's answer to a command says it worked: everything else it prints is an error or a usage line. */
export const pluginWorked = (action: keyof typeof WORKED, text: string): boolean => WORKED[action].test(text)

/** The marketplace omp says it added: its catalog names it, not its source. */
export const addedMarketplace = (text: string): string => /^Added marketplace: (\S+)/.exec(text)?.[1] ?? ''

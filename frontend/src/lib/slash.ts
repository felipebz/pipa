/** Where a / command comes from, as omp's catalog (get_available_commands) says. */
export type SlashSource = 'builtin' | 'skill' | 'extension' | 'custom' | 'mcp_prompt' | 'file'

export interface SlashSubcommand {
  name: string
  description?: string
  usage?: string
}

/** A / command of omp's catalog; pipa's own (/btw) has no source. */
export interface SlashCommand {
  name: string
  source?: SlashSource
  aliases?: string[]
  description?: string
  input?: { hint?: string }
  subcommands?: SlashSubcommand[]
}

/** What the / list shows for the draft: the commands, or one command's subcommands. */
export type SlashList = { kind: 'commands'; items: SlashCommand[] } | { kind: 'subcommands'; command: SlashCommand; items: SlashSubcommand[] }

/**
 * How well a query matches: 0 a name (or alias) starting with it, 1 one
 * holding it, 2 the description holding it; null for no match.
 */
function rank(q: string, names: string[], description = ''): number | null {
  if (names.some((n) => n.toLowerCase().startsWith(q))) return 0
  if (names.some((n) => n.toLowerCase().includes(q))) return 1
  if (description.toLowerCase().includes(q)) return 2
  return null
}

/** The items matching q: by prefix first, then by a part of a name, then of the description; an exact name leads, the catalog's order otherwise. */
function ranked<T>(items: T[], q: string, names: (x: T) => string[], description: (x: T) => string | undefined): T[] {
  q = q.toLowerCase()
  const out: { item: T; r: number; i: number }[] = []
  items.forEach((item, i) => {
    const ns = names(item)
    const r = ns.some((n) => n.toLowerCase() === q) ? -1 : rank(q, ns, description(item))
    if (r !== null) out.push({ item, r, i })
  })
  return out.toSorted((a, b) => a.r - b.r || a.i - b.i).map((x) => x.item)
}

export function matchCommands(commands: SlashCommand[], q: string): SlashCommand[] {
  return ranked(commands, q, (c) => [c.name, ...(c.aliases ?? [])], (c) => c.description)
}

export function matchSubcommands(command: SlashCommand, q: string): SlashSubcommand[] {
  return ranked(command.subcommands ?? [], q, (s) => [s.name], (s) => s.description)
}

/** The command a typed name is, by its name or an alias, without case. */
export function findCommand(commands: SlashCommand[], name: string): SlashCommand | undefined {
  const n = name.toLowerCase()
  return commands.find((c) => c.name.toLowerCase() === n) ?? commands.find((c) => (c.aliases ?? []).some((a) => a.toLowerCase() === n))
}

/**
 * The list for a draft: "/" and a name being typed give the commands; a known
 * command with subcommands, a space and a word being typed give its
 * subcommands. Anything else (text before the /, more words) gives none.
 */
export function slashList(text: string, commands: SlashCommand[]): SlashList | null {
  const cmd = /^\/(\S*)$/.exec(text)
  if (cmd) {
    const items = matchCommands(commands, cmd[1])
    return items.length ? { kind: 'commands', items } : null
  }
  const sub = /^\/(\S+) (\S*)$/.exec(text)
  if (!sub) return null
  const command = findCommand(commands, sub[1])
  if (!command?.subcommands?.length) return null
  const items = matchSubcommands(command, sub[2])
  return items.length ? { kind: 'subcommands', command, items } : null
}

/** The draft a choice completes to: the command or subcommand, and a space for what follows. */
export function completion(list: SlashList, i: number): string {
  if (list.kind === 'commands') return `/${list.items[i].name} `
  return `/${list.command.name} ${list.items[i].name} `
}

/** The command's input hint while its argument is still empty ("/name " and nothing after). */
export function argumentHint(text: string, commands: SlashCommand[]): string | null {
  const m = /^\/(\S+) +$/.exec(text)
  return (m && findCommand(commands, m[1])?.input?.hint) || null
}

/** A description cut at its `code` spans, which show as inline code; no other Markdown. */
export function codeParts(text: string): { text: string; code: boolean }[] {
  return text.split(/`([^`\n]+)`/).flatMap((s, i) => (s ? [{ text: s, code: i % 2 === 1 }] : []))
}

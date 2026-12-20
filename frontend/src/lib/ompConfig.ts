import type { ConfigEntry } from '../../bindings/github.com/felipebz/pipa/internal/agent'

// The settings screen of omp's own settings: everything about a key (its type,
// its choices, its words) comes from omp; nothing here lists keys or types.

export type Editor = 'switch' | 'number' | 'select' | 'text' | 'json'

/** The control a key gets by its type: what is not simple (a list, an object) is JSON in a box. */
export function editorOf(e: Pick<ConfigEntry, 'type' | 'options'>): Editor {
  switch (e.type) {
    case 'boolean':
      return 'switch'
    case 'number':
      return 'number'
    case 'enum':
      return e.options?.length ? 'select' : 'text'
    case 'string':
      return 'text'
    default:
      return 'json'
  }
}

/** The value the screen shows for a scope: the layer's own where it sets the key, else the effective one. */
export function shownValue(e: Pick<ConfigEntry, 'set' | 'layer' | 'value' | 'hasValue'>): unknown {
  if (e.set) return e.layer
  return e.hasValue ? e.value : undefined
}

/** What goes in a field for a value: text as it is, anything else as JSON. */
export function fieldText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value)
}

export type JsonProblem = 'invalid' | 'notArray' | 'notObject'

/** Whether a box's text may be written for a key of this type: it parses, and is the shape the type says. */
export function jsonProblem(text: string, type: string): JsonProblem | null {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return 'invalid'
  }
  if (type === 'array' && !Array.isArray(v)) return 'notArray'
  if (type === 'record' && (v === null || typeof v !== 'object' || Array.isArray(v))) return 'notObject'
  return null
}

export const isNumber = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text))

/** The text `omp config set` takes for a JSON box: the value on one line, as omp parses it. */
export const jsonArg = (text: string): string => JSON.stringify(JSON.parse(text))

export interface ConfigGroup {
  /** the key's part before its first dot; "" for the general group, the keys without one */
  prefix: string
  entries: ConfigEntry[]
}

/** Entries that match a search of their id or description, grouped by the prefix of the id; the keys without one come first, as the general group, and the others in the order omp lists them. */
export function groupConfig(entries: ConfigEntry[], query = ''): ConfigGroup[] {
  const q = query.trim().toLowerCase()
  const groups = new Map<string, ConfigGroup>()
  for (const e of entries) {
    if (q && !e.id.toLowerCase().includes(q) && !e.description.toLowerCase().includes(q)) continue
    const dot = e.id.indexOf('.')
    const prefix = dot > 0 ? e.id.slice(0, dot) : ''
    const g = groups.get(prefix) ?? { prefix, entries: [] }
    g.entries.push(e)
    groups.set(prefix, g)
  }
  return [...groups.values()].sort((a, b) => Number(!!a.prefix) - Number(!!b.prefix))
}

/** A key's name within its group: the id without the prefix and its dot. */
export const keyName = (id: string, prefix: string): string => (prefix && id.startsWith(prefix + '.') ? id.slice(prefix.length + 1) : id)

/** What a list or an object holds, for the one-line summary where its box is closed. */
export type Summary = { kind: 'unset' } | { kind: 'empty' } | { kind: 'items'; n: number } | { kind: 'keys'; n: number } | { kind: 'value'; text: string }

export function summarize(value: unknown): Summary {
  if (value === undefined || value === null) return { kind: 'unset' }
  if (Array.isArray(value)) return value.length ? { kind: 'items', n: value.length } : { kind: 'empty' }
  if (typeof value === 'object') {
    const n = Object.keys(value).length
    return n ? { kind: 'keys', n } : { kind: 'empty' }
  }
  return { kind: 'value', text: String(value) }
}

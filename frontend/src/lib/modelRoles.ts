import type { ModelInfo, ModelRoles } from '../../bindings/github.com/felipebz/pipa/internal/agent'

// Which model each of omp's roles runs on. A role's value is a model
// ("provider/id"), with ":level" for its reasoning; or what pipa only shows: a
// list to fall back on, another role ("@slow"), a pattern, a model that left the catalog.

/** What is needed of a model to tell it in a role's value: omp's catalog and the model picker both give it. */
export type RoleModel = Pick<ModelInfo, 'selector' | 'name' | 'thinking'>

/** modelRoles of one layer, as written */
export type RoleValues = Record<string, unknown>

/** A role a model holds, as get_model_picker says; auto: omp chose the model, no value is set. */
export interface HeldRole {
  role: string
  label?: string
  auto?: boolean
}

/** A row of a list of models: get_model_picker's, or one made from the catalog. */
export interface ModelRow {
  provider: string
  id: string
  name?: string
  /** the quick role the row applies */
  role?: string
  roles?: HeldRole[]
  thinking?: string[] | null
  thinkingLevel?: string
  overContext?: boolean
  current?: boolean
}

export const selectorOf = (m: { provider: string; id: string }): string => `${m.provider}/${m.id}`

/** A role's value as text; '' when it sets none: omp chooses. */
export function roleText(value: unknown): string {
  if (typeof value === 'string') return value
  return Array.isArray(value) ? value.join(', ') : ''
}

/**
 * The model and the level of a value, the level '' for the model's own default;
 * null when it is not one model of the list. Ids have ":" in them
 * ("x/y:batch"), so the value is matched against the models, never cut.
 */
export function splitRole<M extends RoleModel>(value: unknown, models: M[]): { model: M; level: string } | null {
  if (typeof value !== 'string') return null
  const whole = models.find((m) => m.selector === value)
  if (whole) return { model: whole, level: '' }
  for (const m of models) {
    if (!value.startsWith(`${m.selector}:`)) continue
    const level = value.slice(m.selector.length + 1)
    if (m.thinking?.includes(level)) return { model: m, level }
  }
  return null
}

export const joinRole = (selector: string, level: string): string => (level ? `${selector}:${level}` : selector)

/** The other roles that run on the model role has now, whatever their levels. */
export function sharing(values: RoleValues, role: string, models: RoleModel[]): string[] {
  const now = splitRole(values[role], models)?.model.selector
  if (!now) return []
  return Object.keys(values).filter((r) => r !== role && splitRole(values[r], models)?.model.selector === now).sort()
}

/**
 * The new values of roles that go to model. Each keeps its own level; one the
 * model does not take is dropped for the model's default, and told in lost.
 */
export function switchRoles(values: RoleValues, roles: string[], model: RoleModel, models: RoleModel[]): { values: Record<string, string>; lost: { role: string; level: string }[] } {
  const next: Record<string, string> = {}
  const lost: { role: string; level: string }[] = []
  for (const role of roles) {
    const level = splitRole(values[role], models)?.level ?? ''
    const kept = !level || !!model.thinking?.includes(level)
    if (!kept) lost.push({ role, level })
    next[role] = joinRole(model.selector, kept ? level : '')
  }
  return { values: next, lost }
}

/** A role something else may follow, with the model it has, when known. */
export interface RoleChoice {
  role: string
  model?: Pick<RoleModel, 'selector' | 'name'>
}

/** The role a value names ("@smol"), and the level after it; null when it is not one. */
export function followed(value: unknown): { role: string; level: string } | null {
  const m = typeof value === 'string' ? /^@([a-zA-Z][\w-]*)(?::(\w+))?$/.exec(value) : null
  return m && { role: m[1], level: m[2] ?? '' }
}

/** The roles to list, the default first: those set, and those omp showed. */
export function roleNames(...sets: Iterable<string>[]): string[] {
  const names = new Set(sets.flatMap((s) => [...s]))
  names.delete('default')
  return ['default', ...[...names].sort()]
}

/** The picker's rows as models to match a value with. */
export const rowModels = (rows: ModelRow[]): RoleModel[] => rows.map((r) => ({ selector: selectorOf(r), name: r.name || r.id, thinking: r.thinking ?? null }))

/**
 * The models with the levels the tab's omp shows for them too: those of the
 * catalog lack "auto" and "off", which a role's value may have.
 */
export function withLevels<M extends RoleModel>(models: M[], rows: ModelRow[]): M[] {
  const shown = new Map(rows.map((r) => [selectorOf(r), r.thinking]))
  return models.map((m) => {
    const levels = shown.get(m.selector)
    return levels?.length ? { ...m, thinking: [...new Set([...levels, ...(m.thinking ?? [])])] } : m
  })
}

/** A name omp takes for a role of one's own: its model hub has the same rule. */
export const isRoleName = (name: string): boolean => /^[a-zA-Z][\w-]*$/.test(name)

/** The model new conversations start with. */
export interface StartModel {
  selector: string
  name: string
  /** the folder's project sets it, over the profile's */
  project: boolean
  /** nothing sets it: omp chooses */
  auto: boolean
}

/**
 * The model a new conversation in the folder starts with, from the
 * configuration; what it alone does not say (a list to fall back on, no value)
 * is the model omp shows with the default role. Without a value omp shows
 * none, and chooses only as the conversation starts: the selector is ''.
 */
export function startModel(roles: ModelRoles, rows: ModelRow[]): StartModel {
  const project = roleText(roles.project?.default) !== ''
  const value = project ? roles.project?.default : roles.profile?.default
  const text = roleText(value)
  const held = rows.find((r) => r.roles?.some((x) => x.role === 'default'))
  const model = splitRole(value, rowModels(rows))?.model ?? (held && { selector: selectorOf(held), name: held.name || held.id })
  return { selector: model?.selector ?? text, name: model?.name ?? text, project, auto: !text }
}

/** The models with every word of the search in their name or selector. */
export function findModels<M extends RoleModel>(models: M[], query: string): M[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return words.length ? models.filter((m) => words.every((w) => `${m.name} ${m.selector}`.toLowerCase().includes(w))) : models
}

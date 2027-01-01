// omp's advisor: a second model that reviews each turn and injects notes.
// What get_state says of it, what /advisor answers, and the notes it leaves.

/** Where an advisor stands, as omp reports it. */
export type AdvisorStatus = 'running' | 'paused' | 'quota_exhausted' | 'error' | 'no_model'

/** One configured advisor; model ("provider/id") only when a runtime is attached. */
export interface AdvisorEntry {
  name: string
  status: AdvisorStatus | string
  model?: string
  /** a review of its is queued or running; an omp before 19.9.2 never says so */
  reviewing?: boolean
}

/** get_state's account of the advisors. */
export interface AdvisorOverview {
  /** this omp has an advisor (an older one says nothing) */
  supported: boolean
  /** the setting is on for the session, even when no model resolved */
  enabled: boolean
  advisors: AdvisorEntry[]
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

/** The advisors of a get_state. */
export function advisorOverview(state: any): AdvisorOverview {
  const supported = typeof state?.advisorEnabled === 'boolean'
  const list: unknown[] = Array.isArray(state?.advisors) ? state.advisors : []
  const advisors: AdvisorEntry[] = []
  for (const a of list as any[]) {
    const name = str(a?.name)
    if (!name) continue
    const m = a?.model
    const model = m && typeof m === 'object' && str(m.provider) && str(m.id) ? `${m.provider}/${m.id}` : str(m)
    advisors.push({ name, status: str(a?.status) ?? 'running', ...(model ? { model } : {}), ...(a.reviewing === true ? { reviewing: true } : {}) })
  }
  return { supported, enabled: state?.advisorEnabled === true, advisors }
}

/** The first advisor that cannot review now: it failed, hit its quota, or has no model. */
export function advisorProblem(o: AdvisorOverview): AdvisorEntry | undefined {
  return o.advisors.find((a) => a.status === 'error' || a.status === 'quota_exhausted' || a.status === 'no_model')
}

/** On, but not reviewing as it should: an advisor in trouble, or none with a model. */
export function advisorTrouble(o: AdvisorOverview): boolean {
  return o.enabled && (lacksModel(o) || !!advisorProblem(o))
}

/** On, but with nothing to review with: no advisor, or one without a model. */
export function lacksModel(o: AdvisorOverview): boolean {
  return o.enabled && (o.advisors.length === 0 || o.advisors.some((a) => a.status === 'no_model'))
}

/** What omp's /advisor on and off say, told apart. */
export type AdvisorReply = 'warning' | 'enabled' | 'no_model' | 'disabled'

/** The kind of a /advisor on|off output, or null when it is not one of its own. */
export function advisorReply(text: string): AdvisorReply | null {
  const s = text.trim()
  if (s === 'Advisor enabled.') return 'enabled'
  if (s === 'Advisor disabled.') return 'disabled'
  if (/^Advisor setting enabled, but no model is assigned to the 'advisor' role\.?$/.test(s)) return 'no_model'
  // The warnings of WATCHDOG.yml come first, as one line.
  if (/^WATCHDOG\.ya?ml: /.test(s)) return 'warning'
  return null
}

/** The warning of a WATCHDOG.yml, without its prefix. */
export function watchdogWarning(text: string): string {
  return text.trim().replace(/^WATCHDOG\.ya?ml: /, '')
}

/**
 * The cost an advisor session has run up, in dollars, from /advisor status:
 * the "Spend:" line of one advisor, or the "Totals:" of several. Null when it
 * says none (off, no model).
 */
export function advisorCost(text: string): number | null {
  if (!/Spend:|Totals:/.test(text)) return null
  const all = [...text.matchAll(/\$(\d+(?:\.\d+)?)/g)]
  const last = all.at(-1)
  return last ? Number(last[1]) : null
}

/** How serious a note is; none is a nit. */
export type AdvisorSeverity = 'nit' | 'concern' | 'blocker'

/** One note an advisor left for the agent. */
export interface AdvisorNote {
  note: string
  severity?: AdvisorSeverity
  /** which advisor, when it is not the default one */
  advisor?: string
  turn?: number
  /** how many turns before this card the note was made, when it came late */
  turnsAgo?: number
}

const SEVERITIES: readonly string[] = ['nit', 'concern', 'blocker']

/**
 * The notes of an advisor message (a custom message of type "advisor" whose
 * details carry them), or undefined for any other message or one with none
 * to show.
 */
export function advisorNotes(m: any): AdvisorNote[] | undefined {
  if (m?.role !== 'custom' || m.customType !== 'advisor') return undefined
  const raw = m.details?.notes
  if (!Array.isArray(raw)) return undefined
  const notes: AdvisorNote[] = []
  for (const n of raw) {
    const note = typeof n?.note === 'string' ? n.note.trim() : ''
    if (!note) continue
    const out: AdvisorNote = { note }
    if (SEVERITIES.includes(n.severity)) out.severity = n.severity
    if (str(n.advisor)) out.advisor = n.advisor
    if (typeof n.turn === 'number') out.turn = n.turn
    if (typeof n.turnsAgo === 'number' && n.turnsAgo > 0) out.turnsAgo = n.turnsAgo
    notes.push(out)
  }
  return notes.length ? notes : undefined
}

/**
 * The WATCHDOG.yml a warning names: omp's warnings start with the file's
 * absolute path and a colon. A path with a space in it is not found; the
 * warning then has no file to open.
 */
export function watchdogFile(warning: string): string | undefined {
  return /(?<![^\s("'])((?:[A-Za-z]:[\\/]|\/)[^\s;]*?WATCHDOG\.ya?ml)(?=:)/.exec(warning)?.[1]
}

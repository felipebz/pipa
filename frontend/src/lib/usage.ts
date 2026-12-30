// /usage as omp gives it: the text of the command, read into providers,
// accounts and limits; the saved resets /usage reset lists; and the state
// get_state gives while the account in use is past its limit.

import { i18n, t, tn } from './i18n.svelte'
import { stamp } from './format'

/** One limit of one account, as a row of /usage. */
export interface UsageLimit {
  title: string
  /** the window omp names beside the title ("5 hours", "Monthly"), when it names one */
  window?: string
  account: string
  /** the amount as omp writes it: "83.00% used (17.0% left)", "$12.50 left" */
  amount: string
  /** used share, 0 to 1, when the text gives one */
  fraction?: number
  /** the account the tab's session uses */
  inUse: boolean
  /** when the window resets, from the moment the text came: "resets" or the provider's word, and the wait as omp writes it ("2h") */
  reset?: { label: string; left: string; ms: number; unit: DurationUnit }
  /** the share of the usage by model, in percent */
  models: { name: string; percent: number }[]
  notes: string[]
}

/** An account's saved rate-limit resets, as the report mentions them. */
export interface UsageResets {
  account: string
  text: string
  details: string[]
}

/** What the report says of an account as a whole ("12.5 credits · paying for requests"), as omp writes it. */
export interface UsageInfo {
  account: string
  text: string
}

export interface UsageProvider {
  name: string
  /** models whose usage this provider reports */
  models: string[]
  notes: string[]
  limits: UsageLimit[]
  /** accounts that report no limits */
  empty: string[]
  resets: UsageResets[]
  info: UsageInfo[]
}

/**
 * /usage's report: providers and their limits; "local" when no provider
 * reports usage and omp gave the session's tokens instead; or the text as it
 * came when it is not the format below.
 */
export type UsageReport =
  | { kind: 'providers'; age?: string; providers: UsageProvider[]; extra: string[] }
  | { kind: 'local' }
  | { kind: 'raw'; raw: string }

type DurationUnit = 's' | 'm' | 'h' | 'd'
const UNIT_MS: Record<DurationUnit, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }

// omp's renderUsageReports (slash-commands/helpers/usage-report.ts), in a code fence:
//   Usage (3m ago)
//                                                        blank line between providers
//   Anthropic                                            provider, by its display name
//     Models with usage data                             optional, with the models indented below
//       anthropic/claude-opus-5
//     Limits are shared with claude.ai.                  provider notes
//   - first@example.test: 12.5 credits                   about the account: nothing indented below, as a limit has
//   - first@example.test: 1 saved rate-limit reset — available — /usage reset to spend
//     soonest expires in 12d (2026-12-30)
//   - Session — 5 hours                                  a limit: title — window
//     first@example.test: 83.00% used (17.0% left)  ← in use by this session
//     [████████████████████░░░░] 83%                     the bar; no percent for allowances, dots when unknown
//     resets in 2h                                       or the provider's word: "renews in 9d"
//     Share of usage by model:
//       claude-opus-5: 70%
//     Extra usage on                                     the limit's notes, joined by " • "
//   - second@example.test: no limits reported
// After the fence, lines such as "Session spend" may follow.
const HEAD = /^Usage(?: \((\d+[smhd]) ago\))?$/
const NO_LIMITS = /^- (.+): no limits reported$/
const RESETS = /^- (.+): (\d+ saved rate-limit resets? — .+) — \/usage reset to spend$/
const ACCOUNT = /^ {2}(.*): ((?:unknown|\$?[\d.,]+).*?)( {2}← in use by this session)?$/
const BAR = /^ {2}\[([█░·]*)\](?: (\d+)%)?$/
const RESET = /^ {2}(.+) in (\d+)([smhd])$/
const MODEL = /^ {4}(.+): (\d+(?:\.\d+)?)%$/
const USED = /^(\d+(?:\.\d+)?)% used/

/** Reads /usage's output; any line it does not expect gives the raw text back. */
export function parseUsageReport(text: string): UsageReport {
  const raw: UsageReport = { kind: 'raw', raw: text }
  const all = text.replaceAll('\r', '').trim()
  if (/^Usage\nInput tokens: \d+/.test(all)) return { kind: 'local' }
  if (!all.startsWith('```\n')) return raw
  const end = all.indexOf('\n```', 4)
  if (end < 0) return raw
  const lines = all.slice(4, end).split('\n')
  const extra = all
    .slice(end + 4)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const head = HEAD.exec(lines[0] ?? '')
  if (!head) return raw

  const providers: UsageProvider[] = []
  let provider: UsageProvider | null = null
  /** the limit being read, with its first line and the lines of it read so far */
  let limit: { row: UsageLimit; body: string; account: boolean; bar: boolean; models: boolean } | null = null
  /** the "account: text" lines of the provider */
  let about: string[] = []
  let resets: UsageResets | null = null
  let inModelList = false
  // A limit ends complete: its account line and its bar both came. With nothing below it, a line
  // "account: text" was not a limit, but something omp says of the account.
  const close = () => {
    if (limit && !limit.account && limit.body.includes(': ')) {
      provider!.limits.pop()
      about.push(limit.body)
    } else if (limit && (!limit.account || !limit.bar)) return false
    limit = null
    resets = null
    return true
  }

  for (const line of lines.slice(1)) {
    if (!line.trim()) continue
    if (!line.startsWith(' ') && !line.startsWith('- ')) {
      if (!close()) return raw
      if (provider) provider.info = aboutAccounts(provider, about)
      about = []
      provider = { name: line, models: [], notes: [], limits: [], empty: [], resets: [], info: [] }
      providers.push(provider)
      inModelList = false
      continue
    }
    if (!provider) return raw
    if (line.startsWith('- ')) {
      if (!close()) return raw
      inModelList = false
      const none = NO_LIMITS.exec(line)
      const banked = RESETS.exec(line)
      if (none) provider.empty.push(none[1])
      else if (banked) {
        resets = { account: banked[1], text: banked[2], details: [] }
        provider.resets.push(resets)
      } else {
        const body = line.slice(2)
        const dash = body.indexOf(' — ')
        const row: UsageLimit = {
          title: dash < 0 ? body : body.slice(0, dash),
          window: dash < 0 ? undefined : body.slice(dash + 3),
          account: '',
          amount: '',
          inUse: false,
          models: [],
          notes: [],
        }
        provider.limits.push(row)
        limit = { row, body, account: false, bar: false, models: false }
      }
      continue
    }
    if (limit) {
      const l = limit.row
      if (!limit.account) {
        const m = ACCOUNT.exec(line)
        if (!m) return raw
        l.account = m[1]
        l.amount = m[2]
        l.inUse = !!m[3]
        limit.account = true
        continue
      }
      if (!limit.bar) {
        const m = BAR.exec(line)
        if (!m) return raw
        l.fraction = barFraction(m[1], m[2], l.amount)
        limit.bar = true
        continue
      }
      if (limit.models) {
        const m = MODEL.exec(line)
        if (m) {
          l.models.push({ name: m[1], percent: Number(m[2]) })
          continue
        }
        limit.models = false
      }
      const reset = !l.reset && !l.models.length && !l.notes.length ? RESET.exec(line) : null
      if (reset) {
        const unit = reset[3] as DurationUnit
        l.reset = { label: reset[1], left: reset[2] + unit, ms: Number(reset[2]) * UNIT_MS[unit], unit }
      } else if (line === '  Share of usage by model:') limit.models = true
      else if (line.startsWith('  ') && !line.startsWith('   ')) l.notes.push(...line.trim().split(' • '))
      else return raw
      continue
    }
    if (resets) {
      if (!line.startsWith('  ') || line.startsWith('   ')) return raw
      resets.details.push(line.trim())
      continue
    }
    // The provider's own lines, before its accounts.
    if (line === '  Models with usage data') inModelList = true
    else if (inModelList && line.startsWith('    ') && line.trim()) provider.models.push(line.trim())
    else if (line.startsWith('  ') && !line.startsWith('   ')) {
      inModelList = false
      provider.notes.push(line.trim())
    } else return raw
  }
  if (!close() || !provider) return raw
  provider.info = aboutAccounts(provider, about)
  return { kind: 'providers', age: head[1], providers, extra }
}

/**
 * Splits "account: text" lines. An account's name may have a ": " of its own
 * ("first@example.test · plan: plus"): the names the provider's other lines give
 * decide where it ends, and without one, the last ": ".
 */
function aboutAccounts(p: UsageProvider, lines: readonly string[]): UsageInfo[] {
  const names = [...p.limits.map((l) => l.account), ...p.empty, ...p.resets.map((r) => r.account)].sort((a, b) => b.length - a.length)
  return lines.map((line) => {
    const end = names.find((n) => line.startsWith(`${n}: `))?.length ?? line.lastIndexOf(': ')
    return { account: line.slice(0, end), text: line.slice(end + 2) }
  })
}

/** What a provider reports of one account, with whether the session uses it. */
export interface UsageAccount {
  account: string
  inUse: boolean
  info: string[]
  limits: UsageLimit[]
  /** the report says the account has no limits */
  empty: boolean
}

/** A provider's accounts, each named once: those with limits, in the report's order, then the others. */
export function byAccount(p: Pick<UsageProvider, 'limits' | 'empty' | 'info'>): UsageAccount[] {
  const groups = new Map<string, UsageAccount>()
  const of = (account: string) => {
    let g = groups.get(account)
    if (!g) {
      g = { account, inUse: false, info: [], limits: [], empty: false }
      groups.set(account, g)
    }
    return g
  }
  for (const l of p.limits) {
    const g = of(l.account)
    g.limits.push(l)
    g.inUse ||= l.inUse
  }
  for (const a of p.empty) of(a).empty = true
  for (const i of p.info) of(i.account).info.push(i.text)
  return [...groups.values()]
}

/** A limit's amount when it says more than its percent: "$12.50 left", not "83.00% used (17.0% left)". */
export function amountNote(l: UsageLimit): string | undefined {
  return l.fraction !== undefined && /^[\d.]+% used \([\d.]+% (?:left|remaining)\)$/.test(l.amount) ? undefined : l.amount
}

/** The used share a bar shows: its percent, else the amount's "N% used", else its filled cells; none for a dotted bar. */
function barFraction(cells: string, percent: string | undefined, amount: string): number | undefined {
  if (percent) return Number(percent) / 100
  const used = USED.exec(amount)
  if (used) return Number(used[1]) / 100
  if (!cells || cells.includes('·')) return undefined
  return [...cells].filter((c) => c === '█').length / [...cells].length
}

/**
 * Whether a report's provider section is a login provider. The report names
 * providers by their connected name ("OpenAI Codex"), the login list by
 * their sign-in name ("ChatGPT Plus/Pro (Codex Subscription)") and id
 * ("openai-codex"): the connected name is mostly the id in words.
 */
export function sameProvider(section: string, login: { id: string; name: string }): boolean {
  const s = section.toLowerCase()
  const name = login.name.toLowerCase()
  return s === name || s.replace(/[\s.]+/g, '-') === login.id || name.startsWith(`${s} (`)
}

/** One saved reset of an account, as /usage reset lists it from omp 19.8.10 on. */
export interface ResetCredit {
  /** what `<target>:<id>` spends, in omp's own letter case */
  id: string
  title?: string
  /** the limits it clears, as omp joins them ("Claude 5h + Claude weekly"); Codex does not say */
  clears?: string
  usable: boolean
  /** why it is not usable now, in omp's words */
  reason?: string
  /** the one Claude spends next: omp refuses its others */
  next: boolean
  /** how many are left, when omp says: not for a single one */
  left?: number
  expires?: string
}

/** An account /usage reset lists, with the target that spends one of its resets. */
export interface ResetAccount {
  label: string
  provider: string
  /** `<provider>/<credential id>`, what /usage reset takes */
  target: string
  saved: number
  usable: number
  /** what omp says of its resets: expiry, why none is usable */
  detail: string
  /** why none is usable, out of the detail */
  reason?: string
  active: boolean
  /** its resets one by one; empty when omp does not list them, or not in a form known here */
  credits: ResetCredit[]
}

// omp's formatResetUsageAccountLine and formatResetCreditLine (slash-commands/helpers/reset-usage.ts):
//   - first@example.test [Anthropic · anthropic/3]: 1 saved, 1 usable now, expires 2026-12-30T00:00:00Z (active)
//       launch-2610 “Fable reset” · clears Claude Fable weekly · usable now, offered next · expires 2026-12-30T00:00:00Z
//       full-2612 “Full reset” · clears Claude 5h + Claude weekly · not usable now (unavailable, launch-2610 is offered first) · 2 left
//   - third@example.test [OpenAI Codex · openai-codex/12]: unavailable (error)
const RESET_ROW = /^- (.+) \[(.+) · ([\w.-]+\/\d+)\]: (.+?)( \(active\))?$/
const COUNTS = /^(\d+) saved, (\d+) usable now(?:[^(]*\((.+)\))?/
const CREDIT = /^ {4}(\S+)(?: “(.*)”)?(?: · clears (.+?))? · (?:usable now|not usable now \((.*)\))(, offered next)?(?: · (\d+) left)?(?: · expires (.+))?$/

function resetCredit(line: string): ResetCredit | null {
  const m = CREDIT.exec(line)
  if (!m) return null
  return {
    id: m[1],
    title: m[2]?.trim() || undefined,
    clears: m[3],
    usable: m[4] === undefined,
    reason: m[4] || undefined,
    next: !!m[5],
    left: m[6] === undefined ? undefined : Number(m[6]),
    expires: m[7],
  }
}

/** Reads /usage reset's listing; null when it is not that listing. */
export function parseResetList(text: string): ResetAccount[] | null {
  const lines = text.replaceAll('\r', '').trim().split('\n')
  if (lines[0] !== 'Saved rate-limit resets:') return null
  const out: ResetAccount[] = []
  /** the account whose resets the next lines list */
  let account: ResetAccount | null = null
  for (const line of lines.slice(1)) {
    if (line.startsWith('- ')) {
      const m = RESET_ROW.exec(line)
      if (!m) return null
      const counts = COUNTS.exec(m[4])
      account = {
        label: m[1],
        provider: m[2],
        target: m[3],
        saved: counts ? Number(counts[1]) : 0,
        usable: counts ? Number(counts[2]) : 0,
        detail: m[4],
        reason: counts?.[3],
        active: !!m[5],
        credits: [],
      }
      out.push(account)
    } else if (!line.trim()) account = null
    else if (account) {
      const credit = resetCredit(line)
      if (credit) account.credits.push(credit)
      else {
        // Some of its resets cannot be told apart: the account goes without any, as with an older omp.
        account.credits = []
        account = null
      }
    }
  }
  return out
}

/** Until when a reset is kept, in local time; as omp gives it when it is not a date. */
export function resetExpiry(expires: string): string {
  const ms = Date.parse(expires)
  return t('usage.expires', { when: Number.isNaN(ms) ? expires : stamp(ms) })
}

/** What omp says of an account's resets, in the app's language; its reasons stay in its words, as does a line not known here. */
export function resetSummary(a: ResetAccount): string {
  const failed = /^unavailable \((.+)\)$/.exec(a.detail)
  if (failed) return t('usage.resetsFailed', { reason: failed[1] })
  const known = /^\d+ saved, \d+ usable now(?:, expires (\S+))?(?: \((.+)\))?$/.exec(a.detail)
  if (!known) return a.detail
  const parts = a.saved ? [tn('usage.saved', a.saved), a.usable ? tn('usage.usable', a.usable) : t('usage.noneUsable')] : [t('usage.noneSaved')]
  if (known[1]) parts.push(resetExpiry(known[1]))
  return parts.join(', ') + (known[2] ? ` (${known[2]})` : '')
}

/** Why omp would refuse to spend this reset now, in its own words when it gives them; null when it can be spent. */
export function resetBlocked(a: ResetAccount, c: ResetCredit): string | null {
  const offered = c.next || !a.target.startsWith('anthropic/')
  if (a.usable > 0 && c.usable && offered) return null
  // A bare "unavailable" says nothing the account's reason ("blocked by Claude weekly") does not say better.
  const own = c.reason && !/^(un)?available$/.test(c.reason) ? c.reason : undefined
  return own ?? a.reason ?? t(offered ? 'usage.notUsable' : 'usage.notOffered')
}

/** Spent or past its date: omp still lists it, but there is nothing left to choose. */
export const resetGone = (c: ResetCredit): boolean => c.reason === 'redeemed' || c.reason === 'expired'

/**
 * The limits a reset clears that have a name: omp gives the others as raw ids
 * ("anthropic:reset:seven_day_oauth_apps"), kept only when there is nothing else.
 */
export function namedLimits(clears: string): string {
  const named = clears.split(' + ').filter((l) => !/^\S+:\S+$/.test(l))
  return named.length ? named.join(' + ') : clears
}

/** The state of the account in use past its limit, as get_state gives it. */
export type UsageLimitState =
  | { stage: 'low_priority'; resetsAtSec: number; allowanceLeftPercent?: number }
  | { stage: 'wrap_up'; extraUsage: boolean; resetsAtSec?: number }

/** get_state's usageLimit when it has the shape above. */
export function usageLimitOf(v: unknown): UsageLimitState | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const at = typeof o.resetsAtSec === 'number' ? o.resetsAtSec : undefined
  if (o.stage === 'low_priority' && at !== undefined) {
    return { stage: 'low_priority', resetsAtSec: at, allowanceLeftPercent: typeof o.allowanceLeftPercent === 'number' ? o.allowanceLeftPercent : undefined }
  }
  if (o.stage === 'wrap_up') return { stage: 'wrap_up', extraUsage: o.extraUsage === true, resetsAtSec: at }
  return null
}

/** The header's word for a limit state: "Limit reached, low priority until 15:40 · 62% allowance left". */
export function limitText(s: UsageLimitState, now = new Date()): string {
  const until = s.resetsAtSec !== undefined ? stamp(s.resetsAtSec * 1000, now) : undefined
  if (s.stage === 'low_priority') {
    const head = t('usage.lowPriority', { until: until ?? '' })
    return s.allowanceLeftPercent !== undefined ? `${head} · ${t('usage.allowanceLeft', { pct: s.allowanceLeftPercent })}` : head
  }
  const head = until ? t('usage.wrapUpUntil', { until }) : t('usage.wrapUp')
  return s.extraUsage ? `${head} · ${t('usage.extraUsage')}` : head
}

/**
 * When a reset comes, in local time, from the moment the text came. omp
 * rounds the wait (2h, 4d), so hours give "~15:40" and days only the day.
 */
export function resetWhen(reset: { ms: number; unit: DurationUnit }, at: number): string {
  const d = new Date(at + reset.ms)
  if (reset.unit === 'd') return d.toLocaleDateString(i18n.locale, { weekday: 'short', day: 'numeric', month: 'short' })
  const time = d.toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' })
  const day = d.toDateString() === new Date(at).toDateString() ? '' : `${d.toLocaleDateString(i18n.locale, { weekday: 'short' })} `
  return `${reset.unit === 'h' ? '~' : ''}${day}${time}`
}

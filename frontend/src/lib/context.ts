// The context menu's actions as omp offers them, and the text of the
// conversation's dividers: what a context action or a goal did.

import { t } from './i18n.svelte'
import { duration, tokens, truncate } from './format'
import { shortPath } from './paths'
import { markdownText } from './markdown'
import type { Mark } from './transcript'

/** A mode of a context command: one of its subcommands in get_available_commands. */
export interface ContextMode {
  name: string
  description?: string
  /** it takes focus instructions: omp gives it a usage (`[focus]`); the others refuse them */
  focus: boolean
}

/** The modes omp offers for a command, or null when it does not offer the command. */
export function modesOf(commands: readonly { name?: string; subcommands?: { name: string; description?: string; usage?: string }[] }[], name: string): ContextMode[] | null {
  const c = commands.find((x) => x?.name === name)
  if (!c) return null
  return (c.subcommands ?? []).map((s) => ({ name: s.name, description: s.description, focus: !!s.usage }))
}

/** The command line for an action: the command, its mode and focus. */
export function commandLine(name: string, mode?: string, focus?: string): string {
  return ['/' + name, mode, focus?.trim()].filter(Boolean).join(' ')
}

/** A divider's text: what ran, and the context tokens before and after; or what happened to a goal, and what it took; or the folder it went to, from home. */
export function markText(m: Mark, home = ''): string {
  if (m.kind === 'move') return t('mark.move', { dir: shortPath(m.to, home) })
  if (m.kind === 'plan') return t(m.on ? 'plan.mark.on' : 'plan.mark.off')
  if (m.kind === 'goal') {
    const head = t(`goal.mark.${m.status}`, { objective: truncate(goalLine(m.objective), 80) })
    if (m.status === 'set') return m.tokenBudget ? `${head} · ${t('goal.budgetOf', { budget: tokens(m.tokenBudget) })}` : head
    const spent = [t('goal.tokens', { tokens: goalTokens(m) })]
    if (m.timeUsedSeconds) spent.push(duration(m.timeUsedSeconds * 1000))
    return `${head} · ${spent.join(' · ')}`
  }
  const label = t(`mark.${m.kind}`) + (m.mode && m.mode !== m.kind ? ` · ${m.mode}` : '')
  if (m.before != null && m.after != null) return `${label}: ${t('mark.tokens', { before: tokens(m.before), after: tokens(m.after) })}`
  if (m.freed) return `${label}: ${t('mark.freed', { freed: tokens(m.freed) })}`
  return label
}

/** A divider's tooltip, for one that says less than it knows. */
export function markHint(m: Mark): string | undefined {
  return m.kind === 'move' ? t('mark.moveHint', { from: m.from, to: m.to }) : undefined
}

const HEADING = /^ {0,3}#{1,6}[ \t]+(?![ \t])(.*)$/

/**
 * An objective in a line, for where only one fits. One written as a document,
 * as /guided-goal has the agent write it, gives the text of its "Objective"
 * section (or the first section that has any), without the markdown; any other
 * is the objective itself.
 */
export function goalLine(objective: string): string {
  const lines = objective.trim().split(/\r?\n/)
  const named = lines.findIndex((l) => /^\W*objective\W*$/i.test(HEADING.exec(l)?.[1] ?? ''))
  if (named < 0 && !HEADING.test(lines[0])) return objective
  const plain = (from: number, to: number) => markdownText(lines.slice(from, to).join('\n')).replace(/\s+/g, ' ').trim()
  for (let i = Math.max(named, 0); i < lines.length; ) {
    const next = lines.findIndex((l, j) => j > i && HEADING.test(l))
    const text = plain(i + 1, next < 0 ? lines.length : next)
    if (text) return text
    if (next < 0) break
    i = next
  }
  return plain(0, lines.length)
}

/** A goal's tokens used, of its budget when it has one: "12k" or "12k / 50k". */
export function goalTokens(g: { tokensUsed?: number; tokenBudget?: number | null }): string {
  const used = tokens(g.tokensUsed ?? 0)
  return g.tokenBudget ? `${used} / ${tokens(g.tokenBudget)}` : used
}

/** A share of the context window: what the context holds, by one of omp's categories; the room auto-compaction keeps; or free room. */
export type ContextPart = { kind: 'used'; label: string; tokens: number } | { kind: 'buffer' | 'free'; tokens: number }

/** What fills the context window, in omp's order. */
export interface ContextReport {
  window: number
  percent: number
  parts: ContextPart[]
}

/** What get_context_breakdown answers (omp's ContextCategoryBreakdown), as far as it is shown. */
export interface ContextBreakdown {
  contextWindow: number
  usedTokens: number
  autoCompactBufferTokens: number
  freeTokens: number
  categories: { id: string; label: string; tokens: number }[]
}

export function contextReport(b: ContextBreakdown): ContextReport {
  const parts: ContextPart[] = [
    ...b.categories.map(({ label, tokens }) => ({ kind: 'used' as const, label, tokens })),
    { kind: 'buffer', tokens: b.autoCompactBufferTokens },
    { kind: 'free', tokens: b.freeTokens },
  ]
  return { window: b.contextWindow, percent: Math.round((b.usedTokens / b.contextWindow) * 100), parts: parts.filter((p) => p.tokens > 0) }
}

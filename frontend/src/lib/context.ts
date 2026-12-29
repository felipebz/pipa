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

/** A share of the context window in /context's report. */
export interface ContextPart {
  label: string
  tokens: number
  /** what the context holds (one of omp's categories), the auto-compaction buffer, or free room */
  kind: 'used' | 'buffer' | 'free'
}

/** /context's report: its rows, or its text as it came when that is not the format below. */
export type ContextReport = { window: number; percent: number; parts: ContextPart[]; notes: string[] } | { raw: string }

// omp's buildContextReportText (slash-commands/helpers/context-report.ts):
//   Context window: 200000 tokens (5% used)
//     System prompt    [░░░…] 1%  2945 tokens        one row per category, by its label
//     Auto-compact buf [████…] 15%  30000 tokens
//     Free             [███…] 80%  159663 tokens
//   Snapcompact (estimated wire savings):           optional, with indented lines below
// The two rows after the categories are named by that function itself.
const HEADER = /^Context window: (\d+) tokens \((\d+)% used\)$/
const ROW = /^ {2}(\S.*?)\s+\[[^\]]*\]\s+\d+%\s+(\d+) tokens$/
const SPECIAL: Record<string, ContextPart['kind']> = { 'Auto-compact buf': 'buffer', Free: 'free' }

/** Reads /context's output; any line it does not expect gives the raw text back. */
export function parseContextReport(text: string): ContextReport {
  const lines = text.replaceAll('\r', '').split('\n')
  const head = HEADER.exec(lines[0]?.trim() ?? '')
  if (!head) return { raw: text }
  const parts: ContextPart[] = []
  const notes: string[] = []
  for (const line of lines.slice(1)) {
    if (notes.length || line.startsWith('Snapcompact')) {
      if (line.trim()) notes.push(line.trim())
      continue
    }
    const row = ROW.exec(line)
    if (!row) {
      if (!line.trim()) continue
      return { raw: text }
    }
    const label = row[1].trim()
    parts.push({ label, tokens: Number(row[2]), kind: SPECIAL[label] ?? 'used' })
  }
  if (!parts.length) return { raw: text }
  return { window: Number(head[1]), percent: Number(head[2]), parts, notes }
}

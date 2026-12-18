// The context menu's actions as omp offers them, and the dividers they leave
// in the conversation.

import { t } from './i18n.svelte'
import { tokens } from './format'
import type { ContextMark } from './transcript'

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

/** A divider's text: what ran, and the context tokens before and after. */
export function markText(m: ContextMark): string {
  const label = t(`mark.${m.kind}`) + (m.mode && m.mode !== m.kind ? ` · ${m.mode}` : '')
  if (m.before != null && m.after != null) return `${label}: ${t('mark.tokens', { before: tokens(m.before), after: tokens(m.after) })}`
  if (m.freed) return `${label}: ${t('mark.freed', { freed: tokens(m.freed) })}`
  return label
}

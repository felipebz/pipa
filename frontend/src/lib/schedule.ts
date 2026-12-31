// What the agent schedules with pipa's own tool, as its calls say it: a prompt
// sent later in the conversation. What is scheduled now is in lib/schedules.
import { stamp } from './format'
import { t, tn } from './i18n.svelte'

/** The tool's name (internal/agent/schedule.go). */
export const SCHEDULE = 'pipa_schedule'

/** How it repeats, "" when it does not. */
export function ruleText(every: number, daily: string): string {
  return daily ? t('schedule.daily', { time: daily }) : every ? tn('schedule.every', every) : ''
}

/** When a call of the tool has it run. next: the first run as pipa answered it, in place of what was asked. */
export function callWhen(args: any, next?: string): string {
  if (args?.cancel === true) return t('schedule.canceled')
  const every = typeof args?.every_minutes === 'number' ? args.every_minutes : 0
  const at = typeof args?.at === 'string' ? args.at.trim().padStart(5, '0') : ''
  const rule = ruleText(every, args?.daily === true ? at : '')
  if (args?.daily === true) return rule
  const ms = next ? Date.parse(next) : Number.NaN
  const first = !Number.isNaN(ms) ? t('schedule.at', { time: stamp(ms) }) : typeof args?.in_minutes === 'number' ? tn('schedule.in', args.in_minutes) : at ? t('schedule.at', { time: at }) : ''
  return rule && first ? t('schedule.from', { rule, first }) : rule || first
}

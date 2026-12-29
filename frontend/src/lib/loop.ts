// omp's loop mode (/loop): a prompt sent again each time the agent yields, up
// to a count or a duration, or while a command's exit status says so. omp runs
// the loop and reports it in get_state.loop and loop_updated; pipa starts it,
// ends it and shows where it stands.
import { t, tn } from './i18n.svelte'

export type LoopLimit = { kind: 'iterations'; initial: number; remaining: number } | { kind: 'duration'; durationMs: number; deadlineMs: number }

export interface LoopState {
  /** waiting: the next message to reach the agent is the one it repeats; paused: the next one resumes it, in place of the last */
  state: 'waiting' | 'running' | 'paused'
  limit?: LoopLimit
  /** a command run before each repetition: until it succeeds, or while it does */
  condition?: { command: string; until: boolean }
}

/** The loop as omp sends it, or null for none or anything else. */
export function loopFrom(v: unknown): LoopState | null {
  const s = v as LoopState | null | undefined
  return s && typeof s === 'object' && (s.state === 'waiting' || s.state === 'running' || s.state === 'paused') ? s : null
}

/** What the loop's form holds, as typed. */
export interface LoopForm {
  /** a count ("5") or a duration ("30m", "1h30m"); empty for no limit */
  limit: string
  /** the condition's shell command; empty for none */
  command: string
  /** repeats until the command succeeds, not while it does */
  until: boolean
}

/**
 * One word of a shell, whatever is in it. omp reads the condition as a shell
 * reads a word, which is not how /mcp add reads an argument: quoteArg's
 * quotes would end early here (test -z "$(git diff)") and the rest of the
 * command would become the loop's prompt.
 */
export function shellQuote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`
}

/**
 * Whether omp takes the text for a limit, right or wrong: it starts with a
 * number. Anything else after /loop is the prompt, and would start the agent.
 */
export function limitLike(limit: string): boolean {
  return !limit.trim() || /^[+-]?\d/.test(limit.trim())
}

/** The /loop command for a form. The limit goes as one word ("1h 30m" too): what follows a space would be the prompt. */
export function loopCommand(form: LoopForm): string {
  const command = form.command.trim()
  return ['/loop', form.limit.replace(/\s+/g, ''), command && `${form.until ? '--until' : '--while'} ${shellQuote(command)}`].filter(Boolean).join(' ')
}

/** The time left, coarse: hours and minutes, minutes, and seconds only in the last minute. */
export function timeLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  if (s < 60) return `${s}s`
  const min = Math.ceil(s / 60)
  if (min < 60) return `${min}m`
  return min % 60 ? `${Math.floor(min / 60)}h${min % 60}m` : `${min / 60}h`
}

/** What is left of the loop's limit, for the chip: "3 of 5", "12m"; '' without one. */
export function loopLeft(loop: LoopState, now: number): string {
  const l = loop.limit
  if (!l) return ''
  return l.kind === 'iterations' ? t('loop.left', { left: l.remaining, total: l.initial }) : timeLeft(l.deadlineMs - now)
}

/** What is left of a limit, in words. */
function limitText(l: LoopLimit, now: number): string {
  if (l.kind === 'iterations') return l.remaining ? tn('loop.repeatsLeft', l.remaining, { total: l.initial }) : t('loop.last')
  return l.deadlineMs > now ? t('loop.endsIn', { left: timeLeft(l.deadlineMs - now) }) : t('loop.last')
}

/** Where the loop stands, in a line: what the next message does, what is left, and the condition. */
export function loopText(loop: LoopState, now: number): string {
  const limit = loop.limit ? limitText(loop.limit, now) : ''
  const c = loop.condition
  return [t(`loop.state.${loop.state}`), limit, c && t(c.until ? 'loop.until' : 'loop.while', { command: c.command })].filter(Boolean).join(' · ')
}

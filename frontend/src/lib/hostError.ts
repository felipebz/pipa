// Why a conversation on another machine did not start, or stopped: Go's
// HostError (internal/agent/ssh.go) names the reason and carries what ssh or
// omp said. Each reason has a text with what to do about it.
import { t } from './i18n.svelte'

const REASONS = ['ssh', 'unreachable', 'auth', 'unknown', 'changed', 'folder', 'omp', 'model', 'timeout', 'cancelled', 'failed', 'lost', 'ended', 'accounts', 'noaccounts', 'tunnel', 'exposed', 'other', 'nocheck', 'alive', 'inuse'] as const
export type HostReason = (typeof REASONS)[number]

/** The reason and the words of ssh or omp in an error; null for an error that is not about the host. */
export function hostError(error: string): { reason: HostReason; detail: string } | null {
  const m = /host\((\w+)\): ?([\s\S]*)$/.exec(error)
  const reason = REASONS.find((r) => r === m?.[1])
  return reason ? { reason, detail: m![2].trim() } : null
}

/** The omp before may go on there: opening the conversation all the same is the user's to decide. */
export function unsure(error: string): boolean {
  const reason = hostError(error)?.reason
  return reason === 'other' || reason === 'nocheck' || reason === 'alive'
}

/** The error as shown: what happened and the next step, then what ssh or omp said. Any other error stays as it is. */
export function hostErrorText(error: string, host: string, dir = ''): string {
  const e = hostError(error)
  if (!e) return error
  const text = t(`host.error.${e.reason}`, { host, dir })
  return e.detail && e.reason !== 'cancelled' ? `${text}\n\n${e.detail}` : text
}

/** What agent.ValidHost takes: a name of the ssh config, or user@address. */
export const validHost = (host: string) => /^[A-Za-z0-9_][A-Za-z0-9._@-]*$/.test(host)

/** What agent.ValidHostDir takes: an absolute path, or one from the home there. */
export const validHostDir = (dir: string) => /^(\/|~$|~\/)/.test(dir)

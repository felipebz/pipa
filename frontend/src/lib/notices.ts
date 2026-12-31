// What the agent tells the user with pipa's own tool: the call, which is in the
// conversation as any other, is all there is of it.
import type { ToolRun } from './transcript'

/** The tool's name (internal/agent/notify.go). */
export const NOTIFY = 'pipa_notify'

/** What a call told the user, once pipa took it; null for any other call. */
export function noticeOf(run: ToolRun | undefined, block?: any): string | null {
  if (run?.name !== NOTIFY || run.status !== 'done') return null
  const { message } = run.args ?? block?.arguments ?? {}
  return typeof message === 'string' ? message.trim() : null
}

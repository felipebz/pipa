// The accounts a tab on another machine works with, as Go names them (lend.go):
// '' for that machine's, 'here' for this one's, or 'here:<profile>' for those of
// another omp profile here. With these, its models come through this machine.
import { t } from './i18n.svelte'

/** The profile of this machine whose accounts the tab uses; null when it uses the host's own. */
export function lentProfile(accounts: string): string | null {
  if (accounts === 'here') return ''
  return accounts.startsWith('here:') ? accounts.slice(5) : null
}

export const accountsHere = (profile: string) => (profile ? `here:${profile}` : 'here')

/** What the gateway refuses to such a tab, whatever omp says: how fast a request is served is the account's to choose. */
export const REFUSED = ['fast', 'slow']

/** What omp says when the connection to the gateway goes, and not a provider's answer. */
const GATEWAY = /websocket closed|ECONN|socket connection|fetch failed|unable to connect/i

/** A model's error in such a tab, with where the trouble is: never on the host. */
export function lentError(error: string, host: string): string {
  return `${error}\n\n${t(GATEWAY.test(error) ? 'lent.gatewayError' : 'lent.modelError', { host })}`
}

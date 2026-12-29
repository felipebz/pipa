import { modesOf } from './context'
import { parseResetList, parseUsageReport, usageLimitOf, type ResetAccount, type UsageLimitState, type UsageReport } from './usage'
import type { CommandOutputs } from './commandOutput'

/** /usage as the usage panel shows it: the report, the resets it can spend, and when it came. */
export interface UsageView {
  report: UsageReport
  /** the accounts /usage reset lists, when the report mentions saved resets */
  resets: ResetAccount[] | null
  /** when the text came: omp's "resets in 2h" counts from here */
  at: number
}

/** What the usage state reads from its tab. */
export type UsageDeps = {
  /** runs /usage where the accounts are, and gives what it says */
  outputs: Pick<CommandOutputs, 'text'>
  /** the tab's session is closed */
  closed: () => boolean
  /** the commands omp offers */
  commands: () => Parameters<typeof modesOf>[0]
  /** get_state's usageLimit, as it last came */
  limit: () => unknown
}

/** The account's usage: /usage, its saved resets and the limit get_state reports. */
export class UsageState {
  /** /usage, last read; the usage panel shows it */
  data = $state.raw<UsageView | null>(null)
  /** /usage is being read */
  loading = $state(false)
  /** what the last /usage reset said */
  notice = $state('')
  /** the login provider the usage panel scrolls to, from Settings > Accounts */
  focus = $state<{ id: string; name: string } | null>(null)

  constructor(private readonly d: UsageDeps) {}

  /** omp offers /usage, and /usage reset when `reset`. */
  available(reset = false): boolean {
    const modes = modesOf(this.d.commands(), 'usage')
    return !!modes && (!reset || modes.some((m) => m.name === 'reset'))
  }

  /**
   * Reads /usage again, and the accounts /usage reset lists when the report
   * mentions saved resets: only that listing names the credential a reset
   * spends. Runs during a reply too.
   */
  async load() {
    if (this.d.closed() || this.loading || !this.available()) return
    this.loading = true
    try {
      const text = await this.d.outputs.text('/usage')
      if (text == null) return
      const at = Date.now()
      const report = parseUsageReport(text)
      const banked = report.kind === 'providers' && report.providers.some((p) => p.resets.length)
      const list = banked && this.available(true) ? await this.d.outputs.text('/usage reset') : null
      this.data = { report, resets: list == null ? null : parseResetList(list), at }
    } finally {
      this.loading = false
    }
  }

  /**
   * Spends the saved reset `target` names, then reads /usage again:
   * `<provider>/<credential id>:<reset id>` as listed, letter case kept, or
   * the account alone when omp does not list its resets.
   */
  async spendReset(target: string) {
    if (this.d.closed() || !this.available(true)) return
    // The last answer goes: the next one may say the same, and is still a new one.
    this.notice = ''
    const text = await this.d.outputs.text(`/usage reset ${target}`)
    this.notice = text ?? ''
    await this.load()
  }

  /** The account in use past its limit, as get_state last gave it. */
  get limit(): UsageLimitState | null {
    return usageLimitOf(this.d.limit())
  }
}

import { errorText } from './bridge'
import { NOT_MINE, type CommandOutputs } from './commandOutput'
import { modesOf } from './context'
import { has, t } from './i18n.svelte'
import { advisorCost, advisorOverview, advisorReply, advisorTrouble, lacksModel, watchdogFile, watchdogWarning, type AdvisorOverview, type AdvisorReply } from './advisor'

/** How long /advisor on or off may go without a word before pipa lets go of it: it answers at once. */
const REPLY_IDLE_MS = 20_000
/** The state is read again this long after the last advisor event: they come in bursts. */
const REFRESH_DELAY_MS = 400
/** A model given to the role takes a moment to reach omp, which reads its config by watching the file: the state is read this often, this many times, to see it. */
const MODEL_POLL_MS = 300
const MODEL_POLL_TRIES = 20

/** How an advisor's status reads; a status this omp has and pipa does not know reads as omp says it. */
export function statusLabel(status: string): string {
  const key = `advisor.status.${status}`
  return has(key) ? t(key) : status
}

/** What the advisor state reads from its tab. */
export type AdvisorDeps = {
  outputs: CommandOutputs
  /** the tab's session is closed, restarting or not started */
  closed: () => boolean
  /** the commands omp offers */
  commands: () => Parameters<typeof modesOf>[0]
  /** omp's state, last read */
  state: () => unknown
  refresh: () => Promise<void>
  toast: (level: string, text: string, url?: string, action?: { label: string; run: () => void }) => void
  /** opens a file in the editor */
  openFile: (path: string) => Promise<void>
  /** gives the advisor role of the tab's profile a model, "provider/id" */
  setRoleModel: (model: string) => Promise<void>
}

/**
 * omp's advisor, a second model that reviews each turn. It is on or off by
 * /advisor (omp has no command of its own over RPC, only its state in
 * get_state); what the screens show comes from that state.
 */
export class AdvisorState {
  /** /advisor on or off runs, or a model is being given to the role */
  busy = $state(false)
  /** what the advisors have cost, in dollars, as /advisor status last said; null while unknown */
  cost = $state<number | null>(null)
  /** the activity line while the reply waits for the advisors to catch up, else '' */
  private catching = ''
  /** the advisors that review now, by name */
  private reviewers = $state.raw<ReadonlySet<string>>(new Set())
  /** the last event on each advisor's review, by its place among them all */
  private readonly told = new Map<string, number>()
  /** how many events on reviews came so far: a get_state asked for now is newer than those */
  heard = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly d: AdvisorDeps) {}

  /** get_state's account of the advisors. */
  get overview(): AdvisorOverview {
    return advisorOverview(this.d.state())
  }

  /**
   * The names of the advisors that review now. One that no longer does may
   * have finished, left the review for later or dropped it: omp does not say.
   */
  get reviewing(): string[] {
    return this.overview.enabled ? [...this.reviewers] : []
  }

  /** What omp tells of the advisors as it happens, but for the wait of a reply. */
  event(frame: { type: string; name?: unknown; reviewing?: unknown }) {
    if (frame.type === 'advisor_reviewing_changed') this.reviewingChanged(frame.name, frame.reviewing)
    else this.changed()
  }

  /** An advisor started or stopped reviewing. */
  private reviewingChanged(name: unknown, reviewing: unknown) {
    if (typeof name !== 'string' || !name) return
    this.told.set(name, ++this.heard)
    const now = new Set(this.reviewers)
    if (reviewing === true) now.add(name)
    else now.delete(name)
    this.reviewers = now
    // A review may end because it failed, and one in trouble that reviews again may be out of it: only the state says.
    if (reviewing !== true || advisorTrouble(this.overview)) this.changed()
  }

  /**
   * The state was read: who reviews is as it says, but for those an event told
   * of since it was asked for, when asked events had come.
   */
  stateRead(asked = this.heard) {
    const now = new Set(this.overview.advisors.filter((a) => a.reviewing).map((a) => a.name))
    for (const [name, at] of this.told) {
      if (at <= asked) continue
      if (this.reviewers.has(name)) now.add(name)
      else now.delete(name)
    }
    this.reviewers = now
  }

  /** Another conversation, or no omp: nobody reviews this one. */
  forgetReviews() {
    this.reviewers = new Set()
    this.told.clear()
  }

  /** This omp has an advisor and the tab can run /advisor. */
  get available(): boolean {
    return this.overview.supported && !this.d.closed() && !!modesOf(this.d.commands(), 'advisor')
  }

  /** Turns the advisor on or off with /advisor; true when omp answered. */
  async setEnabled(on: boolean): Promise<boolean> {
    if (this.busy || !this.available) return false
    this.busy = true
    try {
      const done = await this.send(on ? '/advisor on' : '/advisor off')
      await this.d.refresh()
      if (!done) this.d.toast('error', t('advisor.failed'))
      return !!done
    } finally {
      this.busy = false
    }
  }

  /**
   * Gives the advisor role the model: written to the profile's config, which
   * the running omp reads on its own a moment later (the state is read until
   * the advisor has it), then /advisor on again so it is the one reviewing.
   */
  async chooseModel(model: string): Promise<boolean> {
    if (this.busy || !this.available) return false
    this.busy = true
    try {
      try {
        await this.d.setRoleModel(model)
      } catch (e) {
        this.d.toast('error', t('advisor.modelFailed', { error: errorText(e) }))
        return false
      }
      for (let i = 0; i < MODEL_POLL_TRIES; i++) {
        await this.d.refresh()
        if (!lacksModel(this.overview)) break
        await new Promise((r) => setTimeout(r, MODEL_POLL_MS))
      }
      const done = await this.send('/advisor on')
      await this.d.refresh()
      if (!done) this.d.toast('error', t('advisor.failed'))
      return !!done
    } finally {
      this.busy = false
    }
  }

  /** Reads what the advisors have cost, from /advisor status, when it says. */
  async loadCost() {
    if (!this.available || !this.overview.enabled) {
      this.cost = null
      return
    }
    const text = await this.d.outputs.text('/advisor status')
    if (text != null) this.cost = advisorCost(text)
  }

  /**
   * Sends /advisor on or off and waits for its last message. The warnings of
   * a WATCHDOG.yml come ahead of it, as a toast; messages that are not its own
   * go to whoever else waits. Null when omp gave none.
   */
  private send(message: string): Promise<AdvisorReply | null> {
    return new Promise((resolve) => {
      const warnings: string[] = []
      let idle: ReturnType<typeof setTimeout> | undefined
      const finish = (reply: AdvisorReply | null) => {
        clearTimeout(idle)
        this.d.outputs.release(taker)
        if (warnings.length) this.warn(warnings.join('; '))
        resolve(reply)
      }
      const wait = () => {
        clearTimeout(idle)
        idle = setTimeout(() => finish(null), REPLY_IDLE_MS)
      }
      const taker = (text: string) => {
        const reply = advisorReply(text)
        if (!reply) return NOT_MINE
        if (reply === 'warning') {
          warnings.push(watchdogWarning(text))
          wait()
          return false
        }
        finish(reply)
        return true
      }
      wait()
      void this.d.outputs.promptFor(message, taker).then((sent) => sent || finish(null))
    })
  }

  /** A WATCHDOG.yml warning as a toast; with the file to open when the warning names it. */
  private warn(text: string) {
    const file = watchdogFile(text)
    const name = file?.split(/[\\/]/).at(-1)
    this.d.toast('warning', `WATCHDOG.yml: ${text}`, undefined, file ? { label: t('advisor.openFile', { file: name ?? '' }), run: () => void this.d.openFile(file).catch((e) => this.d.toast('error', errorText(e))) } : undefined)
  }

  /** The primary reply waits for the advisors: the line the activity shows meanwhile. */
  catchupStart(advisors: unknown): string {
    const names = Array.isArray(advisors) ? advisors.filter((n): n is string => typeof n === 'string' && !!n) : []
    this.catching = names.length ? t('advisor.reviewingNamed', { names: names.join(', ') }) : t('advisor.reviewing')
    return this.catching
  }

  /** The wait ended; true when `activity` is still the line it set, to be cleared. */
  catchupEnd(activity: string): boolean {
    const mine = !!this.catching && activity === this.catching
    this.catching = ''
    return mine
  }

  /** The advisors changed (yielded, cost, a review that ended, a warning of theirs): the state is read again after the burst. */
  changed() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.d.refresh(), REFRESH_DELAY_MS)
  }

  /** omp stopped: nothing waits for the advisors any more, and none reviews. */
  reset() {
    this.catching = ''
    this.forgetReviews()
    clearTimeout(this.timer)
  }
}

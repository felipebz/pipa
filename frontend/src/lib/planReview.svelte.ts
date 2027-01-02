// omp's /plan-review (19.9.2 on): asks again about the newest plan, after the
// user refused it or closed the question. omp picks the plan, and its question
// is the one of a proposal. Plan mode has to be on for it: one turned on only
// to review goes off again when nothing came of it.
import type { CommandOutputs } from './commandOutput'
import { t } from './i18n.svelte'

export const PLAN_REVIEW = 'plan-review'
/** omp's option that approves a plan; the other one leaves the agent waiting for what to change. */
export const APPROVE_PLAN = 'Approve and execute'

/** The review the card of a refused plan offers, given to the tool cards as a context. */
export interface PlanReviews {
  /** the call whose plan can be reviewed, '' for none: the last of the conversation */
  call: () => string
  /** why not now */
  block: () => string | null
  open: () => void
}
export const planReviews = Symbol('plan-reviews')

/** How long omp has to ask, or to say why not. */
const ASK_MS = 10_000
/** How long the work of an approved plan has to start before the state is read for what became of it. */
const START_MS = 2000

export type PlanReviewDeps = {
  outputs: CommandOutputs
  /** waits for the omp of a tab that sleeps; false when it has none */
  ready: () => Promise<boolean>
  planMode: () => boolean
  /** why plan mode cannot change now */
  block: () => string | null
  /** turns plan mode on or off; omp's refusal is told. False when it is not as asked */
  setPlanMode: (on: boolean) => Promise<boolean>
  /** a reply is under way */
  busy: () => boolean
  toast: (level: string, text: string) => void
  /** the divider of plan mode on */
  markOn: () => void
  /** the approval took the conversation out of plan mode; marked: a divider says so */
  leftPlanMode: (marked: boolean) => void
  refresh: () => Promise<void>
  /** the focus goes to the request */
  reach: () => void
}

export class PlanReview {
  /** omp is being asked for a review that did not open yet */
  opening = $state(false)
  /** the request of the review that is open */
  private request = $state('')
  /** plan mode is on for the review only: no divider says it */
  lent = false
  private approved = false
  private arrived: (() => void) | null = null

  constructor(private readonly d: PlanReviewDeps) {}

  /** The question is open, or on its way. */
  get active(): boolean {
    return this.opening || !!this.request
  }

  /** Opens the review, with plan mode on for it when it is off. What keeps it from opening is a toast. */
  async open() {
    if (this.active) return
    this.opening = true
    try {
      if (!(await this.d.ready())) return
      const block = this.d.block()
      if (block) return this.d.toast('warning', block)
      if (!this.d.planMode()) {
        this.lent = true
        if (!(await this.d.setPlanMode(true))) {
          this.lent = false
          return
        }
      }
      const refused = await this.ask()
      // Asked for by a click: the next key is for it.
      if (refused === null) return this.d.reach()
      this.d.toast(refused ? 'warning' : 'error', refused || t('plan.reviewFailed'))
      await this.giveBack()
    } finally {
      this.opening = false
    }
  }

  /** The command as typed, in the mode the conversation is in: what omp said in place of the question, null when it asked. */
  async typed(): Promise<string | null> {
    this.opening = true
    try {
      return await this.ask()
    } finally {
      this.opening = false
    }
  }

  /** Sends the command: null once omp asks, or what it said. Its answer to the command may come before the question or after it. */
  private ask(): Promise<string | null> {
    return new Promise((resolve) => {
      const over = (said: string | null) => {
        clearTimeout(timer)
        this.arrived = null
        resolve(said)
      }
      const timer = setTimeout(() => {
        this.d.outputs.release(over)
        over('')
      }, ASK_MS)
      this.arrived = () => {
        this.d.outputs.release(over)
        over(null)
      }
      void this.d.outputs.promptFor(`/${PLAN_REVIEW}`, over).then((sent) => sent || over(''))
    })
  }

  /** A request came: the review's, when one was asked for and it is about a plan. */
  requested(req: { id: string; approval?: boolean; planFilePath?: string }) {
    if (!this.arrived || !req.approval || !req.planFilePath) return
    this.request = req.id
    this.arrived()
  }

  /** The user answers a request: known before omp is told, as the work may start ahead of its word. */
  answering(id: string, response: { value?: unknown }) {
    if (id === this.request) this.approved = response.value === APPROVE_PLAN
  }

  /** omp did not get the answer. */
  unanswered(id: string) {
    if (id === this.request) this.approved = false
  }

  /** omp got the answer. */
  answered(id: string, response: { value?: unknown }) {
    if (id !== this.request) return
    this.request = ''
    if (response.value === undefined) void this.giveBack()
    else if (response.value !== APPROVE_PLAN) this.keep()
    else if (this.approved) setTimeout(() => void this.notStarted(), START_MS)
  }

  /** omp closed a request: a turn began, or the user stopped it. */
  closed(id: string) {
    if (id !== this.request) return
    this.request = ''
    if (this.d.busy()) this.keep()
    else void this.giveBack()
  }

  /** The agent starts: on the plan, when it was just approved. */
  agentStarted() {
    if (!this.approved) return
    this.approved = false
    this.d.leftPlanMode(!this.lent)
    this.lent = false
  }

  /** omp ended, and the question with it. */
  stopped() {
    this.request = ''
    this.approved = false
    this.arrived?.()
  }

  /** The new omp is in plan mode as the one before was. */
  async restarted() {
    await this.giveBack()
  }

  /** The approved plan has no turn: what omp is in now is read. */
  private async notStarted() {
    if (!this.approved) return
    this.approved = false
    await this.d.refresh()
    this.lent = false
  }

  /** Plan mode stays on, as the user's from here on. */
  private keep() {
    if (!this.lent) return
    this.lent = false
    if (this.d.planMode()) this.d.markOn()
  }

  private async giveBack() {
    if (!this.lent) return
    if (this.d.planMode()) await this.d.setPlanMode(false)
    this.keep()
  }
}

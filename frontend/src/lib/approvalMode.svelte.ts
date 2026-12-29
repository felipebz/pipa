import { errorText, svc, type call as bridgeCall } from './bridge'
import { t } from './i18n.svelte'
import { approvalFrom, effectiveMode, type Approval, type ApprovalMode } from './approval'

/** What the approval mode reads from its tab. */
export type ApprovalModeDeps = {
  id: string
  call: typeof bridgeCall
  toast: (level: string, text: string) => void
  /** says a line in the conversation */
  note: (text: string) => void
  /** the omp profile the tab runs, "" for the default */
  profile: () => string
  /** the mode cannot change now: the agent works, or omp is not there */
  locked: () => boolean
  /** cancels the background jobs, which the restart would leave out of reach */
  endJobs: () => Promise<void>
}

/** A tab's mode as the Go side read it; error is why the profile's could not be read. */
type Read = { profile?: string; own?: string; error?: string }

/**
 * The tab's tool approval mode: its own, or its profile's. omp reads its
 * config again as it changes, in pipa or out of it, and a tab without a mode
 * of its own follows: the mode is read again whenever it may have changed
 * (load), and a change is said in the conversation.
 */
export class ApprovalModeState {
  /** the tool approval mode */
  info = $state.raw<Approval>({ profile: null, own: null })
  /** why the last read of the profile's mode failed, '' when it did not: that mode is then unknown, not the one read before */
  error = $state('')
  /** the tab's own mode a restart is bringing in, '' going back to the profile's; null for no change */
  private change: ApprovalMode | '' | null = null
  /** the mode the tab was last known to run with */
  private known: ApprovalMode | null = null
  /** the reads started, and the newest one taken: one that answers after a later one is dropped */
  private reads = 0
  private taken = 0

  constructor(private readonly d: ApprovalModeDeps) {}

  /** The mode the tab runs with; null when omp did not say. */
  get mode(): ApprovalMode | null {
    return effectiveMode(this.info)
  }

  /** The change a restart brings in, once: the restart note says it. */
  takeChange(): ApprovalMode | '' | null {
    const change = this.change
    this.change = null
    return change
  }

  /** Reads the approval mode from omp's config, the project's included. */
  async load() {
    const mine = ++this.reads
    let read: Read
    try {
      read = (await svc.ApprovalMode(this.d.id)) ?? {}
    } catch (e) {
      // The tab's own mode is the tab's to know: only the profile's is lost.
      read = { own: this.info.own ?? '', error: errorText(e) }
    }
    if (mine < this.taken) return
    this.taken = mine
    this.take(read)
  }

  /**
   * Takes a read of the mode. A failed one leaves the profile's mode unknown.
   * A mode that is not the one the tab was known to run with is said in the
   * conversation: the config changed under it. A tab with a mode of its own
   * runs with it whatever the config says.
   */
  private take(read: Read) {
    this.info = approvalFrom(read)
    this.error = this.info.profile ? '' : (read.error ?? '')
    const mode = this.mode
    if (!mode) return
    if (this.known && this.known !== mode) this.d.note(t('approval.changedConfig', { from: t(`approval.mode.${this.known}`), to: t(`approval.mode.${mode}`) }))
    this.known = mode
  }

  /**
   * Starts omp again on the session with mode as the tab's own, or with the
   * profile's for '', its background jobs ended. Not while the agent works:
   * the reply would be lost.
   */
  async setTab(mode: ApprovalMode | '') {
    if (this.d.locked()) return
    await this.d.endJobs()
    // A message sent meanwhile has the agent at work.
    if (this.d.locked()) return this.d.toast('warning', t('approval.busyHint'))
    this.change = mode
    try {
      await svc.SetTabApprovalMode(this.d.id, mode)
      this.info = { ...this.info, own: mode || null }
      // The restart's note says this change.
      this.known = this.mode
    } catch (e) {
      this.change = null
      this.d.toast('error', t('approval.failed', { error: errorText(e) }))
    }
  }

  /**
   * Saves mode as the default of the tab's profile and reads it back. A
   * project config with its own mode keeps it: that is said.
   */
  async setProfile(mode: ApprovalMode): Promise<boolean> {
    try {
      const read = await svc.SetProfileApprovalMode(this.d.id, mode)
      this.taken = ++this.reads
      this.take(read ?? {})
    } catch (e) {
      this.d.toast('error', t('approval.failed', { error: errorText(e) }))
      return false
    }
    const read = this.info.profile
    const profile = this.d.profile()
    if (read && read !== mode) this.d.toast('warning', t('approval.projectOverrides', { mode: t(`approval.mode.${read}`) }))
    else if (profile) this.d.toast('info', t('approval.profileSaved', { mode: t(`approval.mode.${mode}`), profile }))
    else this.d.toast('info', t('approval.profileSavedNone', { mode: t(`approval.mode.${mode}`) }))
    return true
  }

  /** Forgets the files and folders "Ask and remember" remembered. */
  async forget() {
    try {
      await this.d.call(this.d.id, 'prompt', { message: '/forget-approvals' })
    } catch (e) {
      this.d.toast('error', errorText(e))
    }
  }
}

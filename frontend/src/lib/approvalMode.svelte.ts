import { errorText, svc, type call as bridgeCall } from './bridge'
import { t } from './i18n.svelte'
import { approvalFrom, effectiveMode, type Approval, type ApprovalMode } from './approval'

/** What the approval mode reads from its tab. */
export type ApprovalModeDeps = {
  id: string
  call: typeof bridgeCall
  toast: (level: string, text: string) => void
  /** the omp profile the tab runs, "" for the default */
  profile: () => string
  /** the mode cannot change now: the agent works, or omp is not there */
  locked: () => boolean
  /** cancels the background jobs, which the restart would leave out of reach */
  endJobs: () => Promise<void>
}

/** The tab's tool approval mode: its own, or its profile's. */
export class ApprovalModeState {
  /** the tool approval mode */
  info = $state.raw<Approval>({ profile: null, own: null })
  /** the tab's own mode a restart is bringing in, '' going back to the profile's; null for no change */
  private change: ApprovalMode | '' | null = null

  constructor(private d: ApprovalModeDeps) {}

  /** The mode the tab runs with; null when omp could not say. */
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
    try {
      this.info = approvalFrom(await svc.ApprovalMode(this.d.id))
    } catch {
      /* the tab is closing */
    }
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
      this.info = approvalFrom(await svc.SetProfileApprovalMode(this.d.id, mode))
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

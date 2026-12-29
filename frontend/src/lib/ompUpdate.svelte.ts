// omp's updates. The Go side checks at start, at most every few hours, and
// with omp's update.auto on installs what it finds; this keeps the status for
// the settings' About section and the notice the window shows. A failure
// shows only in About, unless the notice asked for the install.
import { errorText, onOmpUpdate, svc, type OmpUpdateStatus } from './bridge'
import type { ReloadReason } from './tab.svelte'

export type UpdateNotice =
  | { kind: 'available'; version: string }
  | { kind: 'updating'; version: string }
  | { kind: 'updated'; version: string }
  | { kind: 'failed'; message: string }

/** How long the notice of an install that went well stays. */
export const UPDATED_NOTICE_MS = 10_000

const IDLE: OmpUpdateStatus = { disabled: false, running: '', target: '', last: null }

class OmpUpdates {
  status = $state.raw<OmpUpdateStatus>(IDLE)
  notice = $state.raw<UpdateNotice | null>(null)
  /** the Go side refused what was asked: a check or an install already runs */
  error = $state('')
  /** the notice asked for the install in progress: its failure shows there */
  private asked = false
  private events = 0
  private off: (() => void) | null = null
  private readonly listeners = new Set<(version: string) => void>()

  /**
   * Listens to the Go side, then has it start the check at start. current is
   * the omp version tabs run now: a newer one an earlier check found is
   * offered again.
   */
  async start(current: string) {
    this.off?.()
    this.off = onOmpUpdate((s) => {
      this.events++
      this.apply(s)
    })
    const seen = this.events
    const s = await svc.StartOmpUpdates()
    // An event that came meanwhile knows more.
    if (this.events !== seen) return
    this.status = s
    const last = s.last
    if (!s.running && last?.result === 'available' && last.version && last.version !== current) this.notice = { kind: 'available', version: last.version }
  }

  stop() {
    this.off?.()
    this.off = null
  }

  /** Takes a status the Go side sent; the end of a check or an install says what it did. */
  apply(next: OmpUpdateStatus) {
    const prev = this.status
    this.status = next
    if (next.running === 'update') {
      this.notice = { kind: 'updating', version: next.target }
      return
    }
    if (!prev.running || next.running) return
    const asked = this.asked
    this.asked = false
    const last = next.last
    if (last?.result === 'updated' && last.version) {
      const notice: UpdateNotice = { kind: 'updated', version: last.version }
      this.notice = notice
      setTimeout(() => {
        if (this.notice === notice) this.notice = null
      }, UPDATED_NOTICE_MS)
      for (const fn of this.listeners) fn(last.version)
    } else if (last?.result === 'available' && last.version) this.notice = { kind: 'available', version: last.version }
    else if (last?.result === 'failed' && asked) this.notice = { kind: 'failed', message: last.message ?? '' }
    else this.notice = null
  }

  /** A check now, whenever the last one ran: with update.auto on, it installs what it finds. */
  async check() {
    this.error = ''
    try {
      await svc.CheckOmpUpdate()
    } catch (e) {
      this.error = errorText(e)
    }
  }

  /** Installs the version the last check found; fromNotice: the notice shows how it ends. */
  async install(fromNotice = false) {
    this.error = ''
    this.asked = fromNotice
    try {
      await svc.InstallOmpUpdate()
    } catch (e) {
      this.asked = false
      this.error = errorText(e)
      if (fromNotice) this.notice = { kind: 'failed', message: this.error }
    }
  }

  dismiss() {
    this.notice = null
  }

  /** fn runs with the version once an install put a new omp in place. */
  onUpdated(fn: (version: string) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}

export const ompUpdates = new OmpUpdates()

/** What an update asks of a tab: omp runs in it (not reopened and waiting to start, asleep, nor stopped). */
interface UpdatedTab {
  dormant: unknown
  sleeping: boolean
  closed: unknown
  reloadWanted: ReloadReason | null
}

/**
 * omp was updated to version: the tabs it runs in start it again on their
 * session once free. A reopened tab not started yet, one that sleeps, or one whose omp
 * stopped, starts the new one anyway.
 */
export function reloadAfterUpdate(tabs: UpdatedTab[], version: string) {
  for (const t of tabs) if (!t.dormant && !t.sleeping && !t.closed) t.reloadWanted = { kind: 'update', version }
}

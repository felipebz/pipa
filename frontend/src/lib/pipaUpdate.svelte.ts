// pipa's own new versions. The Go side asks GitHub, at most once a day; this
// keeps its answer for the settings' About section and the notice the window
// shows. A failure shows only in About.
import { svc, type PipaUpdateStatus } from './bridge'

/** How often the Go side is asked, which decides whether a check is due: pipa may stay open for days. */
export const ASK_EVERY_MS = 60 * 60_000

class PipaUpdates {
  status = $state.raw<PipaUpdateStatus>({ disabled: false, last: null, notice: '', url: '' })
  checking = $state(false)
  /** the version whose page was opened: its notice comes back at the next start, if it was not installed */
  private opened = $state('')
  /** the version to tell about, "" for none */
  readonly notice = $derived(this.status.notice === this.opened ? '' : this.status.notice)
  private timer: ReturnType<typeof setInterval> | undefined

  start() {
    this.stop()
    void this.check(false)
    this.timer = setInterval(() => void this.check(false), ASK_EVERY_MS)
  }

  stop() {
    clearInterval(this.timer)
  }

  /** now: a check whenever the last one ran, and even with the preference off. */
  async check(now = true) {
    if (now) this.checking = true
    try {
      this.status = await svc.CheckPipaUpdate(now)
    } finally {
      if (now) this.checking = false
    }
  }

  /** Opens the new version's page, which has its files and how to install them. */
  open() {
    if (!this.status.url) return
    this.opened = this.status.notice
    void svc.OpenURL(this.status.url)
  }

  /** Closes the notice until a newer version. */
  dismiss() {
    const version = this.status.notice
    this.status = { ...this.status, notice: '' }
    void svc.DismissPipaUpdate(version)
  }
}

export const pipaUpdates = new PipaUpdates()

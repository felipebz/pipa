// The login dialog: `omp login` run by Go with its input and output in pipes,
// shown as text. What omp prints is shown and what the user types goes back to
// it; nothing of either is read here. It opens for a profile with no model to
// use, where omp ends before it is ready.
import { errorText, onLoginExit, onLoginOutput, svc } from './bridge'

class LoginTerm {
  open = $state(false)
  profile = $state('')
  /** what omp printed, with its escape codes, and the lines sent to it */
  text = $state('')
  running = $state(false)
  /** omp's exit status once it ended; -1 for one pipa ended; null while it runs */
  code = $state<number | null>(null)
  /** omp could not be started */
  error = $state('')
  /** the runs up to this one are over: nothing of theirs shows */
  private floor = 0
  /** the run on show, 0 until Go has said which it is */
  private current = 0
  private onSuccess: (() => void) | null = null
  private offs: (() => void)[] = []

  /** Opens the dialog and runs the login of a profile; onSuccess runs once it ends well. */
  start(profile: string, onSuccess: () => void) {
    this.profile = profile
    this.onSuccess = onSuccess
    this.open = true
    this.offs.push(
      onLoginOutput((run, text) => {
        if (this.mine(run)) this.text += text
      }),
      onLoginExit((run, code) => void this.exited(run, code)),
    )
    void this.run()
  }

  /** Output may come before StartLogin answers with its run: the ones after the last run are this one's. */
  private mine(run: number) {
    return run > this.floor && (this.current === 0 || run === this.current)
  }

  /** Runs the login again, keeping the dialog. */
  async run() {
    this.text = ''
    this.code = null
    this.error = ''
    this.running = true
    this.floor = Math.max(this.floor, this.current)
    this.current = 0
    try {
      this.current = await svc.StartLogin(this.profile)
    } catch (e) {
      this.running = false
      this.error = errorText(e)
    }
  }

  private async exited(run: number, code: number) {
    if (!this.mine(run)) return
    this.running = false
    this.code = code
    if (code !== 0) return
    const done = this.onSuccess
    await this.close()
    done?.()
  }

  /**
   * Passes a line to omp. The dialog echoes it only when it is a provider's
   * number (short, digits): anything else may be a key or a code to paste, and
   * shows as dots of a fixed length, not the line's.
   */
  async send(line: string) {
    if (!this.running) return
    this.text += (/^\d{1,3}$/.test(line.trim()) ? line : '••••••') + '\n'
    try {
      await svc.SendLoginInput(line)
    } catch (e) {
      this.text += errorText(e) + '\n'
    }
  }

  /** Ends the login and closes the dialog. */
  async close() {
    this.open = false
    this.onSuccess = null
    this.offs.forEach((off) => off())
    this.offs = []
    this.running = false
    this.text = ''
    this.floor = Math.max(this.floor, this.current)
    this.current = 0
    await svc.StopLogin()
  }
}

export const loginTerm = new LoginTerm()

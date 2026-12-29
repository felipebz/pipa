import { errorText, svc } from './bridge'
import { folderErrorText } from './folderError'
import { t } from './i18n.svelte'
import { dirname, isInside, samePath } from './paths'
import type { SessionFamilies } from './sessionFamily.svelte'
import type { TabState } from './tab.svelte'

/** A conversation of this machine whose folder is gone. */
export type Stranded = { dir: string; /** '' for one with nothing saved */ file: string }

/** What the dialog is about, and the folder it would go on in, '' for none yet. */
export type ElsewhereAsk = Stranded & { to: string; error: string }

/** Asks in which folder a conversation goes on when its own is gone. */
export class Elsewhere {
  ask = $state<ElsewhereAsk | null>(null)
  private answer: (to: string | null) => void = () => {}

  constructor(
    private readonly families: Pick<SessionFamilies, 'dirs' | 'ask'>,
    private readonly active: () => TabState | undefined,
  ) {}

  /** The folder the user says, null for none. */
  where(s: Stranded): Promise<string | null> {
    this.end(null)
    this.ask = { ...s, to: '', error: '' }
    void this.suggest(this.ask)
    return new Promise((resolve) => (this.answer = resolve))
  }

  /** The folder of the tab on show, when omp says both are of one repository. */
  private async suggest(a: ElsewhereAsk) {
    const tab = this.active()
    if (!tab || tab.host || !a.file || tab.folderGone || samePath(tab.cwd, a.dir)) return
    const place = { cwd: tab.cwd, bucket: dirname(tab.localSession), profile: tab.profile }
    const related = () => [place.bucket, ...this.families.dirs(place)].some((d) => isInside(a.file, d))
    // The sidebar asks only while it lists a single folder.
    if (!related() && tab.changes.inRepo) await this.families.ask(place)
    if (this.ask === a && !a.to && related()) a.to = place.cwd
  }

  async pick() {
    const a = this.ask
    if (!a) return
    try {
      const dir = await svc.PickFolder(t('gone.pick'))
      if (dir) Object.assign(a, { to: dir, error: '' })
    } catch (e) {
      a.error = folderErrorText(errorText(e), a.to)
    }
  }

  confirm() {
    if (this.ask?.to) this.end(this.ask.to)
  }

  cancel() {
    this.end(null)
  }

  private end(to: string | null) {
    this.ask = null
    this.answer(to)
    this.answer = () => {}
  }
}

import { modesOf } from './context'
import { NOT_MINE, type CommandOutputs } from './commandOutput'
import { t } from './i18n.svelte'
import { changeNote, dirCommand, parseDirs, type SessionDirs } from './dirs'

/** What the folders' state reads from its tab. */
export type DirsDeps = {
  outputs: CommandOutputs
  /** the tab's omp is not running */
  closed: () => boolean
  /** a reply, a load or a move in the tree runs: omp refuses a change */
  busy: () => boolean
  /** another command's output is to come (a compaction, one typed in the composer), and may be before that of /dirs */
  expecting: () => boolean
  commands: () => Parameters<typeof modesOf>[0]
  toast: (level: string, text: string) => void
  /** the added folders are others now */
  changed: () => void
}

/** The conversation's folders beside the one it runs in, over omp's /dirs, /add-dir and /remove-dir. */
export class DirsState {
  /** as /dirs last said; null while unknown, or when it says something else */
  list = $state.raw<SessionDirs | null>(null)
  /** a folder is being added or removed */
  changing = $state(false)
  /** the session the folders were read for */
  private session = ''
  /** the added folders `changed` was last called for */
  private told = ''

  constructor(private readonly d: DirsDeps) {}

  get extra(): string[] {
    return this.list?.extra ?? []
  }

  /** The folders are known, and omp has the commands that change them. */
  get offered(): boolean {
    return !!this.list && this.has('add-dir') && this.has('remove-dir')
  }

  /** Why the folders cannot be changed now, or null. */
  get block(): string | null {
    if (this.d.closed()) return t('goal.closed')
    if (this.d.busy()) return t('dirs.busy')
    return null
  }

  private has(command: string): boolean {
    return !!modesOf(this.d.commands(), command)
  }

  /** Reads the folders of a session, once; an omp without /dirs would take it as a prompt, so its commands come first. */
  open(session: string) {
    if (!session || session === this.session || this.d.closed() || !this.has('dirs')) return
    this.session = session
    this.list = null
    void this.load()
  }

  /** The conversation went to another folder, maybe one of those added: they are read again, and stay as they are until then. */
  moved() {
    if (this.session && !this.d.closed()) void this.load(true)
  }

  private async load(amid = false) {
    const session = this.session
    const text = await this.read(amid)
    if (session === this.session) this.set(text == null ? null : parseDirs(text))
  }

  /**
   * The answer to /dirs, whatever it says; null when it gave none. amid: a
   * command that is ending may still say something: only a list is the answer.
   */
  private read(amid = false): Promise<string | null> {
    return new Promise((resolve) => {
      const take = (text: string) => {
        if (!parseDirs(text) && (amid || this.d.expecting())) return NOT_MINE
        resolve(text)
      }
      void this.d.outputs.promptFor('/dirs', take).then((sent) => sent || resolve(null))
    })
  }

  add(path: string) {
    return this.change('add', path)
  }

  remove(path: string) {
    return this.change('remove', path)
  }

  /** What omp answers is a toast, a refusal in its words too; the folders are read again either way. */
  private async change(verb: 'add' | 'remove', path: string) {
    if (this.changing || this.d.closed()) return
    this.changing = true
    try {
      const said = await this.d.outputs.text(dirCommand(verb, path))
      if (said == null) this.d.toast('error', t('dirs.failed'))
      else this.d.toast(parseDirs(said) ? 'info' : 'warning', changeNote(said))
      await this.load()
    } finally {
      this.changing = false
    }
  }

  /** The output of a command typed in the composer: /add-dir and /remove-dir say the folders too. */
  seen(text: string) {
    const list = parseDirs(text)
    if (list) this.set(list)
  }

  /** omp stopped: the next one says the folders again. */
  reset() {
    this.session = ''
    this.list = null
    this.changing = false
  }

  /** The folders as omp just said them. Unknown for a moment, before a session's or a new omp's are read, is no change. */
  private set(list: SessionDirs | null) {
    this.list = list
    const now = this.extra.join('\n')
    if (now === this.told) return
    this.told = now
    this.d.changed()
  }
}

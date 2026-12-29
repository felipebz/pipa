import type { call as bridgeCall } from './bridge'
import { errorText } from './bridge'
import { t } from './i18n.svelte'
import { promptParams } from './images'
import { addMark, addNote, markKind, type ContextMark, type Transcript } from './transcript'
import { parseContextReport, type ContextReport } from './context'
import type { CommandOutputs } from './commandOutput'

/** What the context state reads from its tab. */
export type ContextDeps = {
  id: string
  call: typeof bridgeCall
  toast: (level: string, text: string) => void
  outputs: CommandOutputs
  transcript: () => Transcript
  /** the context tokens get_state last gave */
  tokens: () => number | undefined
  /** the tab's session is closed */
  closed: () => boolean
  /** a reply, a load or a move in the tree runs */
  busy: () => boolean
  /** a reply runs, as the last get_state said */
  working: () => boolean
  refresh: () => Promise<void>
}

/** The context window: /context's breakdown and the actions that shrink it. */
export class ContextState {
  /** a context action (compact, shake, handoff, clear) runs: the context menu waits for it */
  running = $state(false)
  /** /context's breakdown of the window, last read; the context menu shows it */
  report = $state.raw<ContextReport | null>(null)
  /**
   * The context action in progress, from the menu or a typed command, until
   * its command_output: its kind, mode and context tokens before, and whether
   * it changed the context (a compaction result or a shake's marker came).
   */
  private op: { kind: ContextMark['kind']; mode?: string; before?: number; ok: boolean } | null = null

  constructor(private readonly d: ContextDeps) {}

  /** An action's output is to come. */
  get waiting(): boolean {
    return this.op !== null
  }

  /** Why the context actions cannot run now, or null. */
  get block(): string | null {
    if (this.d.closed()) return t('context.closed')
    if (this.running) return t('context.running')
    if (this.d.busy()) return t('context.busy')
    return null
  }

  /**
   * Runs a context command omp runs itself (/compact, /shake, /handoff). Its
   * divider comes with its output (finish), the tokens before read now.
   */
  async command(kind: ContextMark['kind'], command: string, mode?: string) {
    if (this.block) return
    this.running = true
    await this.d.refresh()
    if (this.d.working()) {
      this.running = false
      this.d.toast('warning', t('context.busy'))
      return
    }
    this.op = { kind, mode, before: this.d.tokens(), ok: false }
    try {
      await this.d.call(this.d.id, 'prompt', promptParams(command, [], 'prompt'))
    } catch (e) {
      this.op = null
      this.running = false
      this.d.toast('error', errorText(e))
    }
  }

  /** Clears the model's context; the session and its transcript stay. */
  async clear() {
    if (this.block) return
    this.running = true
    try {
      await this.d.refresh()
      const before = this.d.tokens()
      await this.d.call(this.d.id, 'clear_context')
      await this.d.refresh()
      addMark(this.d.transcript(), { kind: 'clear', before, after: this.d.tokens() })
    } catch (e) {
      this.d.toast('error', errorText(e))
    } finally {
      this.running = false
    }
    void this.load()
  }

  /**
   * A shake's marker message only tells the shake worked: its divider comes
   * with the command's output, with the context tokens after. A shake typed
   * in the composer takes its before from the marker: by now get_state may
   * already count the context shaken.
   */
  shaken(before: number | undefined) {
    this.op ??= { kind: 'shake', before: before ?? this.d.tokens(), ok: false }
    this.op.ok = true
  }

  /** A compaction started, from the menu or a typed /compact. */
  compactionStart(mode: string | undefined) {
    this.op ??= { kind: markKind(mode), mode, before: this.d.tokens(), ok: false }
  }

  /** A compaction ended; an abort may come without output: the action is over all the same. */
  compactionEnd(result: boolean, aborted: boolean) {
    if (this.op && result) this.op.ok = true
    if (aborted) {
      this.op = null
      this.running = false
    }
  }

  /**
   * Ends the context action in progress at its command_output: a divider when
   * it changed the context, with the tokens after; else its output, which
   * says why (nothing to compact, no thinking blocks, an error). False when
   * no action waits for it.
   */
  finish(text: string): boolean {
    const op = this.op
    if (!op) return false
    this.op = null
    void (async () => {
      if (op.ok) {
        await this.d.refresh()
        addMark(this.d.transcript(), { kind: op.kind, mode: op.mode, before: op.before, after: this.d.tokens() })
      } else {
        addNote(this.d.transcript(), 'command', text)
      }
      this.running = false
      void this.load()
    })()
    return true
  }

  /**
   * Reads /context's breakdown again. omp gives it only as the command's
   * text; it runs during a reply too. Not while an action runs: the action
   * reads it when it ends.
   */
  async load() {
    if (this.d.closed() || this.running) return
    await this.d.outputs.promptFor('/context', (text) => (this.report = parseContextReport(text)))
  }
}

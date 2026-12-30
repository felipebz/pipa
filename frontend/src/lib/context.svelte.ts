import type { call as bridgeCall } from './bridge'
import { errorText } from './bridge'
import { t } from './i18n.svelte'
import { promptParams } from './images'
import { addMark, addNote, markKind, type ContextMark, type Transcript } from './transcript'
import { contextReport, type ContextBreakdown, type ContextReport } from './context'

/** What the context state reads from its tab. */
export type ContextDeps = {
  id: string
  call: typeof bridgeCall
  toast: (level: string, text: string) => void
  transcript: () => Transcript
  /** the conversation the tab is in, as get_state last said */
  session: () => string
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

/** The context window: what fills it and the actions that shrink it. */
export class ContextState {
  /** a context action (compact, shake, handoff, clear) runs: the context menu waits for it */
  running = $state(false)
  /** the last breakdown read, and the conversation it is of; report null: omp has none to give */
  private read = $state.raw<{ session: string; report: ContextReport | null } | null>(null)
  /** the context menu shows */
  private shown = false
  /** the last read: an answer to one before it is dropped */
  private asked = 0
  /**
   * The context action in progress, from the menu or a typed command, until
   * its command_output: its kind, mode and context tokens before, and whether
   * it changed the context (a compaction result or a shake's marker came).
   */
  private op: { kind: ContextMark['kind']; mode?: string; before?: number; ok: boolean } | null = null

  constructor(private readonly d: ContextDeps) {}

  /** What fills the window, as last read in this conversation; null when that is not known. */
  get report(): ContextReport | null {
    return this.read?.session === this.d.session() ? this.read.report : null
  }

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
    this.changed()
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
      this.changed()
    })()
    return true
  }

  /** The context menu shows: reads the breakdown for it. Returns what to do as it closes. */
  show(): () => void {
    this.shown = true
    void this.load()
    return () => {
      this.shown = false
      this.asked++
    }
  }

  /** An action ended: the breakdown read before it no longer holds. */
  private changed() {
    if (this.shown) void this.load()
    else this.read = null
  }

  /**
   * Reads the breakdown. omp counts every message for it, so only while the
   * menu shows; it answers during a reply too. Not while an action runs: it is
   * read when that ends. An older omp does not know the command, and one
   * without a model has no window to break down: the menu goes without it.
   */
  private async load() {
    if (this.d.closed() || this.running) return
    const asked = ++this.asked
    const session = this.d.session()
    const report = await this.d
      .call(this.d.id, 'get_context_breakdown')
      .then((b: ContextBreakdown) => contextReport(b))
      .catch(() => null)
    if (asked === this.asked) this.read = { session, report }
  }
}

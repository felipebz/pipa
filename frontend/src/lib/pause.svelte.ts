import type { call as bridgeCall } from './bridge'
import type { Subagents } from './subagents.svelte'
import { isRunning } from './subagents.svelte'
import type { Transcript } from './transcript'

/** What the pause reads from its tab. */
export type PauseDeps = {
  id: string
  call: typeof bridgeCall
  failed: (e: unknown) => void
  refresh: () => Promise<void>
  transcript: () => Transcript
  subagents: () => Subagents
  /** the agent asks the model for a reply, or runs its tools; not while it waits to try again */
  looping: () => boolean
}

/** The tool whose calls only wait for what others do: held with them, it never ends. */
const WAIT = 'wait'

const streaming = (t: Transcript) => !!t.messages.at(-1)?.streaming

/**
 * omp's pause (set_paused), of the agent and its subagents: what started runs
 * to its end, and nothing else starts until it is off. Only omp says whether it
 * is on, in get_state and paused_changed. Not the pause of a goal, a loop or an advisor.
 */
export class PauseState {
  /** null: this omp has none (before 19.9.2), or there is no omp */
  private value = $state<boolean | null>(null)
  /** the pause found the model at work on a reply with nothing of it here yet */
  private replying = $state(false)
  /** counts the changes told, so that a state read before one leaves it as it is */
  heard = 0

  constructor(private readonly d: PauseDeps) {}

  get offered(): boolean {
    return this.value !== null
  }

  get on(): boolean {
    return this.value === true
  }

  /** Takes in a get_state; heard: as it was when the state was asked for. */
  stateRead(state: any, heard = this.heard) {
    if (heard === this.heard) this.take(typeof state?.paused === 'boolean' ? state.paused : null)
  }

  /** Takes in a frame; true when it was only about the pause. */
  frame(f: any): boolean {
    if (f.type === 'message_end' || f.type === 'agent_end') this.replying = false
    if (f.type !== 'paused_changed') return false
    this.heard++
    const was = this.on
    this.take(f.paused === true)
    // Between its tools the agent is at the model, which is not heard of until it says something.
    if (this.on && !was) this.replying = this.d.looping() && !Object.values(this.d.transcript().tools).some((r) => r.status === 'running')
    return true
  }

  private take(value: boolean | null) {
    this.value = value
    if (!value) this.replying = false
  }

  /** omp ended, and its pause with it. */
  stopped() {
    this.heard++
    this.take(null)
  }

  /** Turns it on or off; false when omp refused, which a toast says. */
  async set(paused: boolean): Promise<boolean> {
    try {
      await this.d.call(this.d.id, 'set_paused', { paused })
    } catch (e) {
      this.d.failed(e)
      return false
    }
    void this.d.refresh()
    return true
  }

  /** It is on, and something that started before it has yet to end. */
  get settling(): boolean {
    if (!this.on) return false
    const t = this.d.transcript()
    return this.replying || streaming(t) || this.toolRuns(t) || this.d.subagents().list.some((s) => isRunning(s) && (streaming(s.transcript) || this.runs(s.progress?.currentTool, '')))
  }

  private toolRuns(t: Transcript): boolean {
    return Object.values(t.tools).some((r) => r.status === 'running' && this.runs(r.name, r.id))
  }

  /** A call that waits for subagents is as they are. */
  private runs(tool: string | undefined, callId: string): boolean {
    return !!tool && tool !== WAIT && !(callId && this.d.subagents().list.some((s) => isRunning(s) && s.parentToolCallId === callId))
  }
}

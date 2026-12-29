import type { call as bridgeCall } from './bridge'

/**
 * What a taker returns for an output that is not its own: the next command
 * waiting gets it. A command that went on in the background after it
 * answered knows its own messages and no others.
 */
export const NOT_MINE = Symbol('not mine')

/** Frames come in batches, 50 ms apart: well over what a command said may lag behind its answer. */
const BATCH_MS = 250
/** How long an answered command that said nothing yet is waited for. */
const LATE_MS = 3000

/**
 * Commands sent for their output (/context, /usage), oldest first: omp runs
 * typed input in order, so each command_output goes to the oldest, not to
 * the chat.
 */
export class CommandOutputs {
  private readonly queue: ((text: string) => unknown)[] = []

  constructor(
    private readonly id: string,
    private readonly call: typeof bridgeCall,
  ) {}

  /**
   * Sends a command whose output goes to `take`, not to the chat. A command
   * that failed to send, or that omp handed to the model, gives none. One that
   * goes on in the background and says more as it does (/mcp reauth) has `take`
   * return false until its last, and NOT_MINE for what it does not recognize as
   * its own: that is another command's output, which may come in between.
   */
  async promptFor(message: string, take: (text: string) => unknown): Promise<boolean> {
    this.queue.push(take)
    const drop = () => {
      const i = this.queue.indexOf(take)
      if (i >= 0) this.queue.splice(i, 1)
    }
    try {
      const r = (await this.call(this.id, 'prompt', { message })) as { agentInvoked?: boolean } | null
      if (r?.agentInvoked) drop()
      return !r?.agentInvoked
    } catch {
      drop()
      return false
    }
  }

  /** A command's output, once it comes; null when it gives none. */
  text(message: string): Promise<string | null> {
    return new Promise((resolve) => {
      void this.promptFor(message, resolve).then((sent) => sent || resolve(null))
    })
  }

  /**
   * Sends a command that omp makes a prompt of, or refuses: what it said then,
   * or null when its turn is on the way. Throws when it cannot be sent.
   */
  async refusal(params: { message: string }): Promise<string | null> {
    let take!: (text: string) => void
    const said = new Promise<string>((resolve) => (take = resolve))
    this.queue.push(take)
    try {
      const r = (await this.call(this.id, 'prompt', params)) as { agentInvoked?: boolean } | null
      if (r?.agentInvoked === false) return await said
      return null
    } finally {
      this.release(take)
    }
  }

  /**
   * Sends a command whose outputs, any number of them, go to `take` until omp
   * answers it, and for a while after: they travel apart from the answer.
   * settled: nothing more is waited for. Throws when it cannot be sent.
   */
  async during(message: string, take: (text: string) => unknown, settled: () => boolean): Promise<void> {
    this.queue.push(take)
    try {
      await this.call(this.id, 'prompt', { message })
      for (let waited = 0; waited < LATE_MS && (waited < BATCH_MS || !settled()); waited += BATCH_MS) await new Promise((r) => setTimeout(r, BATCH_MS))
    } finally {
      this.release(take)
    }
  }

  /** Stops waiting for a command's output: it took too long to end. */
  release(take: (text: string) => unknown) {
    const i = this.queue.indexOf(take)
    if (i >= 0) this.queue.splice(i, 1)
  }

  /**
   * Hands a command_output to the oldest command waiting for one that takes
   * it, in order; false when none does.
   */
  take(frame: { text?: string }): boolean {
    for (let i = 0; i < this.queue.length; i++) {
      const r = this.queue[i](frame.text ?? '')
      if (r === NOT_MINE) continue
      if (r !== false) this.queue.splice(i, 1)
      return true
    }
    return false
  }
}

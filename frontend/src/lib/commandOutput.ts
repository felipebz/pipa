import type { call as bridgeCall } from './bridge'

/**
 * Commands sent for their output (/context, /usage), oldest first: omp runs
 * typed input in order, so each command_output goes to the oldest, not to
 * the chat.
 */
export class CommandOutputs {
  private queue: ((text: string) => void)[] = []

  constructor(
    private id: string,
    private call: typeof bridgeCall,
  ) {}

  /**
   * Sends a command whose output goes to `take`, not to the chat. A command
   * that failed to send, or that omp handed to the model, gives none.
   */
  async promptFor(message: string, take: (text: string) => void): Promise<boolean> {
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

  /** Hands a command_output to the oldest command waiting for one; false when none waits. */
  take(frame: { text?: string }): boolean {
    const take = this.queue.shift()
    if (!take) return false
    take(frame.text ?? '')
    return true
  }
}

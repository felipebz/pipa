import { untrack } from 'svelte'
import type { TabState } from './tab.svelte'

/** How often the tabs are looked at. */
export const TICK_MS = 60_000

export type SleeperDeps = {
  tabs: () => TabState[]
  /** the tab on show, which never sleeps */
  active: () => TabState | undefined
  /** the time in the settings, in minutes; 0 for never */
  after: () => number
  /** ends the tab's omp unless something keeps it: the Go side has the last word */
  sleep: (id: string) => Promise<unknown>
}

/**
 * Puts to sleep the tabs that do not show and have had nothing under way for a
 * while: their omp ends, to give its memory back, and starts again as they show.
 * Made while a component starts: its effects live as long as it does.
 */
export class Sleeper {
  /** how long each tab has had nothing under way, in ms, without the time the computer slept */
  private still = new Map<string, number>()
  private at = Date.now()
  private ticking = false

  constructor(private readonly d: SleeperDeps) {
    // At once, not at the next tick: a short reply between two of them starts the time anew.
    $effect(() => {
      for (const t of this.d.tabs()) if (!this.may(t)) untrack(() => this.still.delete(t.id))
    })
    $effect(() => {
      const timer = setInterval(() => void this.tick(), TICK_MS)
      return () => clearInterval(timer)
    })
  }

  private may(t: TabState): boolean {
    return t.sleepy && t !== this.d.active()
  }

  /** Counts the time since the last one, and puts the tabs whose time has come to sleep, one after another. */
  async tick() {
    const now = Date.now()
    // A longer gap is the computer's sleep, in which no time counts.
    const passed = Math.min(Math.max(0, now - this.at), 2 * TICK_MS)
    this.at = now
    const after = this.d.after() * 60_000
    const due: TabState[] = []
    const still = new Map<string, number>()
    for (const t of this.d.tabs()) {
      if (!this.may(t)) continue
      const time = (this.still.get(t.id) ?? 0) + passed
      still.set(t.id, time)
      if (after && time >= after) due.push(t)
    }
    this.still = still
    if (this.ticking) return
    this.ticking = true
    try {
      for (const t of due) {
        // Each as it is now: the ones before took their time.
        if (!this.d.tabs().includes(t) || !this.may(t) || !this.still.has(t.id)) continue
        // One the Go side keeps awake is asked again after as long.
        this.still.delete(t.id)
        await this.d.sleep(t.id).catch(() => {})
      }
    } finally {
      this.ticking = false
    }
  }
}

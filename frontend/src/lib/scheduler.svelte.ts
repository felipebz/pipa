import { SvelteSet } from 'svelte/reactivity'
import { untrack } from 'svelte'
import type { AttentionEvent } from './attention'
import { errorText, svc, type ScheduleInfo } from './bridge'
import { t } from './i18n.svelte'
import { samePath } from './paths'
import { schedules } from './schedules.svelte'
import type { TabState } from './tab.svelte'
import { addNote } from './transcript'

/** How long until one that could not go out just now is tried again. */
const RETRY_MS = 5000

export type SchedulerDeps = {
  tabs: () => TabState[]
  /** the last run's tabs are back */
  ready: () => boolean
  /** its omp is being started */
  starts: (tab: TabState) => boolean
  /** starts the omp of a tab that has none, behind the one on show: why it did not, '' when it did or the tab is gone */
  wake: (tab: TabState) => Promise<string>
  onAttention: (tab: TabState, e: AttentionEvent) => void
}

/**
 * Runs what is scheduled in the conversations when the Go side says it is due:
 * in the tab that has the conversation, once it is free, its omp started for it
 * if need be. The Go side has the last word, and sends it. Made while a
 * component starts: its effects live as long as it does.
 */
export class Scheduler {
  /** the ids of those seen to, each until the Go side says that it is no longer due */
  private readonly seen = new SvelteSet<string>()
  /** one omp starts at a time: after a night there may be many */
  private waking = $state(false)

  constructor(private readonly d: SchedulerDeps) {
    $effect(() => {
      const due = schedules.list.filter((s) => s.due)
      untrack(() => {
        for (const id of this.seen) if (!due.some((s) => s.id === id)) this.seen.delete(id)
      })
      if (!d.ready()) return
      for (const s of due) {
        if (this.seen.has(s.id)) continue
        const tab = d.tabs().find((x) => samePath(x.localSession, s.file))
        // The tab asked for it may be on a copy: another omp has the conversation.
        const copy = tab ? undefined : d.tabs().find((x) => x.copyOf && samePath(x.copyOf.asked, s.file))
        if (copy) this.see(s, () => this.end(s, copy, 'held'))
        else if (!tab || d.starts(tab)) continue
        else if (tab.dormant || tab.asleep) {
          if (!this.waking) this.see(s, () => this.wake(s, tab))
        } else if (tab.closed) this.see(s, () => this.end(s, tab, 'unsent', tab.closed!))
        else if (tab.takesScheduled) this.see(s, () => this.run(s, tab))
      }
    })
  }

  private see(s: ScheduleInfo, what: () => Promise<void>) {
    untrack(() => {
      this.seen.add(s.id)
      void what()
    })
  }

  private async run(s: ScheduleInfo, tab: TabState) {
    const { sent, error } = await tab.runScheduled(s.id, (how) => void this.end(s, tab, how))
    if (error) await this.end(s, tab, 'unsent', error)
    // Canceled meanwhile, or the tab was falling asleep: if it is still due, once that is known here.
    else if (!sent) setTimeout(() => this.seen.delete(s.id), RETRY_MS)
  }

  /** The tab gets its omp; the message goes once it is free, as to any other. */
  private async wake(s: ScheduleInfo, tab: TabState) {
    this.waking = true
    try {
      // omp would go on in a copy. One that cannot say is asked as it opens (copyOf).
      const held = await svc.SessionHeld(s.file).catch(() => false)
      // By now the user may have closed the tab, or be opening it: that omp is its own.
      const waits = this.d.tabs().includes(tab) && !this.d.starts(tab) && (tab.dormant || tab.asleep)
      if (waits && held) return await this.end(s, tab, 'held')
      const error = waits ? await this.d.wake(tab) : ''
      if (error) return await this.end(s, tab, 'unsent', error)
      this.seen.delete(s.id)
    } finally {
      this.waking = false
    }
  }

  /** Tells the Go side how it went, and the user what they have to know of it. */
  private async end(s: ScheduleInfo, tab: TabState, how: 'done' | 'failed' | 'unsent' | 'held', error = '') {
    let paused = ''
    try {
      paused = await svc.EndSchedule(s.id, how)
    } catch (e) {
      error ||= errorText(e)
    }
    if (how === 'done' || (!paused && !error)) return
    // The tab may be another object since it woke.
    const now = this.d.tabs().find((x) => samePath(x.localSession, s.file)) ?? tab
    const why = paused === 'held' || paused === 'failures' || paused === 'unsent' ? paused : undefined
    if (why && !now.dormant) addNote(now.transcript, 'error', t(`schedule.why.${why}`))
    this.d.onAttention(now, { kind: 'error', detail: error, schedule: why })
  }
}

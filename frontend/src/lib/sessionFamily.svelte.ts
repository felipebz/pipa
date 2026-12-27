import { svc } from './bridge'
import type { SessionSummary } from './bridge'
import { isInside, samePath } from './paths'

/** A folder of this machine, and the one omp keeps its conversations in. */
export type SessionPlace = { cwd: string; bucket: string; profile: string }

const key = (p: SessionPlace) => [p.profile, p.cwd, p.bucket].join('\n')

/** Whether a conversation is of the folder itself. */
export const inFolder = (s: SessionSummary, p: SessionPlace) => samePath(s.cwd, p.cwd) || isInside(s.file, p.bucket)

/** Where the conversations of each folder's other checkouts are (its repository's worktrees), as omp says. */
export class SessionFamilies {
  /** by the folder asked about: an answer that comes late is of that one, whichever shows by then */
  private known = $state.raw<Record<string, string[]>>({})

  /** The sessions folders of its other checkouts, as last said; none until then. */
  dirs(p: SessionPlace): string[] {
    return this.known[key(p)] ?? NONE
  }

  /** Asks for them again: the Go side keeps the answers, and says when omp has to. */
  async ask(p: SessionPlace) {
    if (!p.cwd || !p.bucket) return
    let dirs: string[]
    try {
      dirs = ((await svc.SessionFamily(p.profile, p.cwd, p.bucket)) ?? []).filter((d) => !samePath(d, p.bucket))
    } catch {
      return
    }
    // The same answer is no change: a search under way goes on.
    if (dirs.join('\n') !== this.dirs(p).join('\n')) this.known = { ...this.known, [key(p)]: dirs }
  }
}

const NONE: string[] = []

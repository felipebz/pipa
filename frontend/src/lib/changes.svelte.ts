import { errorText, svc } from './bridge'
import { t } from './i18n.svelte'
import { truncate } from './format'
import { toolSummary, type DiffLine } from './tools'
import { READ_ONLY_TOOLS, agentDiffs, carriedPaths, changedSince, foldersLeft, inRepo, listedPath, mergeRepos, touchedPaths, writtenBetween, type ChangeList, type ChangedFile } from './changes'
import type { Transcript } from './transcript'

/** What the change tracker reads from its tab. */
/** what Go's changes.ErrChanged says: the file's diff is not the one the panel showed */
const DIFF_CHANGED_TEXT = 'the file changed since its diff was shown'
/** what revert answers then, for the panel to read the diff again and say so */
export const DIFF_CHANGED = Symbol('diff changed')

export type ChangeDeps = {
  id: string
  /** the tab's folder now: /wt and /move change it */
  cwd: () => string
  /** the agent, or subagents an abort left running, still work */
  working: () => boolean
  /** the tab's omp has not started yet: nothing to read */
  dormant: () => boolean
  /** the main agent's transcript and its subagents': where the edits and writes are */
  transcripts: () => Transcript[]
  /** the folders added to the conversation: their repositories are read too */
  dirs: () => string[]
}

/** What the changes panel lists and the header's count says: the files git reports and the patch copies, and the agent's own edits outside git. */
export function changeCount(c: Pick<ChangeTracker, 'shown' | 'during' | 'showDuring' | 'copyDuring' | 'agentFiles'>): number {
  return c.shown.length + (c.showDuring && c.copyDuring ? c.during.length : 0) + (c.agentFiles?.size ?? 0)
}

/** What changed in the git repositories of the tab's folders, and what of it is the agent's. */
export class ChangeTracker {
  /** what changed in the tab's git repository and those of the folders added to it; null until first read */
  status = $state.raw<ChangeList | null>(null)
  /** the tab's own folder is in a git repository: as last read, while a new folder's is on its way */
  inRepo = $state(false)
  /** the changes panel lists only files the agent's tools name or changed while they ran */
  touchedOnly = $state(false)
  /** with the filter on, the files changed during a reply outside any tool show apart */
  showDuring = $state(false)
  /** and the list's patch copies them too: the user chose it */
  copyDuring = $state(false)
  /**
   * Repository paths that changed while one of the agent's tools ran, found by
   * comparing reads: what its shell commands and scripts wrote, which no tool
   * call names. Each with what ran. The author is still a guess: a file the
   * user saved meanwhile lands here too. Kept for the tab's life only.
   */
  toolWritten = $state.raw<ReadonlyMap<string, string>>(new Map())
  /** Repository paths that changed during a reply while none of the agent's tools ran: likely not its. */
  replyWritten = $state.raw<ReadonlySet<string>>(new Set())
  private timer: ReturnType<typeof setTimeout> | undefined
  /** the pending read follows the agent's work: what changed since the last read is its */
  private byAgent = false
  /** numbers the reads, so an older one finishing late is dropped */
  private seq = 0
  /** the folders added to the conversation when the last read applied started */
  private dirs: string[] = []
  /**
   * The windows in which a file that changes is put down to a tool: each run
   * of a tool that may write, the main agent's or a subagent's, by call id.
   * from: the read started just before it began; to: the last read started
   * before it ended, null while it runs; at: when it began. A window goes
   * once a read started after its end is applied.
   */
  private readonly toolWindows = new Map<string, { label: string; from: number; to: number | null; at: number }>()

  constructor(private readonly d: ChangeDeps) {}

  /** the folders the conversation left: what the agent did there was not in the tab's */
  private readonly left = $derived.by(() => foldersLeft(this.d.transcripts()[0]))

  /** The listed paths of the files this conversation's edits and writes changed, subagents' included; absolute ones without git. */
  touched = $derived.by(() => {
    const cwd = this.d.cwd()
    const abs = touchedPaths(this.d.transcripts(), cwd, this.left)
    if (!this.status?.repo) return abs
    const at = listedPath(this.status, cwd)
    return new Set([...[...abs].map(at).filter((p) => p !== null), ...carriedPaths(this.d.transcripts(), cwd, this.left, this.status.files)])
  })

  /**
   * The agent's own diffs (by absolute path) of what git does not tell: the
   * files in none of the repositories listed. null before the first read.
   */
  agentFiles = $derived.by<Map<string, DiffLine[]> | null>(() => {
    const s = this.status
    if (!s) return null
    const at = s.repo ? listedPath(s, this.d.cwd()) : null
    return agentDiffs(this.d.transcripts(), this.d.cwd(), at ? (abs) => at(abs) === null : undefined, this.left)
  })

  /** How many files the panel lists, as the header counts them. */
  get count(): number {
    return changeCount(this)
  }

  /** The changed files the panel lists: with the filter on, those a tool call names or that changed while a tool ran. */
  get shown(): ChangedFile[] {
    const files = this.status?.files ?? []
    return this.touchedOnly ? files.filter((f) => this.touched.has(f.path) || this.toolWritten.has(f.path)) : files
  }

  /** The repository of the tab's own folder has a file a tool call names, or that changed while a tool ran: whether listed or not. */
  get agentChanged(): boolean {
    const s = this.status
    if (!s?.repo || s.nested) return false
    return s.files.some((f) => !f.repo && !f.nested && (this.touched.has(f.path) || this.toolWritten.has(f.path)))
  }

  /** With the filter on, the files it leaves out that changed during a reply, outside any tool. */
  get during(): ChangedFile[] {
    if (!this.touchedOnly) return []
    return (this.status?.files ?? []).filter((f) => this.replyWritten.has(f.path) && !this.touched.has(f.path) && !this.toolWritten.has(f.path))
  }

  /**
   * Reads the repository's changes again, a moment after the last call, so a
   * burst of edits or a focus change costs one git run.
   */
  refresh(delay = 300, byAgent = false) {
    if (this.d.dormant()) return
    this.byAgent ||= byAgent
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.read(), delay)
  }

  /**
   * Reads the changes now: the state the agent starts from, so that what
   * changes during its work is told apart from what was there before.
   */
  async read() {
    clearTimeout(this.timer)
    // A read while the agent works, for a focus change too, counts as its work.
    const byAgent = this.byAgent || this.d.working()
    this.byAgent = false
    const seq = ++this.seq
    const dirs = this.d.dirs()
    let next: ChangeList
    try {
      next = mergeRepos((await svc.Changes(this.d.id, dirs)) as ChangeList, this.d.cwd())
    } catch (e) {
      // git missing or failing: the panel says so and works from the agent's edits.
      next = { repo: false, root: '', prefix: '', files: [], gitError: errorText(e) }
    }
    if (seq !== this.seq) return
    this.inRepo = next.repo && !next.nested
    const same = dirs.join('\n') === this.dirs.join('\n')
    this.dirs = dirs
    const before = this.status
    if (before?.repo && next.repo) {
      // A folder added since the last read brings what had already changed in
      // it, and one removed can show again a repository it hid: neither was written now.
      const known = same ? null : new Set(before.repos?.map((r) => r.dir))
      const files = known ? next.files.filter((f) => !f.nested && (!f.repo || known.has(f.repo))) : next.files
      const written = writtenBetween(before.files, files)
      const windows = [...this.toolWindows.values()]
      const stamps = new Map(files.map((f) => [f.path, f.stamp]))
      const tools = new Map(this.toolWritten)
      const reply: string[] = []
      for (const p of written) {
        // A read that a tool's start asked for can come back after the tool
        // already wrote: a fast edit does. Then the file's time tells.
        const ran = [...new Set(windows.filter((w) => w.from < seq || (w.from === seq && changedSince(stamps.get(p), w.at))).map((w) => w.label))]
        if (ran.length) {
          if (!tools.has(p)) tools.set(p, ran.join(', '))
        } else if (byAgent && !tools.has(p) && !this.replyWritten.has(p)) reply.push(p)
      }
      if (tools.size !== this.toolWritten.size) {
        this.toolWritten = tools
        if (written.some((p) => this.replyWritten.has(p))) this.replyWritten = new Set([...this.replyWritten].filter((p) => !tools.has(p)))
      }
      if (reply.length) this.replyWritten = new Set([...this.replyWritten, ...reply])
    }
    for (const [id, w] of this.toolWindows) if (w.to !== null && w.to < seq) this.toolWindows.delete(id)
    this.status = next
  }

  /**
   * The tab's folder is another one: what was read of the one before goes, a
   * read of it still under way included, and nothing is compared with it.
   */
  moved() {
    if (this.d.dormant()) return
    clearTimeout(this.timer)
    this.seq++
    this.byAgent = false
    this.status = null
    this.toolWindows.clear()
    this.toolWritten = new Map()
    this.replyWritten = new Set()
    void this.read()
  }

  /**
   * A tool that may write starts or ends, in the main agent or a subagent
   * (scope tells them apart): its start reads first, so what changed before
   * is not put down to it; its end reads again.
   */
  toolFrame(ev: { type?: string; toolCallId?: string; toolName?: string; args?: unknown } | undefined, scope: string) {
    if (!ev?.toolName || (ev.type !== 'tool_execution_start' && ev.type !== 'tool_execution_end') || READ_ONLY_TOOLS[ev.toolName]) return
    const id = scope + ev.toolCallId
    if (ev.type === 'tool_execution_start') {
      if (this.d.dormant()) return
      void this.read()
      const label = truncate((toolSummary(ev.toolName, ev.args) || ev.toolName).replace(/\s+/g, ' '), 60)
      this.toolWindows.set(id, { label, from: this.seq, to: null, at: Date.now() })
    } else {
      const w = this.toolWindows.get(id)
      if (w) w.to = this.seq
      this.refresh(300, true)
    }
  }

  /**
   * Undoes one file the agent changed, as the diff the panel showed of it
   * (its print): not while the agent works, which could undo its next edit,
   * and not when the file's diff is another one by now (`changed`: the panel
   * reads it again). Says why it did not, for the panel to show by the file;
   * null when it did.
   */
  async revert(path: string, print: string): Promise<string | typeof DIFF_CHANGED | null> {
    if (this.d.working()) return t('changes.busy')
    const f = inRepo(this.status?.files.find((x) => x.path === path) ?? { path })
    try {
      await svc.RevertFile(this.d.id, f.repo, f.path, print)
      return null
    } catch (e) {
      if (errorText(e).includes(DIFF_CHANGED_TEXT)) return DIFF_CHANGED
      return t('changes.revertFailed', { path, error: errorText(e) })
    } finally {
      this.refresh(0)
    }
  }

  /**
   * Lets git run the commands a repository's own config names, the ones the
   * panel listed: the tab's repository ("") or one under its folder. Says why
   * it did not, null when it did.
   */
  async trust(repo: string, commands: string[]): Promise<string | null> {
    try {
      await svc.TrustRepo(this.d.id, repo, commands)
      return null
    } catch (e) {
      return t('changes.trustFailed', { error: errorText(e) })
    } finally {
      this.refresh(0)
    }
  }
}

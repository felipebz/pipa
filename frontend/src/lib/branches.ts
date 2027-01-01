// A session's tree of entries (omp keeps every branch in one file) and what the
// conversation needs from it: which entry a transcript message is, the other
// branches at a prompt, and the newest point of each branch.

import type { JobChanges } from './fileChanges'
import { BTW_INJECT, markOf, type Mark } from './transcript'
import { goalMarks, type GoalRecord } from './goal'
import { planMarks } from './plan'

/** An entry as the Go side trims it (EntrySummary). */
export interface Entry {
  id: string
  parentId?: string
  type: string
  /** ISO timestamp */
  time: string
  role?: string
  /** message timestamp in ms, the one get_messages carries */
  msgTime?: number
  attribution?: string
  /** why a message does not end its turn: it calls tools, its call was lost with omp, omp says the turn was cut, or it was stopped */
  open?: string
  /** how many tools an assistant message calls */
  calls?: number
  /** a custom message entry's type (btw-inject) */
  customType?: string
  text?: string
  images?: number
  targetId?: string
  label?: string | null
  /** a shake's marker, shown after the anchor entry (the leaf when it ran) */
  mark?: { method: string; tokensBefore?: number; tokensAfter?: number; tokensFreed?: number } | null
  anchor?: string
  /** a mode_change's mode ("goal", "goal_paused", "plan", "none"…) */
  mode?: string
  /** the goal a mode_change records, or the one a goal-completed entry reports */
  goal?: GoalRecord | null
  /** the files a command that ended in the background changed */
  changes?: JobChanges | null
  /** a compaction's: the first entry before it whose message stayed in the context */
  firstKept?: string
  /** how many bytes it takes whole */
  size?: number
}

/** A row of the tree view. */
export interface TreeRow {
  id: string
  depth: number
  kind: 'user' | 'assistant' | 'summary' | 'compaction'
  text: string
  label?: string
  /** on the path from the root to the leaf */
  active: boolean
  /** where the conversation is: the leaf, or the nearest row above it when it is none (omp's own records) */
  leaf: boolean
  /** the first row of a branch that leaves the line above */
  start: boolean
}

/** An entry with a label and a text: omp's /tree makes labels too, on any entry. */
export interface Pin {
  id: string
  label: string
  /** when the entry was written, in ms */
  time: number
  role: string
  type: string
  customType?: string
  /** its place among the labels, the last one made the highest */
  order: number
}

/** The branches at a prompt: the prompts that answer the same message, oldest first. */
export interface Siblings {
  ids: string[]
  index: number
}

/** Where a conversation with nothing on show starts: past every entry. */
export const PATH_END = '(end)'

/** A prompt the user wrote or passed from /btw, not one omp or an extension made on their behalf. */
function isPrompt(e: Entry | undefined): boolean {
  if (e?.type === 'custom_message') return e.customType === BTW_INJECT && e.attribution === 'user'
  return e?.type === 'message' && e.role === 'user' && e.attribution !== 'agent'
}

/** An entry the conversation shows as a message: a message, or a request from /btw. */
function isMessage(e: Entry | undefined): boolean {
  return e?.type === 'message' || (e?.type === 'custom_message' && isPrompt(e))
}

/**
 * The session as a tree of points. omp records a label as an entry under the
 * leaf, and makes it the leaf: here it is a note on its target and no point,
 * so what follows one hangs from the point above it, and so does the leaf.
 */
export class SessionTree {
  /** the point the conversation is at */
  readonly leafId: string
  private readonly byId = new Map<string, Entry>()
  private readonly kids = new Map<string, string[]>()
  private readonly roots: string[] = []
  private readonly byMessage = new Map<string, string[]>()
  private readonly labels = new Map<string, string>()
  private readonly path = new Set<string>()
  /** the place of each entry of the path, the first's 0; made when asked for */
  private places?: Map<string, number>

  constructor(entries: Entry[], leafId: string) {
    for (const e of entries) {
      this.byId.set(e.id, e)
      if (e.type === 'label' && e.targetId) {
        // Deleted first, a label made again goes last.
        this.labels.delete(e.targetId)
        if (e.label) this.labels.set(e.targetId, e.label)
      }
      if ((isMessage(e) || e.type === 'custom_message') && e.role && e.msgTime != null) {
        const k = `${e.role}:${e.msgTime}`
        this.byMessage.set(k, [...(this.byMessage.get(k) ?? []), e.id])
      }
    }
    this.leafId = this.point(leafId)
    for (const e of entries) {
      if (e.type === 'label') continue
      const p = e.parentId !== e.id ? this.point(e.parentId) : ''
      if (p) this.kids.set(p, [...(this.kids.get(p) ?? []), e.id])
      else this.roots.push(e.id)
    }
    for (let id = this.leafId; id && !this.path.has(id); id = this.point(this.byId.get(id)?.parentId)) this.path.add(id)
  }

  /** The entry id is, or the first above it that is no label; "" for none. */
  private point(id: string | undefined): string {
    let e = id ? this.byId.get(id) : undefined
    while (e?.type === 'label') e = e.parentId && e.parentId !== e.id ? this.byId.get(e.parentId) : undefined
    return e?.id ?? ''
  }

  get size(): number {
    return this.byId.size
  }

  get(id: string): Entry | undefined {
    return this.byId.get(id)
  }

  label(id: string): string | undefined {
    return this.labels.get(id)
  }

  /** Whether an entry is on the way from the start of the conversation to where it is. */
  onPath(id: string): boolean {
    return this.path.has(id)
  }

  /** Whether a label was recorded on the way to an entry: omp's copy of the conversation up to it starts after that. */
  labelled(id: string): boolean {
    const seen = new Set<string>()
    for (let e = this.byId.get(id); e && !seen.has(e.id); e = e.parentId ? this.byId.get(e.parentId) : undefined) {
      if (e.type === 'label') return true
      seen.add(e.id)
    }
    return false
  }

  /** The labelled entries that have a text, in the order they were written. */
  pins(): Pin[] {
    const order = new Map([...this.labels.keys()].map((id, i) => [id, i]))
    const out: Pin[] = []
    if (order.size)
      for (const e of this.byId.values()) {
        const at = order.get(e.id)
        if (at === undefined || !e.text) continue
        out.push({ id: e.id, label: this.labels.get(e.id)!, time: e.msgTime ?? Date.parse(e.time), role: e.role ?? '', type: e.type, customType: e.customType, order: at })
      }
    return out
  }

  /** The entry of a transcript message: same role and timestamp, the one on the active path first. */
  entryOf(msg: { role: string; timestamp?: number }): string | undefined {
    if (msg.timestamp == null) return undefined
    const ids = this.byMessage.get(`${msg.role}:${msg.timestamp}`)
    if (!ids) return undefined
    return ids.find((id) => this.path.has(id)) ?? ids.at(-1)
  }

  /** How far down the active path an entry is, -1 for one that is not on it. */
  place(id: string): number {
    if (id === PATH_END) return this.path.size
    this.places ??= new Map([...this.path].reverse().map((e, i) => [e, i]))
    return this.places.get(id) ?? -1
  }

  /**
   * The entry the conversation on show starts at, by the messages omp gave:
   * the first on the active path. After a compaction, whose divider they start
   * with, those omp left in the context are from before it. "" when nothing
   * tells; partial: the first entries are not read, so the first message must.
   */
  startOf(messages: Iterable<{ role: string; timestamp?: number }>, partial = false): string {
    let compaction = ''
    let from = 0
    let any = false
    for (const m of messages) {
      if (['contextMark', 'info', 'error', 'command'].includes(m.role)) continue
      any = true
      if (m.role === 'compactionSummary') {
        compaction ||= this.compactionAt(m.timestamp ?? 0, true) ?? ''
        if (partial && !compaction) return ''
        from = Math.max(0, this.place(this.byId.get(compaction)?.firstKept ?? ''))
        continue
      }
      const id = this.entryOf(m)
      const at = id ? this.place(id) : -1
      if (partial && at < 0) return ''
      // omp may put a request of long before ahead of those it kept.
      if (at < from) continue
      return compaction && at > this.place(compaction) ? compaction : id!
    }
    // Nothing was said since a /clear.
    return compaction || (!any && [...this.path].some((id) => this.byId.get(id)?.type === 'reset_boundary') ? PATH_END : '')
  }

  /** The entries of the active path before one that a conversation shows, or needs to show the others; oldest first. */
  before(id: string): string[] {
    const end = this.place(id)
    if (end <= 0) return []
    return [...this.path].reverse().slice(0, end).filter((e) => ['message', 'custom_message', 'compaction', 'reset_boundary'].includes(this.byId.get(e)!.type))
  }

  /**
   * Whether the conversation has a message, or a divider, to show for an entry.
   * Not a shell command of the user's: one run here has another time than its
   * entry, and would be taken for one of before.
   */
  shows(id: string): boolean {
    const e = this.byId.get(id)
    return e?.type === 'compaction' || (e?.type === 'message' && (e.role === 'user' || (e.role === 'assistant' && !!(e.text || e.calls))))
  }

  /**
   * The compaction of the active path a divider is of: the one recorded at that
   * time, or, for a divider made here as it ended, the last one before it.
   */
  compactionAt(time: number, recorded: boolean): string | undefined {
    // The path goes from the leaf up.
    for (const id of this.path) {
      const e = this.byId.get(id)
      if (e?.type !== 'compaction') continue
      const at = Date.parse(e.time)
      if (recorded ? at === time : at <= time) return id
    }
    return undefined
  }

  /**
   * The dividers the active path records, by the message entry they follow
   * ("" for before the first): shakes after their anchor, goal changes after
   * the nearest message above them. Oldest first.
   */
  marksAfter(): Map<string, Mark[]> {
    const path = [...this.path].reverse().flatMap((id) => this.byId.get(id) ?? [])
    const found: { pos: number; at: string; mark: Mark }[] = []
    path.forEach((e, pos) => {
      if (!e.mark || !e.anchor) return
      const at = isMessage(this.byId.get(e.anchor)) ? e.anchor : this.messageParent(e.anchor)
      if (at) found.push({ pos, at, mark: markOf(e.mark) })
    })
    for (const { at: pos, mark } of [...goalMarks(path), ...planMarks(path)]) found.push({ pos, at: this.messageParent(path[pos].id), mark })
    const out = new Map<string, Mark[]>()
    for (const f of found.sort((a, b) => a.pos - b.pos)) out.set(f.at, [...(out.get(f.at) ?? []), f.mark])
    return out
  }

  /**
   * What the end of an omp cut short, as the session has it: a command it was
   * running or its reply; null for a turn that ended, or that the user stopped.
   * during: omp ended while a reply ran, which it may then have recorded as
   * stopped.
   */
  cut(during = false): 'command' | 'reply' | null {
    let marked = false
    for (const id of this.path) {
      const e = this.byId.get(id)
      if (e?.type !== 'message') continue
      if (e.open === 'cut' || (during && !marked && e.open === 'aborted')) marked = true
      else if (e.open === 'tool' || e.open === 'lost') return 'command'
      else if (marked || e.role === 'user' || e.role === 'toolResult') return 'reply'
      else if (e.role === 'assistant') return null
    }
    return null
  }

  /** omp closed the last turn as one the end of its process cut short; during is as in cut. */
  closedCut(during = false): boolean {
    const open = this.lastMessage()?.open
    return open === 'cut' || (during && open === 'aborted')
  }

  /**
   * Whether omp's /retry has a turn cut short to go on with. It says "Nothing
   * to retry." while omp has not closed the turn, which it only does when the
   * process before recorded its end; and it says it retries, but does nothing,
   * when calls of the turn were left without a result. during is as in cut.
   */
  retryable(during = false): boolean {
    if (!this.closedCut(during)) return false
    let results = 0
    for (const id of this.path) {
      const e = this.byId.get(id)
      if (e?.type !== 'message' || e.open === 'cut' || e.open === 'aborted') continue
      if (e.role === 'toolResult') results++
      else return e.role !== 'assistant' || results === (e.calls ?? 0)
    }
    return false
  }

  /**
   * Where a copy of the conversation as it stands is cut: the last entry on the
   * active path omp can fork at. "" while nothing was said.
   */
  get tip(): string {
    let tip = ''
    for (const id of this.path) {
      const type = this.byId.get(id)?.type
      if (type === 'message') return tip || id
      if (type === 'custom_message') tip ||= id
    }
    return ''
  }

  private lastMessage(): Entry | undefined {
    for (const id of this.path) {
      const e = this.byId.get(id)
      if (e?.type === 'message') return e
    }
    return undefined
  }

  /** The nearest message above an entry: bookkeeping entries (activations, reminders) sit in between. */
  private messageParent(id: string): string {
    for (let p = this.byId.get(id)?.parentId; p; p = this.byId.get(p)?.parentId) {
      if (isMessage(this.byId.get(p))) return p
    }
    return ''
  }

  /** The prompts that branch from the same message as prompt id (edits, retries), oldest first. */
  siblings(id: string): Siblings {
    const e = this.byId.get(id)
    if (!isPrompt(e)) return { ids: [id], index: 0 }
    const parent = this.messageParent(id)
    const ids = [...this.byId.values()]
      .filter((x) => isPrompt(x) && this.messageParent(x.id) === parent)
      .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
      .map((x) => x.id)
    return { ids, index: ids.indexOf(id) }
  }

  /** The newest end of the branch that starts at id: where switching to it lands. */
  branchLeaf(id: string): string {
    let best = id
    let bestTime = ''
    const stack = [id]
    while (stack.length) {
      const cur = stack.pop()!
      const kids = this.kids.get(cur)
      if (kids?.length) stack.push(...kids)
      else if ((this.byId.get(cur)?.time ?? '') > bestTime) {
        best = cur
        bestTime = this.byId.get(cur)?.time ?? ''
      }
    }
    return best
  }

  /** Whether any message has more than one branch below it. */
  get branched(): boolean {
    const seen = new Set<string>()
    for (const e of this.byId.values()) {
      if (!isPrompt(e)) continue
      const p = this.messageParent(e.id)
      if (seen.has(p)) return true
      seen.add(p)
    }
    return false
  }

  /**
   * The tree as rows, as omp's /tree draws it: a fork's other branches nest one
   * level deeper above the branch that goes on (the active one, else the newest),
   * which stays at the fork's depth. Bookkeeping entries, tool results and
   * assistant messages without text (tool calls) are left out.
   */
  rows(): TreeRow[] {
    const rows: TreeRow[] = []
    // The path goes from the leaf up.
    const current = [...this.path].find((id) => this.kind(id))
    const visit = (start: string, depth: number, side: boolean) => {
      for (let id: string | undefined = start; id; ) {
        const row = this.row(id, depth)
        if (row) {
          rows.push({ ...row, leaf: id === current, start: side })
          side = false
        }
        const kids: string[] = [...(this.kids.get(id) ?? [])].sort((a, b) => this.time(a).localeCompare(this.time(b)))
        if (kids.length > 1) {
          const main: string = kids.find((k) => this.path.has(k)) ?? kids.reduce((a, b) => (this.time(this.branchLeaf(b)) > this.time(this.branchLeaf(a)) ? b : a))
          for (const k of kids) if (k !== main) visit(k, depth + 1, true)
          id = main
        } else {
          id = kids[0]
        }
      }
    }
    for (const r of this.roots) visit(r, 0, false)
    return rows
  }

  private time(id: string): string {
    return this.byId.get(id)?.time ?? ''
  }

  /** What an entry is as a row; null for one that is none. */
  private kind(id: string): TreeRow['kind'] | null {
    const e = this.byId.get(id)!
    if ((e.type === 'message' && e.role === 'user') || (e.type === 'custom_message' && isPrompt(e))) return 'user'
    if (e.type === 'message' && e.role === 'assistant' && (e.text || id === this.leafId)) return 'assistant'
    if (e.type === 'branch_summary') return 'summary'
    if (e.type === 'compaction') return 'compaction'
    return null
  }

  private row(id: string, depth: number): Omit<TreeRow, 'start' | 'leaf'> | null {
    const kind = this.kind(id)
    return kind && { id, depth, kind, text: this.byId.get(id)!.text ?? '', label: this.labels.get(id), active: this.path.has(id) }
  }
}

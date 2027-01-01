import type { Entry } from '../branches'

interface Message {
  role: string
  content?: unknown
  timestamp: number
  stopReason?: string
  [field: string]: unknown
}

/**
 * A session as omp keeps it, for the commands that move its leaf: whatever is
 * recorded, a label too, hangs from the leaf and becomes it; navigate_tree to a
 * prompt lands before it. Its messages are the active path's, since the last compaction,
 * which is the first of them.
 */
export class FakeSession {
  entries: (Entry & { message?: Message; full?: string })[] = []
  leaf = ''
  private clock = Date.parse('2026-01-01T00:00:00Z')

  private add(e: Partial<Entry> & { message?: Message; full?: string }): string {
    const id = `e${this.entries.length + 1}`
    this.clock += 1000
    this.entries.push({ type: 'message', ...e, id, parentId: this.leaf || undefined, time: new Date(this.clock).toISOString() })
    return (this.leaf = id)
  }

  say(role: 'user' | 'assistant', text: string): string {
    const timestamp = this.clock + 1000
    const message = { role, content: role === 'user' ? text : [{ type: 'text', text }], timestamp, ...(role === 'assistant' ? { stopReason: 'stop' } : {}) }
    return this.add({ role, msgTime: timestamp, text: text.replace(/\s+/g, ' ').slice(0, 160), message, full: text })
  }

  /** A message as omp records it: a call, a tool's result. */
  record(message: { role: string; content?: unknown; [field: string]: unknown }): string {
    const timestamp = this.clock + 1000
    const calls = Array.isArray(message.content) ? message.content.filter((b) => b?.type === 'toolCall').length : 0
    return this.add({ role: message.role, msgTime: timestamp, calls, message: { ...message, timestamp } })
  }

  /** kept: how many of the entries before it stay in the context. */
  compact(kept = 0): string {
    const firstKept = kept ? this.path().at(-kept) : undefined
    return this.add({ type: 'compaction', text: 'All of it.', full: 'All of it.', firstKept, message: { role: 'compactionSummary', tokensBefore: 1000, timestamp: this.clock + 1000 } })
  }

  /** /clear: the context starts anew. */
  clear(): string {
    return this.add({ type: 'reset_boundary' })
  }

  /** What omp records of the path left, when asked to: the conversation shows nothing of it. */
  summarize(text: string): string {
    return this.add({ type: 'branch_summary', text, full: text, message: { role: 'branchSummary', timestamp: this.clock + 1000 } })
  }

  private path(): string[] {
    const out: string[] = []
    for (let id: string | undefined = this.leaf; id; id = this.get(id)?.parentId) out.unshift(id)
    return out
  }

  get(id: string) {
    return this.entries.find((e) => e.id === id)
  }

  messages(): Message[] {
    const path = this.path().map((id) => this.get(id)!)
    const cleared = path.findLastIndex((e) => e.type === 'reset_boundary')
    const at = path.findLastIndex((e) => e.type === 'compaction')
    if (cleared > at) return path.slice(cleared).flatMap((e) => e.message ?? [])
    const kept = at < 0 ? -1 : path.findIndex((e) => e.id === path[at].firstKept)
    return [...path.slice(Math.max(0, at), at + 1), ...(kept < 0 ? [] : path.slice(kept, at)), ...path.slice(at + 1)].flatMap((e) => e.message ?? [])
  }

  /** What the Go side gives of a page (EntryPage), of size entries. */
  page(before: string, want: string[], size = 256) {
    const end = before ? this.entries.findIndex((e) => e.id === before) : this.entries.length
    const first = Math.max(0, end - size)
    const entries = this.entries.slice(first, end)
    return {
      entries: entries.filter((e) => want.includes(e.id)).map((e) => ({ id: e.id, parentId: e.parentId ?? null, type: e.type, timestamp: e.time, ...(e.type === 'message' ? { message: e.message } : { tokensBefore: 1000 }) })),
      first: entries[0]?.id ?? '',
      more: first > 0,
      cut: false,
    }
  }

  since(after: string) {
    return { entries: this.entries.slice(after ? this.entries.findIndex((e) => e.id === after) + 1 : 0).map(({ message: _, full: __, ...e }) => ({ ...e, size: 1000 })), leafId: this.leaf }
  }

  /** omp opens a session on its newest entry. */
  reopen() {
    this.leaf = this.entries.at(-1)?.id ?? ''
  }

  call(command: string, params: Record<string, any> = {}): unknown {
    if (command === 'set_label') {
      if (!this.get(params.entryId)) throw new Error(`Entry ${params.entryId} not found`)
      this.add({ type: 'label', targetId: params.entryId, label: params.label })
      return null
    }
    if (command === 'navigate_tree') {
      const to = this.get(params.entryId)!
      this.leaf = to.role === 'user' ? (to.parentId ?? '') : to.id
      return { cancelled: false, ...(to.role === 'user' ? { editorText: to.full } : {}) }
    }
    return null
  }
}

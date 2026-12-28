import type { Entry } from '../branches'

interface Message {
  role: string
  content?: unknown
  timestamp: number
  stopReason?: string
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

  compact(): string {
    return this.add({ type: 'compaction', text: 'All of it.', full: 'All of it.', message: { role: 'compactionSummary', timestamp: this.clock + 1000 } })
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
    return path.slice(Math.max(0, path.findLastIndex((e) => e.type === 'compaction'))).flatMap((e) => e.message ?? [])
  }

  since(after: string) {
    return { entries: this.entries.slice(after ? this.entries.findIndex((e) => e.id === after) + 1 : 0).map(({ message: _, full: __, ...e }) => e), leafId: this.leaf }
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

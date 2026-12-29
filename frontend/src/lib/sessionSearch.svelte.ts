// Finding conversations, the same way wherever it is asked (the sidebar, a
// folder's screen): the saved ones whose title, first message or folder holds
// the filter, a page at a time, and, for a query of two letters or more, the
// messages that hold it, read by the Go side a session at a time.
import { onSearch, svc, type SearchResult, type SearchScope, type SessionSummary } from './bridge'
import { fold } from './search'

/** Conversations a list shows before "show more". */
export const PAGE = 60

/** Whether s matches a filter by its title, first message or folder. */
export function matchesFilter(s: SessionSummary, filter: string): boolean {
  const q = filter.trim().toLowerCase()
  return !q || `${s.title} ${s.preview} ${s.cwd}`.toLowerCase().includes(q)
}

/** Whether a query is long enough to search the messages for. */
export const searchable = (query: string) => fold(query.trim()).length >= 2

/** Every search's id: results tell which search they are of, whoever started it. */
let ids = 0

/**
 * The message search of one place (owner): its last search only; a new one,
 * or none, cancels it on the Go side without touching another owner's.
 */
export class MessageSearch {
  found = $state.raw<SearchResult[]>([])
  searching = $state(false)
  /** the query the results are for */
  searched = $state('')
  private id = 0

  constructor(private readonly owner: string) {}

  /** Takes this search's results as they come; run in an effect, it returns the unsubscribe. */
  listen() {
    return onSearch((b) => {
      if (b.id !== this.id) return
      if (b.results?.length) this.found = [...this.found, ...b.results].sort((x, y) => x.rank - y.rank)
      if (b.done) this.searching = false
    })
  }

  /**
   * Searches query in scope once typing pauses; the last results stay until
   * then. Run in an effect, it returns the cleanup.
   */
  run(query: string, scope: SearchScope): (() => void) | undefined {
    const q = query.trim()
    if (!searchable(q)) {
      this.id = ++ids
      this.found = []
      this.searching = false
      void svc.CancelSearch(this.owner)
      return
    }
    this.searching = true
    const timer = setTimeout(() => {
      this.id = ++ids
      this.found = []
      this.searched = q
      void svc.SearchSessions(this.id, this.owner, q, scope)
    }, 250)
    return () => clearTimeout(timer)
  }
}

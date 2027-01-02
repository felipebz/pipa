// The pull requests and issues of the repository a conversation is in, which its
// omp lists from GitHub, for the Git tab of the @ list and for the chips
// of those a prompt mentions: pr://12 and issue://7. omp lists GitLab's too, but
// reads neither address there, so of GitLab nothing shows.
import { untrack } from 'svelte'
import { isForge } from './addresses'
import { call, errorText } from './bridge'
import { fold } from './search'

/** An item as omp's get_forge_items gives it; its title is others' text. */
export interface ForgeItem {
  kind: 'pr' | 'issue'
  number: number
  title: string
  state: 'open' | 'closed' | 'merged'
  isDraft: boolean
  author?: string
  url: string
}

/** Why nothing is listed: gh, which omp asks GitHub with, is missing or signed out, or it failed. */
export type ForgeTrouble = { why: 'missing' | 'signedOut' } | { why: 'failed'; error: string }

/** A list is good this long; then it still shows while another comes. */
const FRESH_MS = 3 * 60_000
/** What failed is asked again sooner, as the list opens: a login mends it. */
const RETRY_MS = 10_000
/** The pause in the typing that a search waits for. */
export const SEARCH_DELAY_MS = 400

export const forgeAddress = (i: Pick<ForgeItem, 'kind' | 'number'>) => `${i.kind}://${i.number}`

/** What was typed as the number of an item, with a # or not. */
const numberIn = (query: string) => /^#?([1-9]\d*)$/.exec(query.trim())?.[1]

/** What is known of the repository of one folder, for all the tabs in it. */
interface Place {
  /** the open items, the last updated first; null until they came */
  list: ForgeItem[] | null
  trouble: ForgeTrouble | null
  loading: boolean
  /** there is no repository of GitHub to ask about */
  none: boolean
  /** what each search found; null while it is on its way */
  searches: Map<string, { items: ForgeItem[] | null; until: number }>
  /** every item seen, by its address */
  known: Map<string, ForgeItem>
  /** when the list last came or failed, 0 to ask at once */
  at: number
}

const places = new Map<string, Place>()
/** Grows with each change to a place: they are made as they are first read, where state of their own would not be followed. */
let version = $state(0)

/** Changes a place, and tells who shows it. */
function change(place: Place, to: Partial<Place>) {
  Object.assign(place, to)
  untrack(() => version++)
}

function learn(place: Place, items: ForgeItem[]) {
  for (const i of items) place.known.set(forgeAddress(i), i)
}

/** What a search for query found while it is good; undefined when there is none to go by. */
function found(place: Place, query: string) {
  const s = place.searches.get(query)
  return s && (!s.items || Date.now() < s.until) ? s : undefined
}

/** For the tests: nothing is known of any repository. */
export const forgetForges = () => places.clear()

export type ForgeDeps = {
  id: string
  /** the machine and the folder the conversation is in */
  host: string
  cwd: () => string
  /** its omp sleeps, or there is none to ask: what is known already is all there is */
  away: () => boolean
}

export class Forge {
  /** its omp has no such command (before 19.9.2) */
  private lacking = $state(false)

  constructor(private readonly d: ForgeDeps) {}

  private get place(): Place {
    const key = `${this.d.host}\n${this.d.cwd()}`
    let p = places.get(key)
    if (!p) places.set(key, (p = { list: null, trouble: null, loading: false, none: false, searches: new Map(), known: new Map(), at: 0 }))
    void version
    return p
  }

  /** Another omp serves the tab, maybe of another version. */
  started() {
    this.lacking = false
    if (!this.place.list) this.place.at = 0
  }

  /** What an address mentions, once seen in a list. */
  item(address: string): ForgeItem | undefined {
    return isForge(address) ? this.place.known.get(address) : undefined
  }

  get trouble(): ForgeTrouble | null {
    return this.lacking ? null : this.place.trouble
  }

  /** The first list is on its way. */
  get loading(): boolean {
    return !this.lacking && this.place.loading && !this.place.list
  }

  /** The items for what was typed: of the list, then those a search for it found. */
  hits(query: string): ForgeItem[] {
    if (this.lacking) return []
    const here = this.matching(query)
    const q = query.trim()
    const more = q ? (found(this.place, q)?.items ?? []) : []
    return more.length ? [...here, ...more.filter((m) => !here.some((h) => h.kind === m.kind && h.number === m.number))] : here
  }

  /** The list has nothing for what was typed, and the forge has not said whether it does. */
  searching(query: string): boolean {
    return this.toSearch(query) && !found(this.place, query.trim())?.items
  }

  /**
   * The Git tab shows, with query typed: the list is asked for unless it is
   * known, and a search made, after a pause, when it has nothing for it. The
   * function returned takes back a search not made yet.
   */
  want(query: string): (() => void) | undefined {
    if (this.lacking || this.d.away()) return
    const { place } = this
    const age = Date.now() - place.at
    if (!place.loading && age >= (place.list && !place.trouble ? FRESH_MS : RETRY_MS)) void this.load(place)
    const q = query.trim()
    if (!this.toSearch(q) || found(place, q)) return
    const timer = setTimeout(() => void this.search(place, q), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }

  private matching(query: string): ForgeItem[] {
    const list = this.place.list ?? []
    const number = numberIn(query)
    const words = fold(query).split(' ').filter(Boolean)
    if (!words.length) return list
    return list.filter((i) => (number && String(i.number).startsWith(number)) || words.every((w) => fold(`#${i.number} ${i.title} ${i.author ?? ''}`).includes(w)))
  }

  private toSearch(query: string): boolean {
    const { place } = this
    if (this.lacking || !place.list || place.none || place.trouble || this.d.away()) return false
    const number = numberIn(query)
    if (number) return !place.list.some((i) => String(i.number) === number)
    return query.trim().length > 1 && !this.matching(query).length
  }

  private async load(place: Place) {
    change(place, { loading: true })
    try {
      const items = await this.ask({})
      learn(place, items ?? [])
      change(place, { list: items ?? [], none: !items, trouble: null, at: Date.now() })
    } catch (e) {
      this.failed(place, e)
    } finally {
      change(place, { loading: false })
    }
  }

  private async search(place: Place, query: string) {
    const number = numberIn(query)
    place.searches.set(query, { items: null, until: 0 })
    change(place, {})
    let items: ForgeItem[] = []
    let goodFor = FRESH_MS
    try {
      // A number may be of one closed already; the forge also finds those whose text has it.
      items = (await this.ask(number ? { query: number, state: 'all' } : { query })) ?? []
      if (number) items = items.filter((i) => String(i.number) === number)
    } catch {
      // As one that found nothing, for a while.
      goodFor = RETRY_MS
    }
    learn(place, items)
    place.searches.set(query, { items, until: Date.now() + goodFor })
    change(place, {})
  }

  /** The items of GitHub; null when the repository is on GitLab. */
  private async ask(params: Record<string, unknown>): Promise<ForgeItem[] | null> {
    const r = (await call(this.d.id, 'get_forge_items', params)) as { forge?: string; items?: ForgeItem[] } | null
    return r?.forge === 'gitlab' ? null : (r?.items ?? [])
  }

  private failed(place: Place, e: unknown) {
    const error = errorText(e)
    if (/unknown command/i.test(error)) {
      // Of this omp alone: another tab's may have it.
      this.lacking = true
      return
    }
    place.at = Date.now()
    // It went to sleep meanwhile, which the screen may not know yet: nothing is wrong.
    if (this.d.away() || /the tab sleeps/.test(error)) return
    const code = /failed \((\w+)\)/.exec(error)?.[1]
    // What tells of glab, alone or with gh, is not surely of GitHub.
    if (code === 'no_repository' || /\bglab\b|GitLab|gitlab\.com/.test(error)) {
      change(place, { list: [], none: true, trouble: null })
    } else if (code === 'cli_missing' || code === 'signed_out') {
      change(place, { list: null, trouble: { why: code === 'cli_missing' ? 'missing' : 'signedOut' } })
    } else change(place, { trouble: { why: 'failed', error: error.replace(/^omprpc: \w+ failed: /, '').split('\n')[0] } })
  }
}

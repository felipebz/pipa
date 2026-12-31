// The conversations of this machine as the list last had them, for the messages
// that mention one: omp writes it as `session://<id>`, and labels it with its
// title cut short, or with the start of its id when it has none.
import type { SessionSummary } from './bridge'

/** An address of a conversation in a text, after what omp lets it follow and without the punctuation that ends it. One with a path is not a mention. */
export const ADDRESS = /(?<=^|[\s"'`(<=])session:\/\/[^\s"'`()<>/]*[^\s"'`()<>/.,;:!?\]}](?=[.,;:!?\]}]*(?:[\s"'`()<>]|$))/g

/** The id an address of a conversation has; a `?detail=…` after it is for omp. */
const idOf = (url: string) => /^session:\/\/([^/?#]+)/.exec(url)?.[1] ?? ''

export const isConversation = (url: string) => !!idOf(url)
export const conversationAddress = (s: SessionSummary) => `session://${s.id}`

let known = $state.raw<SessionSummary[]>([])
const byId = $derived(new Map(known.map((s) => [s.id, s])))

/** The conversations of the list, as just read. */
export function setConversations(list: SessionSummary[]) {
  known = list
}

export const conversations = () => known

/** The whole title the list has for the conversation: its own, or its first message. */
export const fullTitle = (s: SessionSummary) => (s.title || s.preview).replace(/\s+/g, ' ').trim()

/** The title a chip has room for. */
export function chipTitle(s: SessionSummary): string {
  const title = fullTitle(s)
  return title.length > 48 ? title.slice(0, 48) + '…' : title
}

/** The conversation of the list an address is of. */
export const conversationOf = (url: string) => byId.get(idOf(url))

/** What a mention shows: the title the list has, or else omp's label, or the start of the id as omp's own label for want of a title. */
export function conversationName(url: string, label?: string): string {
  const s = conversationOf(url)
  return (s && chipTitle(s)) || label || idOf(url).slice(0, 8)
}

/** A text omp keeps with the addresses as names, to show it. */
export const withNames = (text: string) => text.replace(ADDRESS, (url) => conversationName(url))

/** The id in a session file's name, `<timestamp>_<id>.jsonl`. */
const fileId = (file: string) => /_([^_/\\]+)\.jsonl$/.exec(file)?.[1] ?? ''

/** Where the conversation of an address is among these: a row's, or one of the branches folded into it. As omp, by its id or by a start of it only one has. */
export function findConversation(list: SessionSummary[], url: string): { cwd: string; file: string; profile: string } | undefined {
  const id = idOf(url).toLowerCase()
  const all = list.flatMap((s) => [
    { id: s.id, cwd: s.cwd, file: s.file, profile: s.profile },
    ...(s.family ?? []).map((file) => ({ id: fileId(file), cwd: s.cwd, file, profile: s.profile })),
  ])
  const exact = all.find((s) => s.id.toLowerCase() === id)
  if (exact) return exact
  const starting = all.filter((s) => s.id.toLowerCase().startsWith(id))
  return starting.length === 1 ? starting[0] : undefined
}

/** Opens the conversation of an address, in a tab. */
export type ConversationOpener = (url: string) => void
export const conversationOpener = Symbol('conversationOpener')

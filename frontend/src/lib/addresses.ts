// The addresses omp takes in a prompt as mentions, of those pipa offers: a
// conversation, `session://<id>`, and what of the git repository
// lib/gitRefs.svelte.ts lists, `git://diff`, `git://branch/<name>` and
// `git://commit/<sha>`, and what lib/forge.svelte.ts does, `pr://<number>` and
// `issue://<number>`.

/** What an address may follow besides white space, and what ends one besides it (omp's MENTION_URL_RE). */
export const OPENS = '"\'`(<='
export const CLOSES = '"\'`()<>'

export const isConversation = (url: string) => /^session:\/\/[^/?#][^/]*$/.test(url)
export const isGit = (url: string) => /^git:\/\/(?:diff(?:\/.+)?|(?:branch|commit)\/.+)$/.test(url)
export const isForge = (url: string) => /^(?:pr|issue):\/\/[1-9]\d*$/.test(url)
export const isAddress = (url: string) => isConversation(url) || isGit(url) || isForge(url)

/** Without the punctuation at its end: a regular expression would try each run of it, however long, from each of its characters. */
function unpunctuated(url: string): string {
  let end = url.length
  while ('.,;:!?]}'.includes(url[end - 1])) end--
  return url.slice(0, end)
}

/** The addresses in a text, without the punctuation that ends them. */
export function addressesIn(text: string): { start: number; url: string }[] {
  return [...text.matchAll(/(?<=^|[\s"'`(<=])(?:session|git|pr|issue):\/\/[^\s"'`()<>]+/g)]
    .map((m) => ({ start: m.index, url: unpunctuated(m[0]) }))
    .filter((a) => isAddress(a.url))
}

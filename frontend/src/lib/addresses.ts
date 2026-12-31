// The addresses omp takes in a prompt as mentions, of those pipa offers: a
// conversation, `session://<id>`, and what of the git repository
// lib/gitRefs.svelte.ts lists, `git://diff`, `git://branch/<name>` and
// `git://commit/<sha>`.

/** What an address may follow besides white space, and what ends one besides it (omp's MENTION_URL_RE). */
export const OPENS = '"\'`(<='
export const CLOSES = '"\'`()<>'

export const isConversation = (url: string) => /^session:\/\/[^/?#][^/]*$/.test(url)
export const isGit = (url: string) => /^git:\/\/(?:diff(?:\/.+)?|(?:branch|commit)\/.+)$/.test(url)
export const isAddress = (url: string) => isConversation(url) || isGit(url)

/** The addresses in a text, without the punctuation that ends them. */
export function addressesIn(text: string): { start: number; url: string }[] {
  return [...text.matchAll(/(?<=^|[\s"'`(<=])(?:session|git):\/\/[^\s"'`()<>]+/g)]
    .map((m) => ({ start: m.index, url: m[0].replace(/[.,;:!?\]}]+$/, '') }))
    .filter((a) => isAddress(a.url))
}

// What of the repository a prompt can mention, as the Git tab of the @ list
// offers it and as a chip shows it: omp's git:// addresses.
import type { GitRefs } from './bridge'
import { t } from './i18n.svelte'
import { fold } from './search'

/** A row of the list. count: the files a diff has; sha: a commit's, apart from its title. */
export interface GitHit {
  url: string
  kind: 'diff' | 'branch' | 'commit'
  name: string
  count?: number
  sha?: string
}

/** How many branches are listed: the rest is a word away. */
const MAX_BRANCHES = 50

/** The titles of the commits read so far, by short hash: an address has only the hash. */
let titles = $state.raw<ReadonlyMap<string, string>>(new Map())

export function rememberCommits({ commits }: GitRefs) {
  if (commits?.some((c) => titles.get(c.sha) !== c.title)) titles = new Map([...titles, ...commits.map((c) => [c.sha, c.title] as const)])
}

/** What an address of git shows, whole: omp's label for one that is not of the list, and for a commit whose title is not known. */
export function gitName(url: string, label?: string): string {
  const [, kind, ref = ''] = /^git:\/\/([^/]+)(?:\/(.+))?$/.exec(url) ?? []
  if (kind === 'commit') {
    const title = titles.get(ref)
    return title ? `${ref} ${title}` : (label ?? ref.slice(0, 7))
  }
  if (kind === 'branch') return ref
  if (!ref) return t('git.uncommitted')
  if (ref === 'staged') return t('git.staged')
  // Not one of the list: unstaged, or a range between two.
  if (ref === 'unstaged' || /\.\.|…/.test(ref)) return label ?? ref
  return t('git.since', { base: ref })
}

/**
 * The rows for what was typed, every word of it in the row's text: the changes,
 * the branches, the last commits. total: past the ones listed too.
 */
export function gitHits(refs: GitRefs, query: string): { list: GitHit[]; total: number } {
  const words = fold(query).split(' ').filter(Boolean)
  const row = (kind: GitHit['kind'], url: string, more: Partial<GitHit> = {}): GitHit => ({ kind, url, name: gitName(url), ...more })
  const matching = (rows: GitHit[]) => (words.length ? rows.filter((r) => words.every((w) => fold(`${r.sha ?? ''} ${r.name}`).includes(w))) : rows)
  const diffs = matching([
    ...(refs.uncommitted ? [row('diff', 'git://diff', { count: refs.uncommitted })] : []),
    ...(refs.staged ? [row('diff', 'git://diff/staged', { count: refs.staged })] : []),
    ...(refs.base ? [row('diff', `git://diff/${refs.base}`)] : []),
  ])
  const branches = matching((refs.branches ?? []).map((b) => row('branch', `git://branch/${b}`)))
  const commits = matching((refs.commits ?? []).map((c) => row('commit', `git://commit/${c.sha}`, { sha: c.sha, name: c.title })))
  return { list: [...diffs, ...branches.slice(0, MAX_BRANCHES), ...commits], total: diffs.length + branches.length + commits.length }
}

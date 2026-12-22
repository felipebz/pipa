// The folders a conversation works in: the one it runs in and those added to
// it (/add-dir). omp has them in its session only, and says them in the text of
// /dirs, which it also gives after a change.

export interface SessionDirs {
  /** the working directory */
  main: string
  /** the folders added to it, in omp's order */
  extra: string[]
}

const HEAD = 'Workspace directories:'
const MAIN = ' (working directory)'
const INDENT = '  '

/**
 * The folders of omp's list, with or without the line of what changed over it:
 * the working directory first, one folder to a line. Null for any other text.
 */
export function parseDirs(text: string): SessionDirs | null {
  const lines = text.replace(/\n+$/, '').split('\n')
  const at = lines.indexOf(HEAD)
  if (at < 0 || at > 1) return null
  const dirs = lines.slice(at + 1)
  if (!dirs[0]?.endsWith(MAIN) || !dirs.every((l) => l.startsWith(INDENT) && l.length > INDENT.length)) return null
  const [main, ...extra] = dirs.map((l) => l.slice(INDENT.length))
  return { main: main.slice(0, -MAIN.length), extra }
}

/** What omp says of a change, without the list under it; the whole text when it has none. */
export function changeNote(text: string): string {
  return parseDirs(text) ? text.split(`\n${HEAD}`)[0] : text
}

/**
 * The command that adds or removes a folder. omp takes one pair of quotes off
 * the path and leaves the rest as it is, quotes and backslashes in it too;
 * without them it would read a backslash as an escape.
 */
export const dirCommand = (verb: 'add' | 'remove', path: string): string => `/${verb}-dir "${path}"`

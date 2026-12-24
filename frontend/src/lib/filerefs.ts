// Files named in text: `src/app.go:42`, `C:\src\A.cs(12,5)`, `./main.go:3:7`.
// What looks like one is only a candidate: the Go side says which exist.

export interface FileRef {
  path: string
  line?: number
  col?: number
}

/** A drive, ./, ../, / or ~/ start, then names joined by / or \. No spaces. */
const PATH = String.raw`(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/]|~[\\/])?(?:[\w.@+~-]+[\\/])*[\w.@+~-]+`
/** :line, :line:col or a range, :line-line, taken at its first line; or (line) and (line,col) as MSBuild and tsc write them. */
const AT = String.raw`(?::(\d+)(?:-\d+|:(\d+))?|\((\d+)(?:,(\d+))?\))`

const whole = new RegExp(`^(${PATH})${AT}?$`)
// In running text a line number is required, and the path starts a word.
const inText = new RegExp(`(?<=^|[\\s'"\`(\\[<=])(${PATH})${AT}`, 'g')

/** A path with a folder in it, or a file name with an extension that has a letter. */
function looksLikeFile(path: string): boolean {
  if (/^\.+$/.test(path)) return false
  return /[\\/]/.test(path.replace(/[\\/]+$/, '')) || /\.[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*$/.test(path)
}

function toRef(m: RegExpExecArray): FileRef {
  const line = m[2] ?? m[4]
  const col = m[3] ?? m[5]
  return { path: m[1], line: line ? Number(line) : undefined, col: col ? Number(col) : undefined }
}

/** The file a whole string names (inline code in a reply), with its line if given. */
export function parseFileRef(text: string): FileRef | undefined {
  const m = whole.exec(text.trim())
  return m && looksLikeFile(m[1]) ? toRef(m) : undefined
}

/** A link's address with a line at its end: as above, or as GitHub writes one, #L42, #L42C5 or a range, taken at its first line. */
const lineAtEnd = new RegExp(`^(.+?)${AT}$`)
const lineInFragment = /^(.+?)#L(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?$/

/** A name as an address: %, ? and #, which would mean something in one, are part of the name. */
export const asAddress = (name: string) => name.replace(/[%?#]/g, (c) => encodeURIComponent(c))

export function decoded(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * The files a link's address may name, as addresses, in the order to look for
 * them: one with that very name (`a.go:42`, `C#/b.cs`), then the one before the
 * line at its end. The last is what the link leads to when none is there.
 */
export function linkRefs(href: string): FileRef[] {
  const refs: FileRef[] = []
  const add = (path: string, at?: FileRef) => {
    if (!refs.some((r) => r.path === path)) refs.push({ path, line: at?.line, col: at?.col })
  }
  const addNames = (name: string, at?: FileRef) => {
    add(asAddress(name), at)
    add(asAddress(decoded(name)), at)
  }
  addNames(href)
  const inFragment = lineInFragment.exec(href)
  const m = inFragment ?? lineAtEnd.exec(href)
  const at = m && toRef(m)
  if (at) addNames(at.path, at)
  // What follows a ? or # names no file, so a line read at its end is no line: `report.html#fig:3`.
  if (inFragment) add(at!.path, at!)
  else if (!at || /[?#]/.test(href)) add(href)
  return refs
}

/**
 * A link's address as the sanitizer lets it through. Two of a file read as an
 * unknown scheme there: `app.go:42`, and `C:\x` once marked escapes it. They
 * become `./app.go:42` and `C:/x`, the same files; a scheme stays as it is.
 */
export function fileHref(href: string): string {
  if (/^[a-z]:(?:\\|%5c)/i.test(href)) return href.replace(/\\|%5c/gi, '/')
  return /^[a-z][a-z0-9+.-]+:/i.test(href) && parseFileRef(href)?.line ? `./${href}` : href
}

export interface FoundRef extends FileRef {
  index: number
  length: number
}

/** The file:line references in text (compiler and test output), in order. */
export function findFileRefs(text: string): FoundRef[] {
  const out: FoundRef[] = []
  for (const m of text.matchAll(inText)) {
    if (!looksLikeFile(m[1])) continue
    out.push({ ...toRef(m as RegExpExecArray), index: m.index!, length: m[0].length })
  }
  return out
}

export interface FoundUrl {
  url: string
  index: number
  length: number
}

/** A closing bracket at the end that the address did not open: the text around it did. */
function strayBracket(url: string): boolean {
  const close = url.at(-1)!
  const open = { ')': '(', ']': '[', '}': '{' }[close]
  return !!open && url.split(close).length > url.split(open).length
}

/** The web addresses in a command's output, in order, without the punctuation of the sentence around them. */
export function findUrls(text: string): FoundUrl[] {
  const out: FoundUrl[] = []
  for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/g)) {
    let url = m[0]
    while (/[.,;:!?]$/.test(url) || strayBracket(url)) url = url.slice(0, -1)
    if (/^https?:\/\/./.test(url)) out.push({ url, index: m.index, length: url.length })
  }
  return out
}

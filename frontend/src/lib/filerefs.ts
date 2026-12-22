// Files named in text: `src/app.go:42`, `C:\src\A.cs(12,5)`, `./main.go:3:7`.
// What looks like one is only a candidate: the Go side says which exist.

export interface FileRef {
  path: string
  line?: number
  col?: number
}

/** A drive, ./, ../, / or ~/ start, then names joined by / or \. No spaces. */
const PATH = String.raw`(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\\/]|~[\\/])?(?:[\w.@+~-]+[\\/])*[\w.@+~-]+`
/** :line, :line:col, or (line) and (line,col) as MSBuild and tsc write them. */
const AT = String.raw`(?::(\d+)(?::(\d+))?|\((\d+)(?:,(\d+))?\))`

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
